import type { ToolExecutor } from '@/agent';
import { blobCacheRepo, getSecret } from '@/storage';

import {
  MAX_SELF_HEAL_RETRIES,
  getFailedRunErrorSnippet,
  getLatestWorkflowRun,
  waitForCommitChecks,
} from './ciPoller';
import {
  commitFilesAtomic,
  createBranchFromRef,
  createPullRequest,
  deleteBranch,
  formatCompactRepoMap,
  getBlobContent,
  getBranchHeadSha,
  getRepoTree,
  readFile,
} from './github';
import { buildPrBody } from './prCore';
import {
  commitWithPrFlow,
  getThreadActiveBranch,
  setThreadActiveBranch,
} from './prFlow';
import {
  DEFAULT_GREP_MAX_RESULTS,
  GREP_PREFETCH_CONCURRENCY,
  GREP_PREFETCH_MAX_BLOBS,
  MAX_TEXT_BLOB_BYTES,
  capOutputUtf8,
  grepOverCachedFiles,
  isLikelyBinaryText,
  matchGlob,
  prefetchMissingBlobs,
} from './searchCore';
import {
  ensureCreatesDoNotExist,
  findDuplicateCommitPath,
  stagePatchedFile,
} from './stagedPatches';
import type {
  AtomicFileChange,
  CommitChecksState,
  GitHubRepoTreeResult,
  RepoContext,
  SearchReplacePatch,
  StagedPatch,
} from './types';

export interface CloudToolsCallbacks {
  onPatchProposed?: (patch: StagedPatch) => void;
  onCommitCompleted?: (
    commitSha: string,
    commitUrl: string,
    filesChanged: number,
    meta?: {
      branch: string;
      prNumber?: number;
      prUrl?: string;
      title?: string;
    },
  ) => void;
  onCiStatus?: (status: {
    state: CommitChecksState;
    summary: string;
    elapsedMs: number;
    previewUrl?: string;
  }) => void;
  onPreviewUrl?: (url: string) => void;
  noCiDetected?: () => boolean;
  onNoCiChange?: (noCi: boolean) => void;
  commitStraightToMain?: () => boolean;
  getPlanSummary?: () => string | readonly string[] | null;
}

const treeCacheByRepoRef = new Map<
  string,
  { headSha: string; tree: GitHubRepoTreeResult }
>();

async function getCachedRepoTree(
  ctx: RepoContext,
  branchRef?: string,
): Promise<GitHubRepoTreeResult> {
  const ref = branchRef || ctx.branch;
  const key = `${ctx.owner}/${ctx.repo}@${ref}`;
  const headSha = await getBranchHeadSha(ctx.owner, ctx.repo, ref).catch(
    () => null,
  );
  const existing = treeCacheByRepoRef.get(key);
  if (headSha && existing && existing.headSha === headSha) {
    return existing.tree;
  }
  const tree = await getRepoTree(ctx.owner, ctx.repo, headSha ?? ref);
  treeCacheByRepoRef.set(key, { headSha: headSha ?? tree.sha, tree });
  return tree;
}

function resolveReadBranch(ctx: RepoContext, threadId: string): string {
  return getThreadActiveBranch(threadId)?.branch ?? ctx.branch;
}

const stagedPatchesByThread = new Map<string, Map<string, StagedPatch>>();

function getThreadPatchMap(threadId: string): Map<string, StagedPatch> {
  let map = stagedPatchesByThread.get(threadId);
  if (!map) {
    map = new Map<string, StagedPatch>();
    stagedPatchesByThread.set(threadId, map);
  }
  return map;
}

export function getStagedPatchesForThread(
  threadId: string,
  patchIds?: readonly string[],
): StagedPatch[] {
  const map = stagedPatchesByThread.get(threadId);
  if (!map) {
    return [];
  }
  if (!patchIds || patchIds.length === 0) {
    return Array.from(map.values());
  }
  const out: StagedPatch[] = [];
  for (const id of patchIds) {
    const patch = map.get(id);
    if (patch) {
      out.push(patch);
    }
  }
  return out;
}

/**
 * Registers Callisto's GitHub cloud tools against Step 4's `ToolExecutor`
 * registry while preserving strict approval gates on commit actions.
 */
