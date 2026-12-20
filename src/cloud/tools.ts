import type { ToolExecutor } from '@/agent';

import {
  MAX_SELF_HEAL_RETRIES,
  getFailedRunErrorSnippet,
  getLatestWorkflowRun,
  waitForCommitChecks,
} from './ciPoller';
import {
  commitFilesAtomic,
  formatCompactRepoMap,
  getRepoTree,
  readFile,
} from './github';
import {
  ensureCreatesDoNotExist,
  findDuplicateCommitPath,
  stagePatchedFile,
} from './stagedPatches';
import type {
  AtomicFileChange,
  CommitChecksState,
  RepoContext,
  SearchReplacePatch,
  StagedPatch,
} from './types';

export interface CloudToolsCallbacks {
  onPatchProposed?: (patch: StagedPatch) => void;
  onCommitCompleted?: (commitSha: string, commitUrl: string, filesChanged: number) => void;
  onCiStatus?: (status: {
    state: CommitChecksState;
    summary: string;
    elapsedMs: number;
    previewUrl?: string;
  }) => void;
  onPreviewUrl?: (url: string) => void;
  noCiDetected?: () => boolean;
  onNoCiChange?: (noCi: boolean) => void;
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
    async execute(args) {
      const ctx = requireContext();
      const maxEntries =
        typeof args.maxEntries === 'number'
          ? Math.max(10, Math.min(args.maxEntries, 300))
          : 120;
      const tree = await getRepoTree(ctx.owner, ctx.repo, ctx.branch);
      const map = formatCompactRepoMap(tree.entries, maxEntries);
      return {
        ok: true,
        content: map || '(repository tree is empty)',
        data: { count: tree.entries.length, truncated: tree.truncated },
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
    async execute(args) {
      const ctx = requireContext();
      const path = String(args.path ?? '').trim();
      const file = await readFile(ctx.owner, ctx.repo, path, ctx.branch);
      return {
        ok: true,
        content: file.content,
        data: { path: file.path, sha: file.sha, size: file.size },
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
      const file = await readFile(ctx.owner, ctx.repo, path, ctx.branch);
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

      const createExistsError = await ensureCreatesDoNotExist(
        creates.map((c) => c.path),
        (path) => readFile(ctx.owner, ctx.repo, path, ctx.branch),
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
          ctx.branch,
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

      const result = await commitFilesAtomic(
        ctx.owner,
        ctx.repo,
        ctx.branch,
        message,
        changes,
      );
      commitsInTurn += 1;

      for (const patchId of patchIds) {
        patchMap.delete(patchId);
      }

      callbacks?.onCommitCompleted?.(
        result.commitSha,
        result.url,
        result.filesChanged,
      );
      return {
        ok: true,
        content: `Committed ${result.filesChanged} file(s) to ${result.branch}\nsha: ${result.commitSha}\nurl: ${result.url}`,
        data: result,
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
    async execute(args) {
      const ctx = requireContext();
      const sha = typeof args.sha === 'string' ? args.sha.trim() : undefined;
      const run = await getLatestWorkflowRun(ctx.owner, ctx.repo, ctx.branch, sha);
      if (!run) {
        return {
          ok: true,
          content: `No GitHub Actions runs found for ${ctx.owner}/${ctx.repo}@${ctx.branch}${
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
