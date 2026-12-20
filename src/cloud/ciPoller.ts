import { checkpointsRepo } from '@/storage';

import { waitForCommitChecksWithRequest } from './ciCore';
import { githubRequest } from './github';
import type {
  CiPollOptions,
  CiWorkflowRun,
  CommitChecksResult,
  WaitForCommitChecksOptions,
} from './types';

export const MAX_SELF_HEAL_RETRIES = 3;

const MAX_LOG_LINES = 80;
const MAX_LOG_CHARS = 4000;

interface WorkflowRunApi {
  id: number;
  name?: string;
  status?: string;
  conclusion?: string | null;
  html_url?: string;
  head_branch?: string;
  updated_at?: string;
}

interface JobsApiResponse {
  jobs?: {
    id: number;
    name?: string;
    conclusion?: string | null;
    steps?: { name?: string; conclusion?: string | null }[];
  }[];
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    signal?.addEventListener('abort', onAbort);
  });
}

function mapRun(raw: WorkflowRunApi, fallbackBranch: string): CiWorkflowRun {
  return {
    id: raw.id,
    name: raw.name ?? 'Workflow',
    status: raw.status ?? 'unknown',
    conclusion: raw.conclusion ?? null,
    htmlUrl: raw.html_url ?? '',
    headBranch: raw.head_branch ?? fallbackBranch,
    updatedAt: raw.updated_at ?? '',
  };
}

interface CheckRunsApiResponse {
  total_count?: number;
  check_runs?: {
    id: number;
    name?: string;
    status?: string;
    conclusion?: string | null;
    html_url?: string;
    app?: { slug?: string } | null;
    output?: { title?: string | null; summary?: string | null } | null;
  }[];
}

interface CombinedStatusApiResponse {
  state?: string;
  total_count?: number;
  statuses?: {
    context?: string;
    state?: string;
    description?: string | null;
    target_url?: string | null;
  }[];
}

interface DeploymentApiItem {
  id: number;
  environment?: string;
}

interface DeploymentStatusApiItem {
  state?: string;
  environment_url?: string | null;
  target_url?: string | null;
}

/**
 * Fetches the latest GitHub Actions workflow run for the given branch
 * (optionally filtered by commit `head_sha`).
 */
export async function getLatestWorkflowRun(
  owner: string,
  repo: string,
  branch: string,
  headSha?: string,
): Promise<CiWorkflowRun | null> {
  const shaQuery = headSha?.trim()
    ? `&head_sha=${encodeURIComponent(headSha.trim())}`
    : '';
  const response = await githubRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs?branch=${encodeURIComponent(branch)}${shaQuery}&per_page=1`,
  );
  const data = (await response.json()) as { workflow_runs?: WorkflowRunApi[] };
  const latest = data.workflow_runs?.[0];
  return latest ? mapRun(latest, branch) : null;
}

function trimToTailLines(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const tail = lines.slice(-MAX_LOG_LINES).join('\n').trim();
  if (tail.length > MAX_LOG_CHARS) {
    return tail.slice(tail.length - MAX_LOG_CHARS);
  }
  return tail;
}

/**
 * Extracts a bounded (~80 lines) error snippet from failed jobs/logs of a
 * workflow run so small/free models stay inside context budgets.
 */
export async function getFailedRunErrorSnippet(
  owner: string,
  repo: string,
  runId: number,
): Promise<string> {
  const jobsRes = await githubRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs/${runId}/jobs`,
  );
  const jobsData = (await jobsRes.json()) as JobsApiResponse;
  const failedJobs = (jobsData.jobs ?? []).filter(
    (job) =>
      job.conclusion === 'failure' ||
      job.conclusion === 'cancelled' ||
      job.conclusion === 'timed_out',
  );

  if (failedJobs.length === 0) {
    return `Workflow run #${runId} did not succeed, but no failed job metadata was returned.`;
  }

  const headerLines: string[] = [`Failed jobs in run #${runId}:`];
  for (const job of failedJobs) {
    const failedSteps = (job.steps ?? [])
      .filter((s) => s.conclusion === 'failure')
      .map((s) => s.name ?? 'unnamed step');
    headerLines.push(
      `- ${job.name ?? `Job ${job.id}`} (${job.conclusion ?? 'failed'})${
        failedSteps.length > 0 ? ` — steps: ${failedSteps.join(', ')}` : ''
      }`,
    );
  }

  const primaryJob = failedJobs[0];
  if (primaryJob) {
    try {
      const logRes = await githubRequest(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/jobs/${primaryJob.id}/logs`,
        {},
        { accept: 'text/plain' },
      );
      const logText = await logRes.text();
      if (logText.trim()) {
        return trimToTailLines(`${headerLines.join('\n')}\n\n${logText}`);
      }
    } catch {
      // Log downloads may fail under restricted PAT scopes; return job/step summary.
    }
  }

  return trimToTailLines(headerLines.join('\n'));
}

/**
 * Polls GitHub Check Runs, Commit Statuses (Vercel/Netlify), Actions Runs,
 * and Deployments (every 3rd poll) for a specific commit SHA.
 * Returns `{ state: 'success' }` only after 2 consecutive green polls >=10s apart.
 */
export async function waitForCommitChecks(
  owner: string,
  repo: string,
  sha: string,
  options: WaitForCommitChecksOptions = {},
): Promise<CommitChecksResult> {
  return waitForCommitChecksWithRequest(githubRequest, owner, repo, sha, options);
}

/**
 * Abortable GitHub Actions poller that records `waiting_ci` checkpoint state
 * so interrupted mobile sessions can resume polling.
 */
export async function pollCiUntilDone(
  owner: string,
  repo: string,
  branch: string,
  options: CiPollOptions = {},
): Promise<CiWorkflowRun | null> {
  const intervalMs = Math.max(1500, options.intervalMs ?? 5000);
  const timeoutMs = Math.max(intervalMs, options.timeoutMs ?? 300_000);
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (options.signal?.aborted) {
      return null;
    }

    const run = await getLatestWorkflowRun(owner, repo, branch);
    const elapsed = Date.now() - startedAt;
    options.onStatus?.(run, elapsed);

    if (run && options.checkpointId) {
      await checkpointsRepo.updateCheckpointStatus(
        options.checkpointId,
        run.status === 'completed'
          ? run.conclusion === 'success'
            ? 'completed'
            : 'failed'
          : 'waiting_ci',
        String(run.id),
      );
    }

    if (run && run.status === 'completed') {
      return run;
    }

    await sleepWithAbort(intervalMs, options.signal);
  }

  return getLatestWorkflowRun(owner, repo, branch);
}
