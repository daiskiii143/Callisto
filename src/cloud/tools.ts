import type { ToolExecutor } from '@/agent';

import { getFailedRunErrorSnippet, getLatestWorkflowRun } from './ciPoller';
import {
  commitFilesAtomic,
  formatCompactRepoMap,
  getRepoTree,
  readFile,
} from './github';
import { applySearchReplacePatch, buildUnifiedDiff } from './patcher';
import type {
  AtomicFileChange,
  RepoContext,
  SearchReplacePatch,
  StagedPatch,
} from './types';

export interface CloudToolsCallbacks {
  onPatchProposed?: (patch: StagedPatch) => void;
  onCommitCompleted?: (commitUrl: string, filesChanged: number) => void;
}

/**
 * Registers Callisto's GitHub cloud tools against Step 4's `ToolExecutor`
 * registry while preserving strict approval gates on write actions.
 */
export function registerCloudTools(
  registry: ToolExecutor,
  getRepoContext: () => RepoContext | null,
  callbacks?: CloudToolsCallbacks,
): void {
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
        'Apply strict exact search-and-replace patches to a file and produce a unified diff for approval before committing.',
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
    riskLevel: 'write',
    requiresApproval: true,
    async execute(args) {
      const ctx = requireContext();
      const path = String(args.path ?? '').trim();
      const patches = Array.isArray(args.patches)
        ? (args.patches as SearchReplacePatch[])
        : [];
      const file = await readFile(ctx.owner, ctx.repo, path, ctx.branch);
      const applied = applySearchReplacePatch(file.content, patches);
      if (!applied.ok) {
        return {
          ok: false,
          content: applied.error,
          data: applied,
        };
      }
      const diff = buildUnifiedDiff(path, file.content, applied.content);
      callbacks?.onPatchProposed?.({
        path,
        action: 'update',
        afterContent: applied.content,
        diff,
      });
      return {
        ok: true,
        content: diff.text,
        data: { path, additions: diff.additions, deletions: diff.deletions },
      };
    },
  });

  registry.registerTool({
    definition: {
      name: 'commit_repo_changes',
      description:
        'Atomically commit one or more file creates, updates, or deletes to the active branch in a single Git commit.',
      parameters: {
        type: 'object',
        required: ['message', 'changes'],
        properties: {
          message: { type: 'string', description: 'Conventional commit message.' },
          changes: {
            type: 'array',
            items: {
              type: 'object',
              required: ['path', 'action'],
              properties: {
                path: { type: 'string' },
                action: { type: 'string', enum: ['create', 'update', 'delete'] },
                content: { type: 'string' },
              },
            },
          },
        },
      },
    },
    riskLevel: 'write',
    requiresApproval: true,
    async execute(args) {
      const ctx = requireContext();
      const message = String(args.message ?? '').trim();
      const changes = Array.isArray(args.changes)
        ? (args.changes as AtomicFileChange[])
        : [];
      const result = await commitFilesAtomic(
        ctx.owner,
        ctx.repo,
        ctx.branch,
        message,
        changes,
      );
      callbacks?.onCommitCompleted?.(result.url, result.filesChanged);
      return {
        ok: true,
        content: `Committed ${result.filesChanged} file(s) to ${result.branch} (${result.commitSha.slice(0, 7)}): ${result.url}`,
        data: result,
      };
    },
  });

  registry.registerTool({
    definition: {
      name: 'check_ci_status',
      description:
        'Inspect the latest GitHub Actions workflow run for the active branch and return a bounded error snippet if it failed.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    riskLevel: 'read',
    async execute() {
      const ctx = requireContext();
      const run = await getLatestWorkflowRun(ctx.owner, ctx.repo, ctx.branch);
      if (!run) {
        return {
          ok: true,
          content: `No GitHub Actions runs found for ${ctx.owner}/${ctx.repo}@${ctx.branch}.`,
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
