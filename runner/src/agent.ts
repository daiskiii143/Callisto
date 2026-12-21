import type { RunnerConfig } from './config';
import {
  buildRunnerBranchName,
  createAndCheckoutBranch,
  getCurrentBranch,
  openPullRequestOnGitHub,
  pushBranch,
  stageAndCommitAll,
} from './git';
import {
  callOpenAiCompatibleChat,
  type LlmChatRequest,
  type LlmChatResponse,
  type LlmMessage,
} from './llm';
import { maskSecrets } from './safety';
import {
  readPlanMarkdown,
  writePlanMarkdown,
  writeStatusJson,
  type StatusCheckEntry,
} from './status';
import { executeRunnerTool, getToolDefsForMode } from './tools';

const MAX_REPAIR_LOOPS_PER_CHECK = 3;

export interface RunDeepAgentDeps {
  callLlm?: (req: LlmChatRequest) => Promise<LlmChatResponse>;
  log?: (line: string) => void;
  branchIdOverride?: string;
}

export interface RunDeepAgentResult {
  ok: boolean;
  mode: 'plan' | 'build';
  stepsUsed: number;
  branch?: string;
  prUrl?: string;
  finalMessage: string;
  stoppedByLimit?: boolean;
}

function buildSystemPrompt(config: RunnerConfig, existingPlan: string | null): string {
  const base = [
    'You are Callisto Deep Mode, an autonomous coding agent running inside a repository workspace.',
    'Always search with glob/grep before reading whole files. Make minimal, focused edits.',
    'Never fabricate tool outputs, file contents, or check results.',
  ];
  if (config.mode === 'plan') {
    base.push(
      'MODE: PLAN (read-only). You may only call glob, grep, and read_file.',
      'Produce a clear, concrete implementation plan in Markdown describing affected files, steps, and verification.',
    );
  } else {
    base.push(
      'MODE: BUILD. Apply changes with edit_file or write_file, then run run_checks.',
      `If a check fails, fix it and re-run run_checks (up to ${MAX_REPAIR_LOOPS_PER_CHECK} repair loops per failing check).`,
    );
    if (existingPlan) {
      base.push(`## Existing .callisto/plan.md\n${existingPlan}`);
    }
  }
  return base.join('\n\n');
}

