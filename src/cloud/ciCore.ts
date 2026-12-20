import type { CommitChecksResult, WaitForCommitChecksOptions } from './types';

export type GithubRequestLike = (
  endpoint: string,
  init?: RequestInit,
  options?: { accept?: string },
) => Promise<Response>;

const MAX_LOG_LINES = 80;
const MAX_LOG_CHARS = 4000;
const GREEN_CONCLUSIONS = new Set(['success', 'neutral', 'skipped']);
const MIN_CONFIRM_GAP_MS = 10_000;

interface WorkflowRunApi {
  id: number;
  name?: string;
  status?: string;
  conclusion?: string | null;
  html_url?: string;
}

interface CheckRunsApiResponse {
  check_runs?: {
    id: number;
    name?: string;
    status?: string;
    conclusion?: string | null;
    html_url?: string;
    output?: { title?: string | null; summary?: string | null } | null;
  }[];
}

interface CombinedStatusApiResponse {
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
  description?: string | null;
  environment_url?: string | null;
  target_url?: string | null;
}

export interface DeploymentCheckSnapshot {
  previewUrl?: string;
  failedDeployment?: {
    environment: string;
    state: string;
    description: string;
    targetUrl?: string;
  };
  succeededWithUrl: boolean;
}

export function trimToTailLines(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const tail = lines.slice(-MAX_LOG_LINES).join('\n').trim();
  if (tail.length > MAX_LOG_CHARS) {
    return tail.slice(tail.length - MAX_LOG_CHARS);
  }
  return tail;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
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

async function fetchJobLogSnippet(
  requestFn: GithubRequestLike,
  owner: string,
  repo: string,
  jobId: number,
  header: string,
): Promise<string> {
  try {
    const logRes = await requestFn(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/jobs/${jobId}/logs`,
      {},
      { accept: 'text/plain' },
    );
    const logText = await logRes.text();
    if (logText.trim()) {
      return trimToTailLines(`${header}\n\n${logText}`);
    }
  } catch {
    // Log downloads may fail under restricted PAT scopes or non-Actions checks.
  }
  return trimToTailLines(header);
}

async function fetchDeploymentSnapshot(
  requestFn: GithubRequestLike,
  owner: string,
  repo: string,
  sha: string,
): Promise<DeploymentCheckSnapshot> {
  const snapshot: DeploymentCheckSnapshot = { succeededWithUrl: false };
  try {
    const depRes = await requestFn(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/deployments?sha=${encodeURIComponent(sha)}&per_page=5`,
    );
    const deployments = (await depRes.json()) as DeploymentApiItem[];
    if (!Array.isArray(deployments) || deployments.length === 0) {
      return snapshot;
    }

    for (const dep of deployments) {
      try {
        const statusRes = await requestFn(
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/deployments/${dep.id}/statuses?per_page=5`,
        );
        const statuses = (await statusRes.json()) as DeploymentStatusApiItem[];
        const latest = Array.isArray(statuses) ? statuses[0] : undefined;
        if (!latest) {
          continue;
        }
        const envUrl =
          typeof latest.environment_url === 'string' &&
          /^https?:\/\//i.test(latest.environment_url.trim())
            ? latest.environment_url.trim()
            : undefined;
        if (envUrl && !snapshot.previewUrl) {
          snapshot.previewUrl = envUrl;
        }
        if (latest.state === 'failure' || latest.state === 'error') {
          snapshot.failedDeployment = {
            environment: dep.environment ?? 'deployment',
            state: latest.state,
            description: latest.description?.trim() || 'Deployment failed.',
            targetUrl: latest.target_url?.trim() || undefined,
          };
        } else if (latest.state === 'success' && envUrl) {
          snapshot.succeededWithUrl = true;
        }
      } catch {
        // Skip deployments whose statuses cannot be read.
      }
    }
  } catch {
    // Deployment API may be disabled or unauthorized under limited PAT scopes.
  }
  return snapshot;
}

export interface WaitForCommitChecksInternalOptions
  extends WaitForCommitChecksOptions {
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Pure CI polling engine parameterized by `requestFn`, `now`, and `sleep` so
 * it can be unit-tested with mocked GitHub responses without React Native deps.
 */
export async function waitForCommitChecksWithRequest(
  requestFn: GithubRequestLike,
  owner: string,
  repo: string,
  sha: string,
  options: WaitForCommitChecksInternalOptions = {},
): Promise<CommitChecksResult> {
  const intervalMs = Math.max(2000, options.intervalMs ?? 5000);
  const timeoutMs = Math.max(intervalMs, options.timeoutMs ?? 240_000);
  const noChecksGraceMs = Math.min(
    timeoutMs,
    Math.max(10_000, options.noChecksGraceMs ?? 60_000),
  );
  const nowFn = options.now ?? Date.now;
  const sleepFn = options.sleep ?? defaultSleep;
  const startedAt = nowFn();
  const baseRepo = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  let lastDeploymentSnapshot: DeploymentCheckSnapshot = {
    succeededWithUrl: false,
  };
  let lastPreviewUrl: string | undefined;
  let pollIndex = 0;
  let firstGreenAt: number | null = null;
  let consecutiveGreenPolls = 0;

  while (nowFn() - startedAt < timeoutMs) {
    if (options.signal?.aborted) {
      return {
        state: 'aborted',
        sha,
        summary: 'CI check polling cancelled.',
        previewUrl: lastPreviewUrl,
        elapsedMs: nowFn() - startedAt,
      };
    }

    pollIndex += 1;
    const shouldFetchDeployments = pollIndex % 3 === 1;

    const [checkRunsRes, statusRes, runsRes, deploymentSnapshot] =
      await Promise.all([
        requestFn(`${baseRepo}/commits/${encodeURIComponent(sha)}/check-runs`)
          .then((r) => r.json() as Promise<CheckRunsApiResponse>)
          .catch(() => ({ check_runs: [] }) as CheckRunsApiResponse),
        requestFn(`${baseRepo}/commits/${encodeURIComponent(sha)}/status`)
          .then((r) => r.json() as Promise<CombinedStatusApiResponse>)
          .catch(() => ({ statuses: [] }) as CombinedStatusApiResponse),
        requestFn(
          `${baseRepo}/actions/runs?head_sha=${encodeURIComponent(sha)}&per_page=10`,
        )
          .then((r) => r.json() as Promise<{ workflow_runs?: WorkflowRunApi[] }>)
          .catch(() => ({ workflow_runs: [] })),
        shouldFetchDeployments
          ? fetchDeploymentSnapshot(requestFn, owner, repo, sha)
          : Promise.resolve(lastDeploymentSnapshot),
      ]);

    if (shouldFetchDeployments) {
      lastDeploymentSnapshot = deploymentSnapshot;
    }

    if (
      lastDeploymentSnapshot.previewUrl &&
      lastDeploymentSnapshot.previewUrl !== lastPreviewUrl
    ) {
      lastPreviewUrl = lastDeploymentSnapshot.previewUrl;
      options.onPreviewUrl?.(lastPreviewUrl);
    }

    const elapsedMs = nowFn() - startedAt;
    const checkRuns = Array.isArray(checkRunsRes.check_runs)
      ? checkRunsRes.check_runs
      : [];
    const statuses = Array.isArray(statusRes.statuses)
      ? statusRes.statuses
      : [];
    const workflowRuns = Array.isArray(runsRes.workflow_runs)
      ? runsRes.workflow_runs
      : [];

    const hasChecksOrStatuses =
      checkRuns.length > 0 || statuses.length > 0 || workflowRuns.length > 0;
    const hasDeploymentSignal =
      Boolean(lastDeploymentSnapshot.failedDeployment) ||
      lastDeploymentSnapshot.succeededWithUrl ||
      Boolean(lastPreviewUrl);

    if (!hasChecksOrStatuses && !hasDeploymentSignal) {
      firstGreenAt = null;
      consecutiveGreenPolls = 0;
      options.onStatus?.({
        state: 'pending',
        summary: 'Waiting for CI checks to start...',
        elapsedMs,
        previewUrl: lastPreviewUrl,
      });
      if (elapsedMs >= noChecksGraceMs) {
        return {
          state: 'none',
          sha,
          summary: 'No CI configured for this commit.',
          previewUrl: lastPreviewUrl,
          elapsedMs,
        };
      }
      await sleepFn(intervalMs, options.signal);
      continue;
    }

    const failedCheck = checkRuns.find(
      (cr) =>
        cr.status === 'completed' &&
        cr.conclusion &&
        !GREEN_CONCLUSIONS.has(cr.conclusion),
    );
    const failedStatus = statuses.find(
      (st) => st.state === 'failure' || st.state === 'error',
    );
    const failedRun = workflowRuns.find(
      (wr) =>
        wr.status === 'completed' &&
        wr.conclusion &&
        !GREEN_CONCLUSIONS.has(wr.conclusion),
    );
    const failedDeployment = lastDeploymentSnapshot.failedDeployment;

    if (failedCheck || failedStatus || failedRun || failedDeployment) {
      firstGreenAt = null;
      consecutiveGreenPolls = 0;
      const snippets: string[] = [];
      if (failedCheck) {
        const header = `Check "${failedCheck.name ?? failedCheck.id}" ${failedCheck.conclusion ?? 'failed'}${
          failedCheck.html_url ? ` (${failedCheck.html_url})` : ''
        }`;
        const outText = [failedCheck.output?.title, failedCheck.output?.summary]
          .filter(Boolean)
          .join(': ');
        const logSnippet = await fetchJobLogSnippet(
          requestFn,
          owner,
          repo,
          failedCheck.id,
          outText ? `${header}\n${outText}` : header,
        );
        snippets.push(logSnippet);
      }
      if (failedStatus) {
        snippets.push(
          `Status "${failedStatus.context ?? 'check'}" ${failedStatus.state}: ${
            failedStatus.description ?? 'Failed'
          }${failedStatus.target_url ? ` — ${failedStatus.target_url}` : ''}`,
        );
      }
      if (failedDeployment) {
        snippets.push(
          `Deployment "${failedDeployment.environment}" ${failedDeployment.state}: ${failedDeployment.description}${
            failedDeployment.targetUrl ? ` — ${failedDeployment.targetUrl}` : ''
          }`,
        );
      }
      if (failedRun && !failedCheck) {
        snippets.push(
          `Workflow "${failedRun.name ?? failedRun.id}" ${failedRun.conclusion ?? 'failed'}${
            failedRun.html_url ? ` (${failedRun.html_url})` : ''
          }`,
        );
      }
      return {
        state: 'failure',
        sha,
        summary: failedCheck
          ? `Check failed: ${failedCheck.name ?? failedCheck.id}`
          : failedDeployment
            ? `Deployment failed: ${failedDeployment.environment}`
            : failedStatus
              ? `Status failed: ${failedStatus.context ?? 'check'}`
              : `Workflow failed: ${failedRun?.name ?? failedRun?.id}`,
        errorSnippet: trimToTailLines(snippets.join('\n\n')),
        previewUrl: lastPreviewUrl,
        elapsedMs,
      };
    }

    const allChecksDone = checkRuns.every((cr) => cr.status === 'completed');
    const allStatusesDone = statuses.every((st) => st.state !== 'pending');
    const allRunsDone = workflowRuns.every((wr) => wr.status === 'completed');
    const deploymentOnlySuccess =
      !hasChecksOrStatuses && lastDeploymentSnapshot.succeededWithUrl;

    if (allChecksDone && allStatusesDone && allRunsDone && (hasChecksOrStatuses || deploymentOnlySuccess)) {
      const currentNow = nowFn();
      if (firstGreenAt === null) {
        firstGreenAt = currentNow;
        consecutiveGreenPolls = 1;
      } else {
        consecutiveGreenPolls += 1;
      }

      const gapMs = currentNow - firstGreenAt;
      if (consecutiveGreenPolls >= 2 && gapMs >= MIN_CONFIRM_GAP_MS) {
        options.onStatus?.({
          state: 'success',
          summary: 'All checks passed.',
          elapsedMs,
          previewUrl: lastPreviewUrl,
        });
        return {
          state: 'success',
          sha,
          summary: deploymentOnlySuccess
            ? `Deployment succeeded. Preview: ${lastPreviewUrl}`
            : `All ${checkRuns.length + statuses.length + workflowRuns.length} check(s) passed.${
                lastPreviewUrl ? ` Preview: ${lastPreviewUrl}` : ''
              }`,
          previewUrl: lastPreviewUrl,
          elapsedMs,
        };
      }

      options.onStatus?.({
        state: 'pending',
        summary: 'Checks green — confirming stability...',
        elapsedMs,
        previewUrl: lastPreviewUrl,
      });
      await sleepFn(
        Math.max(intervalMs, MIN_CONFIRM_GAP_MS - gapMs),
        options.signal,
      );
      continue;
    }

    firstGreenAt = null;
    consecutiveGreenPolls = 0;

    const pendingNames = [
      ...checkRuns
        .filter((cr) => cr.status !== 'completed')
        .map((cr) => cr.name ?? 'check'),
      ...statuses
        .filter((st) => st.state === 'pending')
        .map((st) => st.context ?? 'status'),
      ...workflowRuns
        .filter((wr) => wr.status !== 'completed')
        .map((wr) => wr.name ?? 'workflow'),
    ];
    options.onStatus?.({
      state: 'pending',
      summary:
        pendingNames.length > 0
          ? `Running: ${pendingNames.slice(0, 3).join(', ')}`
          : 'Waiting for checks...',
      elapsedMs,
      previewUrl: lastPreviewUrl,
    });

    await sleepFn(intervalMs, options.signal);
  }

  return {
    state: 'timeout',
    sha,
    summary: `CI checks timed out after ${Math.round(timeoutMs / 1000)}s.`,
    previewUrl: lastPreviewUrl,
    elapsedMs: nowFn() - startedAt,
  };
}