export function registerCloudTools(
  registry: ToolExecutor,
  getRepoContext: () => RepoContext | null,
  callbacks?: CloudToolsCallbacks,
): void {
  let commitsInTurn = 0;
  const maxCommitsInTurn = 1 + MAX_SELF_HEAL_RETRIES;

  const requireContext = (): RepoContext => {
    const ctx = getRepoContext();
    if (!ctx) {
      throw new Error(
        'No GitHub repository is connected to the active project. Connect one in Files.',
      );
    }
    return ctx;
  };

  registry.registerTool({
    definition: {
      name: 'list_repo_files',
      description:
        'List filtered repository files on the active branch (excludes node_modules, builds, lockfiles, and binaries).',
      parameters: {
        type: 'object',
        properties: {
          maxEntries: {
            type: 'integer',
            description: 'Maximum file paths to return (default 120).',
          },
        },
      },
    },
    riskLevel: 'read',
    async execute(args, context) {
      const ctx = requireContext();
      const maxEntries =
        typeof args.maxEntries === 'number'
          ? Math.max(10, Math.min(args.maxEntries, 300))
          : 120;
      const readBranch = resolveReadBranch(ctx, context.threadId);
      const tree = await getCachedRepoTree(ctx, readBranch);
      const map = formatCompactRepoMap(tree.entries, maxEntries);
      return {
        ok: true,
        content: map || '(repository tree is empty)',
        data: { count: tree.entries.length, truncated: tree.truncated, branch: readBranch },
      };
    },
  });

  registry.registerTool({
    definition: {
      name: 'glob_repo',
      description:
        'Find repository file paths matching a glob pattern (e.g. "src/**/*.ts", "*.json"). Uses the cached recursive git tree for the current head SHA. Output capped at 8 KB.',
      parameters: {
        type: 'object',
        required: ['pattern'],
        properties: {
          pattern: {
            type: 'string',
            description: 'Glob pattern to match repository paths against.',
          },
        },
      },
    },
    riskLevel: 'read',
    requiresApproval: false,
    async execute(args, context) {
      const ctx = requireContext();
      const pattern = String(args.pattern ?? '').trim();
      if (!pattern) {
        return { ok: false, content: 'pattern is required for glob_repo.' };
      }
      const readBranch = resolveReadBranch(ctx, context.threadId);
      const tree = await getCachedRepoTree(ctx, readBranch);
      const matched = tree.entries
        .filter((entry) => entry.type === 'blob' && matchGlob(pattern, entry.path))
        .map((entry) => entry.path);
      const raw =
        matched.length > 0
          ? matched.join('\n')
          : `No files matched pattern "${pattern}".`;
      return {
        ok: true,
        content: capOutputUtf8(raw),
        data: { count: matched.length, pattern, treeSha: tree.sha, branch: readBranch },
      };
    },
  });

  registry.registerTool({
    definition: {
      name: 'grep_repo',
      description:
        'Search repository text files (under 200 KB) for a regex or substring pattern. Prefetches missing text blobs lazily (concurrency 6, max 150 per call) and caches them in SQLite by blob SHA. Returns path, line number, and one line of context. Output capped at 8 KB.',
      parameters: {
        type: 'object',
        required: ['pattern'],
        properties: {
          pattern: {
            type: 'string',
            description: 'Regular expression or case-insensitive substring to search for.',
          },
          glob: {
            type: 'string',
            description: 'Optional glob pattern to restrict which files are searched.',
          },
          maxResults: {
            type: 'integer',
            description: 'Maximum matching lines to return (default 50).',
          },
        },
      },
    },
    riskLevel: 'read',
    requiresApproval: false,
    async execute(args, context) {
      const ctx = requireContext();
      const pattern = String(args.pattern ?? '').trim();
      if (!pattern) {
        return { ok: false, content: 'pattern is required for grep_repo.' };
      }
      const globPattern = typeof args.glob === 'string' ? args.glob.trim() : '';
      const maxResults =
        typeof args.maxResults === 'number'
          ? Math.max(1, Math.min(Math.floor(args.maxResults), 200))
          : DEFAULT_GREP_MAX_RESULTS;

      const readBranch = resolveReadBranch(ctx, context.threadId);
      const tree = await getCachedRepoTree(ctx, readBranch);
      const blobEntries = tree.entries.filter(
        (entry) =>
          entry.type === 'blob' &&
          (!globPattern || matchGlob(globPattern, entry.path)),
      );

      const cachedMap = await blobCacheRepo
        .getCachedBlobs(blobEntries.map((entry) => entry.sha))
        .catch(() => new Map<string, string>());

      const hasGithubPat = Boolean(await getSecret('github_pat').catch(() => null));
      const maxBlobsForCall = hasGithubPat ? GREP_PREFETCH_MAX_BLOBS : 20;

      const prefetch = await prefetchMissingBlobs({
        targets: blobEntries,
        cachedShas: new Set(cachedMap.keys()),
        getBlobContent: (sha) => getBlobContent(ctx.owner, ctx.repo, sha),
        saveCachedBlob: (sha, content, size) =>
          blobCacheRepo.saveCachedBlob(sha, content, size),
        concurrency: GREP_PREFETCH_CONCURRENCY,
        maxBlobs: maxBlobsForCall,
        maxBlobBytes: MAX_TEXT_BLOB_BYTES,
        signal: context.signal,
      });

      for (const [sha, content] of prefetch.fetched.entries()) {
        cachedMap.set(sha, content);
      }

      const cachedFiles: { path: string; content: string }[] = [];
      let unscannedCount = prefetch.skippedBinaryOrOversized + prefetch.remainingUnfetched;

      for (const entry of blobEntries) {
        const cached = cachedMap.get(entry.sha);
        if (cached === undefined) {
          continue;
        }
        if (isLikelyBinaryText(cached)) {
          unscannedCount += 1;
          continue;
        }
        cachedFiles.push({ path: entry.path, content: cached });
      }

      const result = grepOverCachedFiles(cachedFiles, pattern, {
        maxResults,
        unscannedFiles: unscannedCount,
      });

      const totalEntries = blobEntries.length;
      const lines = result.matches.map(
        (m) => `${m.path}:${m.line}: ${m.context}`,
      );
      const summaryParts: string[] = [];
      if (prefetch.remainingUnfetched > 0) {
        summaryParts.push(
          `scanned ${result.scannedFiles} of ${totalEntries} files; narrow with glob`,
        );
      } else {
        summaryParts.push(
          `Scanned ${result.scannedFiles} file(s); ${result.unscannedFiles} skipped (>200 KB or binary).`,
        );
      }
      if (!hasGithubPat && prefetch.remainingUnfetched > 0) {
        summaryParts.push('(capped at 20 blobs without a GitHub token)');
      }
      if (prefetch.aborted) {
        summaryParts.push('Prefetch aborted early.');
      }
      if (result.truncatedByLimit) {
        summaryParts.push(`Capped at ${maxResults} matches.`);
      }
      const summary = summaryParts.join(' ');
      const output =
        lines.length > 0
          ? `${summary}\n${lines.join('\n')}`
          : `${summary}\nNo matches found for "${pattern}".`;

      return {
        ok: true,
        content: capOutputUtf8(output),
        data: {
          ...result,
          totalFiles: totalEntries,
          branch: readBranch,
          remainingUnfetched: prefetch.remainingUnfetched,
        },
      };
    },
  });

  registry.registerTool({
    definition: {
      name: 'read_repo_file',
      description: 'Read the UTF-8 contents and SHA of a file in the connected repository.',
      parameters: {
        type: 'object',
        required: ['path'],
        properties: {
          path: { type: 'string', description: 'Relative repository file path.' },
        },
      },
    },
    riskLevel: 'read',
    async execute(args, context) {
      const ctx = requireContext();
      const readBranch = resolveReadBranch(ctx, context.threadId);
      const path = String(args.path ?? '').trim();
      const file = await readFile(ctx.owner, ctx.repo, path, readBranch);
      if (file.size <= MAX_TEXT_BLOB_BYTES && !isLikelyBinaryText(file.content)) {
        await blobCacheRepo
          .saveCachedBlob(file.sha, file.content, file.size)
          .catch(() => {});
      }
      return {
        ok: true,
        content: file.content,
        data: { path: file.path, sha: file.sha, size: file.size, branch: readBranch },
      };
    },
  });

  registry.registerTool({
    definition: {
      name: 'propose_file_patch',
      description:
        'Apply strict exact search-and-replace patches to an existing file in memory, stage the patch, and return a patchId and unified diff. Does not modify the repository.',
      parameters: {
        type: 'object',
        required: ['path', 'patches'],
        properties: {
          path: { type: 'string', description: 'Relative file path to patch.' },
          patches: {
            type: 'array',
            items: {
              type: 'object',
              required: ['search', 'replace'],
              properties: {
                search: { type: 'string' },
                replace: { type: 'string' },
              },
            },
          },
        },
      },
    },
    riskLevel: 'read',
    requiresApproval: false,
    async execute(args, context) {
      const ctx = requireContext();
      const path = String(args.path ?? '').trim();
      const patches = Array.isArray(args.patches)
        ? (args.patches as SearchReplacePatch[])
        : [];
      const readBranch = resolveReadBranch(ctx, context.threadId);
      const file = await readFile(ctx.owner, ctx.repo, path, readBranch);
      if (file.size <= MAX_TEXT_BLOB_BYTES && !isLikelyBinaryText(file.content)) {
        await blobCacheRepo
          .saveCachedBlob(file.sha, file.content, file.size)
          .catch(() => {});
      }
      const stagedResult = stagePatchedFile({
        patchMap: getThreadPatchMap(context.threadId),
        path,
        remoteContent: file.content,
        remoteSha: file.sha,
        patches,
      });
      if (!stagedResult.ok) {
        return {
          ok: false,
          content: stagedResult.error,
        };
      }
      const { staged } = stagedResult;
      callbacks?.onPatchProposed?.(staged);
      return {
        ok: true,
        content: `patchId: ${staged.id}\n${staged.diff.text}`,
        data: {
          patchId: staged.id,
          path: staged.path,
          baseSha: staged.baseSha,
          additions: staged.diff.additions,
          deletions: staged.diff.deletions,
        },
      };
    },
  });

  registry.registerTool({
    definition: {
      name: 'commit_repo_changes',
      description:
        'Atomically commit staged patches (via patchIds), new file creates, and deletes in a single Git commit. Existing files may only be updated via patchIds returned by propose_file_patch.',
      parameters: {
        type: 'object',
        required: ['message'],
        properties: {
          message: { type: 'string', description: 'Conventional commit message.' },
          patchIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'Patch IDs previously staged by propose_file_patch.',
          },
          creates: {
            type: 'array',
            items: {
              type: 'object',
              required: ['path', 'content'],
              properties: {
                path: { type: 'string' },
                content: { type: 'string' },
              },
            },
            description: 'New files to create.',
          },
          deletes: {
            type: 'array',
            items: { type: 'string' },
            description: 'File paths to delete.',
          },
        },
      },
    },
    riskLevel: 'write',
    requiresApproval: true,
    async execute(args, context) {
      if (commitsInTurn >= maxCommitsInTurn) {
        return {
          ok: false,
          content: `Self-heal retry limit reached (${maxCommitsInTurn} commits in this turn: 1 initial + ${MAX_SELF_HEAL_RETRIES} retries). Stop committing and report the current failure to the user.`,
        };
      }

      const ctx = requireContext();
      const message = String(args.message ?? '').trim();
      const patchIds = Array.isArray(args.patchIds)
        ? (args.patchIds as unknown[]).filter((v): v is string => typeof v === 'string')
        : [];
      const creates = Array.isArray(args.creates)
        ? (args.creates as { path?: unknown; content?: unknown }[]).filter(
            (c): c is { path: string; content: string } =>
              Boolean(c && typeof c.path === 'string' && typeof c.content === 'string'),
          )
        : [];
      const deletes = Array.isArray(args.deletes)
        ? (args.deletes as unknown[]).filter((v): v is string => typeof v === 'string')
        : [];

      if (patchIds.length === 0 && creates.length === 0 && deletes.length === 0) {
        return {
          ok: false,
          content:
            'Nothing to commit. Provide patchIds from propose_file_patch, creates, or deletes.',
        };
      }

      const patchMap = getThreadPatchMap(context.threadId);
      const resolvedPatches: StagedPatch[] = [];

      for (const patchId of patchIds) {
        const staged = patchMap.get(patchId);
        if (!staged) {
          return {
            ok: false,
            content: `Unknown patchId "${patchId}". Call propose_file_patch first.`,
          };
        }
        resolvedPatches.push(staged);
      }

      const duplicateError = findDuplicateCommitPath(
        resolvedPatches.map((p) => p.path),
        creates.map((c) => c.path),
        deletes,
      );
      if (duplicateError) {
        return {
          ok: false,
          content: duplicateError,
        };
      }

      const readBranch = resolveReadBranch(ctx, context.threadId);
      const createExistsError = await ensureCreatesDoNotExist(
        creates.map((c) => c.path),
        (path) => readFile(ctx.owner, ctx.repo, path, readBranch),
      );
      if (createExistsError) {
        return {
          ok: false,
          content: createExistsError,
        };
      }

      const changes: AtomicFileChange[] = [];

      for (const staged of resolvedPatches) {
        const currentFile = await readFile(
          ctx.owner,
          ctx.repo,
          staged.path,
          readBranch,
        );
        if (staged.baseSha && currentFile.sha !== staged.baseSha) {
          return {
            ok: false,
            content: `${staged.path}: file changed since proposal, propose again`,
          };
        }
        changes.push({
          path: staged.path,
          action: 'update',
          content: staged.afterContent ?? '',
        });
      }

      for (const create of creates) {
        changes.push({
          path: create.path.trim(),
          action: 'create',
          content: create.content,
        });
      }

      for (const delPath of deletes) {
        changes.push({
          path: delPath.trim(),
          action: 'delete',
        });
      }

      const straightToMain = Boolean(callbacks?.commitStraightToMain?.());
      const existingActive = getThreadActiveBranch(context.threadId);
      const flow = await commitWithPrFlow(
        {
          createBranchFromRef: (newBranch, baseBranch) =>
            createBranchFromRef(ctx.owner, ctx.repo, newBranch, baseBranch),
          deleteBranch: (branch) => deleteBranch(ctx.owner, ctx.repo, branch),
          commitFilesAtomic: (branch, msg) =>
            commitFilesAtomic(ctx.owner, ctx.repo, branch, msg, changes),
          createPullRequest: (input) =>
            createPullRequest(ctx.owner, ctx.repo, input),
        },
        {
          baseBranch: ctx.branch,
          message,
          changedFiles: changes.map((c) => c.path),
          plan: callbacks?.getPlanSummary?.() ?? null,
          straightToMain,
          existingActiveBranch: existingActive,
        },
      );

      setThreadActiveBranch(context.threadId, flow.activeBranch);

      if (!flow.ok) {
        if (flow.stage === 'pr_create' && flow.commitSha) {
          commitsInTurn += 1;
          for (const patchId of patchIds) {
            patchMap.delete(patchId);
          }
          callbacks?.onCommitCompleted?.(
            flow.commitSha,
            flow.commitUrl ?? '',
            flow.filesChanged ?? changes.length,
            { branch: flow.branch ?? '' },
          );
        }
        return {
          ok: false,
          content: flow.error,
          data: {
            stage: flow.stage,
            branch: flow.branch,
            branchDeleted: flow.branchDeleted,
            sha: flow.commitSha,
          },
        };
      }

      const { result } = flow;
      commitsInTurn += 1;

      for (const patchId of patchIds) {
        patchMap.delete(patchId);
      }

      callbacks?.onCommitCompleted?.(
        result.commitSha,
        result.url,
        result.filesChanged,
        {
          branch: result.branch,
          prNumber: flow.activeBranch?.prNumber,
          prUrl: flow.activeBranch?.prUrl,
          title: flow.activeBranch?.prTitle,
        },
      );

      if (flow.mode === 'pr_created' || flow.mode === 'pr_reused') {
        const verb = flow.mode === 'pr_created' ? 'Opened' : 'Updated';
        return {
          ok: true,
          content: `${verb} PR #${flow.activeBranch?.prNumber ?? '?'} on branch ${result.branch}\nprUrl: ${flow.activeBranch?.prUrl ?? ''}\nsha: ${result.commitSha}`,
          data: {
            prUrl: flow.activeBranch?.prUrl,
            sha: result.commitSha,
            prNumber: flow.activeBranch?.prNumber,
            branch: result.branch,
            url: result.url,
            filesChanged: result.filesChanged,
            reusedPr: flow.mode === 'pr_reused',
          },
        };
      }

      return {
        ok: true,
        content: `Committed ${result.filesChanged} file(s) to ${result.branch}\nsha: ${result.commitSha}\nurl: ${result.url}`,
        data: result,
      };
    },
  });

  registry.registerTool({
    definition: {
      name: 'open_pull_request',
      description:
        'Open a pull request for the current thread active branch if it does not already have one.',
      parameters: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Optional PR title (defaults to the last commit message).',
          },
        },
      },
    },
    riskLevel: 'write',
    requiresApproval: false,
    async execute(args, context) {
      const ctx = requireContext();
      const active = getThreadActiveBranch(context.threadId);
      if (!active?.branch) {
        return {
          ok: false,
          content: 'No active branch exists for this thread yet. Call commit_repo_changes first.',
        };
      }
      if (active.prNumber && active.prUrl) {
        return {
          ok: true,
          content: `PR #${active.prNumber} is already open for branch ${active.branch}\nprUrl: ${active.prUrl}`,
          data: {
            prNumber: active.prNumber,
            prUrl: active.prUrl,
            branch: active.branch,
          },
        };
      }

      const title =
        (typeof args.title === 'string' && args.title.trim()) ||
        active.lastCommitMessage?.trim() ||
        `Changes on ${active.branch}`;
      const body = buildPrBody({
        changedFiles: active.changedFiles ?? [],
        plan: callbacks?.getPlanSummary?.() ?? null,
      });

      const pr = await createPullRequest(ctx.owner, ctx.repo, {
        title,
        body,
        head: active.branch,
        base: ctx.branch,
      });

      const updated = {
        ...active,
        prNumber: pr.number,
        prUrl: pr.htmlUrl,
        prTitle: pr.title,
      };
      setThreadActiveBranch(context.threadId, updated);

      callbacks?.onCommitCompleted?.('', pr.htmlUrl, active.changedFiles?.length ?? 0, {
        branch: active.branch,
        prNumber: pr.number,
        prUrl: pr.htmlUrl,
        title: pr.title,
      });

      return {
        ok: true,
        content: `Opened PR #${pr.number} on branch ${active.branch}\nprUrl: ${pr.htmlUrl}`,
        data: {
          prNumber: pr.number,
          prUrl: pr.htmlUrl,
          branch: active.branch,
          title: pr.title,
        },
      };
    },
  });

  registry.registerTool({
    definition: {
      name: 'wait_for_ci',
      description:
        'Poll GitHub check runs, commit statuses (Vercel/Netlify), and deployments for a commit SHA until complete or timeout (up to 4 minutes).',
      parameters: {
        type: 'object',
        required: ['sha'],
        properties: {
          sha: { type: 'string', description: 'Full commit SHA returned by commit_repo_changes.' },
        },
      },
    },
    riskLevel: 'read',
    async execute(args, context) {
      const ctx = requireContext();
      const sha = String(args.sha ?? '').trim();
      if (!sha) {
        return { ok: false, content: 'Commit sha is required.' };
      }
      const noCi = Boolean(callbacks?.noCiDetected?.());
      const res = await waitForCommitChecks(ctx.owner, ctx.repo, sha, {
        signal: context.signal,
        timeoutMs: 240_000,
        noChecksGraceMs: noCi ? 15_000 : 60_000,
        onStatus: callbacks?.onCiStatus,
        onPreviewUrl: callbacks?.onPreviewUrl,
      });
      if (res.state === 'none') {
        callbacks?.onNoCiChange?.(true);
      } else if (res.state === 'success' || res.state === 'failure') {
        callbacks?.onNoCiChange?.(false);
      }
      if (res.state === 'failure') {
        return {
          ok: false,
          content: `${res.summary}\n\n${res.errorSnippet ?? ''}`.trim(),
          data: res,
        };
      }
      return {
        ok: res.state === 'success' || res.state === 'none',
        content: res.summary,
        data: res,
      };
    },
  });

  registry.registerTool({
    definition: {
      name: 'check_ci_status',
      description:
        'Inspect the latest GitHub Actions workflow run for the active branch (optionally filtered by commit sha) and return a bounded error snippet if it failed.',
      parameters: {
        type: 'object',
        properties: {
          sha: {
            type: 'string',
            description: 'Optional commit head SHA to filter workflow runs.',
          },
        },
      },
    },
    riskLevel: 'read',
    async execute(args, context) {
      const ctx = requireContext();
      const readBranch = resolveReadBranch(ctx, context.threadId);
      const sha = typeof args.sha === 'string' ? args.sha.trim() : undefined;
      const run = await getLatestWorkflowRun(ctx.owner, ctx.repo, readBranch, sha);
      if (!run) {
        return {
          ok: true,
          content: `No GitHub Actions runs found for ${ctx.owner}/${ctx.repo}@${readBranch}${
            sha ? ` (${sha.slice(0, 7)})` : ''
          }.`,
        };
      }
      if (run.status === 'completed' && run.conclusion !== 'success') {
        const snippet = await getFailedRunErrorSnippet(ctx.owner, ctx.repo, run.id);
        return {
          ok: true,
          content: `CI ${run.conclusion ?? 'failed'} (${run.name}): ${run.htmlUrl}\n\n${snippet}`,
          data: run,
        };
      }
      return {
        ok: true,
        content: `CI ${run.status}${run.conclusion ? ` (${run.conclusion})` : ''}: ${run.name} — ${run.htmlUrl}`,
        data: run,
      };
    },
  });
}
