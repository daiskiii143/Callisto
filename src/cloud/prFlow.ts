import { buildCallistoBranchName, buildPrBody } from './prCore';
import type { AtomicCommitResult, GitHubPullRequestResult } from './types';

export interface ActiveBranchState {
  branch: string;
  prNumber?: number;
  prUrl?: string;
  prTitle?: string;
  lastCommitMessage?: string;
  changedFiles?: string[];
}

const activeBranchByThread = new Map<string, ActiveBranchState>();

export function getThreadActiveBranch(threadId: string): ActiveBranchState | null {
  return activeBranchByThread.get(threadId) ?? null;
}

export function setThreadActiveBranch(
  threadId: string,
  state: ActiveBranchState | null,
): void {
  if (!state) {
    activeBranchByThread.delete(threadId);
    return;
  }
  activeBranchByThread.set(threadId, state);
}

export function clearThreadActiveBranch(threadId: string): void {
  activeBranchByThread.delete(threadId);
}

/**
 * Clears any thread's in-memory `activeBranch` matching a merged/closed branch name.
 */
export function clearActiveBranchByName(branch: string | null | undefined): void {
  if (!branch) return;
  for (const [threadId, state] of activeBranchByThread.entries()) {
    if (state.branch === branch) {
      activeBranchByThread.delete(threadId);
    }
  }
}

export interface CommitWithPrFlowDeps {
  createBranchFromRef: (newBranch: string, baseBranch: string) => Promise<unknown>;
  deleteBranch: (branch: string) => Promise<unknown>;
  commitFilesAtomic: (branch: string, message: string) => Promise<AtomicCommitResult>;
  createPullRequest: (input: {
    title: string;
    body: string;
    head: string;
    base: string;
  }) => Promise<GitHubPullRequestResult>;
}

export interface CommitWithPrFlowInput {
  baseBranch: string;
  message: string;
  changedFiles: readonly string[];
  plan?: string | readonly string[] | null;
  straightToMain: boolean;
  existingActiveBranch: ActiveBranchState | null;
  branchIdOverride?: string;
}

export type CommitWithPrFlowResult =
  | {
      ok: true;
      mode: 'direct' | 'pr_created' | 'pr_reused';
      result: AtomicCommitResult;
      activeBranch: ActiveBranchState | null;
    }
  | {
      ok: false;
      stage: 'branch_create' | 'commit' | 'pr_create';
      error: string;
      branch?: string;
      branchDeleted?: boolean;
      commitSha?: string;
      commitUrl?: string;
      filesChanged?: number;
      activeBranch: ActiveBranchState | null;
    };

/**
 * Executes PR-first commit logic with strict single-PR-per-turn reuse and
 * safe cleanup on failure:
 * - If `straightToMain`: commits directly to `baseBranch`.
 * - If `existingActiveBranch`: commits to that branch and does NOT open another PR.
 * - Otherwise: creates `callisto/<slug>-<id>`, commits, and opens a PR.
 * - If commit throws after creating a branch: deletes the branch (best effort).
 * - If commit succeeds but PR creation throws: keeps the branch and returns its name
 *   so the caller/model can retry only the PR step.
 */
export async function commitWithPrFlow(
  deps: CommitWithPrFlowDeps,
  input: CommitWithPrFlowInput,
): Promise<CommitWithPrFlowResult> {
  if (input.straightToMain) {
    try {
      const result = await deps.commitFilesAtomic(input.baseBranch, input.message);
      return {
        ok: true,
        mode: 'direct',
        result,
        activeBranch: null,
      };
    } catch (error) {
      return {
        ok: false,
        stage: 'commit',
        error: error instanceof Error ? error.message : 'Commit failed.',
        activeBranch: input.existingActiveBranch,
      };
    }
  }

  const reused = input.existingActiveBranch;
  const targetBranch = reused
    ? reused.branch
    : buildCallistoBranchName(input.message, input.branchIdOverride);
  const createdNewBranch = !reused;

  if (createdNewBranch) {
    try {
      await deps.createBranchFromRef(targetBranch, input.baseBranch);
    } catch (error) {
      return {
        ok: false,
        stage: 'branch_create',
        branch: targetBranch,
        branchDeleted: false,
        error: `Failed to create branch "${targetBranch}": ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
        activeBranch: null,
      };
    }
  }

  let commitResult: AtomicCommitResult;
  try {
    commitResult = await deps.commitFilesAtomic(targetBranch, input.message);
  } catch (error) {
    let branchDeleted = false;
    if (createdNewBranch) {
      try {
        await deps.deleteBranch(targetBranch);
        branchDeleted = true;
      } catch {
        // Best-effort cleanup.
      }
    }
    return {
      ok: false,
      stage: 'commit',
      branch: targetBranch,
      branchDeleted,
      error: `Failed to commit to "${targetBranch}": ${
        error instanceof Error ? error.message : 'unknown error'
      }${
        createdNewBranch
          ? branchDeleted
            ? ' (created branch was deleted).'
            : ' (best-effort branch deletion failed).'
          : ''
      }`,
      activeBranch: reused,
    };
  }

  // Follow-up commit on an existing active branch that already has a PR: do NOT open another PR.
  if (reused && reused.prNumber) {
    commitResult.prNumber = reused.prNumber;
    commitResult.prUrl = reused.prUrl;
    const mergedFiles = Array.from(
      new Set([...(reused.changedFiles ?? []), ...input.changedFiles]),
    );
    return {
      ok: true,
      mode: 'pr_reused',
      result: commitResult,
      activeBranch: {
        ...reused,
        lastCommitMessage: input.message,
        changedFiles: mergedFiles,
      },
    };
  }

  // First commit on a new branch OR follow-up on a branch whose PR was not yet opened: open a PR.
  const mergedChangedFiles = Array.from(
    new Set([...(reused?.changedFiles ?? []), ...input.changedFiles]),
  );
  const body = buildPrBody({
    changedFiles: mergedChangedFiles,
    plan: input.plan ?? null,
  });
  try {
    const pr = await deps.createPullRequest({
      title: input.message,
      body,
      head: targetBranch,
      base: input.baseBranch,
    });
    commitResult.prNumber = pr.number;
    commitResult.prUrl = pr.htmlUrl;
    const nextState: ActiveBranchState = {
      branch: targetBranch,
      prNumber: pr.number,
      prUrl: pr.htmlUrl,
      prTitle: pr.title,
      lastCommitMessage: input.message,
      changedFiles: mergedChangedFiles,
    };
    return {
      ok: true,
      mode: 'pr_created',
      result: commitResult,
      activeBranch: nextState,
    };
  } catch (error) {
    // Commit already succeeded: keep the branch so the model can retry only PR creation.
    const pendingState: ActiveBranchState = {
      branch: targetBranch,
      lastCommitMessage: input.message,
      changedFiles: mergedChangedFiles,
    };
    return {
      ok: false,
      stage: 'pr_create',
      branch: targetBranch,
      branchDeleted: false,
      commitSha: commitResult.commitSha,
      commitUrl: commitResult.url,
      filesChanged: commitResult.filesChanged,
      error: `Commit succeeded on branch "${targetBranch}" (sha: ${commitResult.commitSha}), but opening the PR failed: ${
        error instanceof Error ? error.message : 'unknown error'
      }. Retry opening the PR from branch "${targetBranch}".`,
      activeBranch: pendingState,
    };
  }
}