export async function runDeepAgent(
  config: RunnerConfig,
  deps: RunDeepAgentDeps = {},
): Promise<RunDeepAgentResult> {
  const secrets = [config.modelKey, config.githubToken].filter(Boolean);
  const log = (line: string) => {
    const safe = maskSecrets(line, secrets);
    (deps.log ?? ((l) => console.log(l)))(safe);
  };
  const callLlm = deps.callLlm ?? callOpenAiCompatibleChat;

  let baseBranch = 'main';
  let workBranch: string | undefined;
  let lastChecks: StatusCheckEntry[] = [];
  const repairCounts = new Map<string, number>();

  const persistStatus = (
    state: 'starting' | 'running' | 'checking' | 'done' | 'failed',
    step: number,
    message: string,
    prUrl?: string,
  ) => {
    writeStatusJson(
      config.workspaceDir,
      { state, step, message, checks: lastChecks, branch: workBranch, prUrl },
      secrets,
    );
  };

  const commitAndPushProgress = (step: number, label: string) => {
    if (config.mode !== 'build' || !workBranch) return;
    try {
      const committed = stageAndCommitAll(
        config.workspaceDir,
        `chore(callisto): ${label} (step ${step})`,
        secrets,
      );
      if (committed) {
        pushBranch(config.workspaceDir, workBranch, secrets);
      }
    } catch (error) {
      log(`Progress push skipped: ${error instanceof Error ? error.message : 'unknown'}`);
    }
  };

  try {
    const existingPlan = config.mode === 'build' ? readPlanMarkdown(config.workspaceDir) : null;

    if (config.mode === 'build') {
      baseBranch = getCurrentBranch(config.workspaceDir, secrets);
      workBranch = buildRunnerBranchName(config.task, deps.branchIdOverride);
      createAndCheckoutBranch(config.workspaceDir, workBranch, secrets);
      log(`Working on branch ${workBranch} (base: ${baseBranch})`);
    }

    persistStatus('starting', 0, `Starting ${config.mode} mode: ${config.task}`);

    const tools = getToolDefsForMode(config.mode);
    const messages: LlmMessage[] = [
      { role: 'system', content: buildSystemPrompt(config, existingPlan) },
      { role: 'user', content: config.task },
    ];

    let stepsUsed = 0;
    let finalMessage = '';

    for (let step = 1; step <= config.maxSteps; step += 1) {
      stepsUsed = step;
      persistStatus('running', step, `Step ${step}/${config.maxSteps}: calling ${config.model}`);
      log(`[step ${step}/${config.maxSteps}] calling ${config.provider}/${config.model}`);

      const response = await callLlm({
        provider: config.provider,
        model: config.model,
        apiKey: config.modelKey,
        baseUrl: config.baseUrl,
        messages,
        tools,
      });

      finalMessage = maskSecrets(response.content || '', secrets);
      messages.push({
        role: 'assistant',
        content: response.content || null,
        ...(response.toolCalls.length > 0 ? { tool_calls: response.toolCalls } : {}),
      });

      if (response.toolCalls.length === 0) {
        break;
      }

      for (const tc of response.toolCalls) {
        log(`  → tool ${tc.function.name}`);
        const toolRes = await executeRunnerTool(tc.function.name, tc.function.arguments, {
          workspaceDir: config.workspaceDir,
          mode: config.mode,
          secrets,
          onChecksResult(summary) {
            lastChecks = summary.results.map((r) => ({ name: r.name, ok: r.ok }));
            for (const r of summary.results) {
              if (!r.ok) {
                repairCounts.set(r.name, (repairCounts.get(r.name) ?? 0) + 1);
              }
            }
          },
        });

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.function.name,
          content: maskSecrets(toolRes.output, secrets),
        });
      }

      if (config.mode === 'build') {
        const exceeded = Array.from(repairCounts.entries()).find(
          ([, count]) => count > MAX_REPAIR_LOOPS_PER_CHECK,
        );
        if (exceeded) {
          finalMessage = `Stopped: check "${exceeded[0]}" exceeded ${MAX_REPAIR_LOOPS_PER_CHECK} repair loops.`;
          log(finalMessage);
          break;
        }
      }

      if (step % 3 === 0) {
        persistStatus('running', step, `Checkpoint at step ${step}`);
        commitAndPushProgress(step, 'checkpoint');
      }
    }

    const stoppedByLimit =
      stepsUsed >= config.maxSteps &&
      (messages[messages.length - 1]?.role === 'tool');

    if (stoppedByLimit) {
      finalMessage = finalMessage || `Stopped after reaching max_steps (${config.maxSteps}).`;
      log(finalMessage);
    }

    if (config.mode === 'plan') {
      writePlanMarkdown(config.workspaceDir, finalMessage || '# Plan\n(empty)', secrets);
      persistStatus('done', stepsUsed, 'Plan written to .callisto/plan.md');
      return {
        ok: true,
        mode: 'plan',
        stepsUsed,
        finalMessage,
        stoppedByLimit,
      };
    }

    // Build mode finalization: persist status, commit, push, and open PR.
    persistStatus('done', stepsUsed, finalMessage || 'Build run completed.');
    if (workBranch) {
      stageAndCommitAll(
        config.workspaceDir,
        `feat(callisto): ${config.task.slice(0, 60)}`,
        secrets,
      );
      const pushed = pushBranch(config.workspaceDir, workBranch, secrets);
      if (pushed && config.githubToken && config.repository) {
        const prBody = [
          '## Task',
          maskSecrets(config.task, secrets),
          '',
          '## Summary',
          finalMessage || 'Automated changes produced by Callisto Deep Mode.',
          '',
          '## Checks',
          lastChecks.length > 0
            ? lastChecks.map((c) => `- ${c.ok ? 'PASS' : 'FAIL'}: \`${c.name}\``).join('\n')
            : '- (no checks executed)',
          '',
          '_Note: PRs opened with GITHUB_TOKEN do not trigger other workflows, so Callisto ran repo checks directly._',
        ].join('\n');

        const prRes = await openPullRequestOnGitHub({
          repository: config.repository,
          githubToken: config.githubToken,
          title: config.task.slice(0, 72),
          body: prBody,
          head: workBranch,
          base: baseBranch,
          secrets,
        });
        if (prRes.ok && prRes.prUrl) {
          log(`Opened PR: ${prRes.prUrl}`);
          persistStatus('done', stepsUsed, finalMessage || 'PR opened.', prRes.prUrl);
          return {
            ok: true,
            mode: 'build',
            stepsUsed,
            branch: workBranch,
            prUrl: prRes.prUrl,
            finalMessage,
            stoppedByLimit,
          };
        }
        if (prRes.error) {
          log(prRes.error);
        }
      }
    }

    return {
      ok: !stoppedByLimit,
      mode: 'build',
      stepsUsed,
      branch: workBranch,
      finalMessage,
      stoppedByLimit,
    };
  } catch (error) {
    const errMsg = maskSecrets(
      error instanceof Error ? error.message : 'Runner failed unexpectedly.',
      secrets,
    );
    log(`ERROR: ${errMsg}`);
    persistStatus('failed', 0, errMsg);
    commitAndPushProgress(0, 'failed');
    return {
      ok: false,
      mode: config.mode,
      stepsUsed: 0,
      branch: workBranch,
      finalMessage: errMsg,
    };
  }
}
