import { applySearchReplacePatch, buildUnifiedDiff } from './patcher';
import type { SearchReplacePatch, StagedPatch } from './types';

function createPatchId(): string {
  const time = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `patch_${time}_${rand}`;
}

export function normalizeRepoPath(path: string): string {
  return path.replace(/\\/g, '/').trim().replace(/^\/+/, '');
}

export function findExistingStagedPatchForPath(
  patchMap: Map<string, StagedPatch>,
  path: string,
): StagedPatch | undefined {
  const normalized = normalizeRepoPath(path);
  for (const entry of patchMap.values()) {
    if (normalizeRepoPath(entry.path) === normalized) {
      return entry;
    }
  }
  return undefined;
}

/**
 * Applies patches to a file, stacking on top of any existing staged patch for
 * the same path (preserving the original `baseSha` and replacing the old entry).
 */
export function stagePatchedFile(options: {
  patchMap: Map<string, StagedPatch>;
  path: string;
  remoteContent: string;
  remoteSha: string;
  patches: readonly SearchReplacePatch[];
  patchId?: string;
}):
  | { ok: true; staged: StagedPatch; replacedPatchId?: string }
  | { ok: false; error: string } {
  const normalizedPath = normalizeRepoPath(options.path);
  const existing = findExistingStagedPatchForPath(options.patchMap, normalizedPath);
  const sourceContent = existing?.afterContent ?? options.remoteContent;
  const baseSha = existing?.baseSha ?? options.remoteSha;

  const applied = applySearchReplacePatch(sourceContent, options.patches);
  if (!applied.ok) {
    return { ok: false, error: applied.error };
  }

  const diff = buildUnifiedDiff(normalizedPath, options.remoteContent, applied.content);
  const nextId = options.patchId ?? createPatchId();
  const staged: StagedPatch = {
    id: nextId,
    baseSha,
    path: normalizedPath,
    action: 'update',
    afterContent: applied.content,
    diff,
  };

  let replacedPatchId: string | undefined;
  if (existing?.id) {
    replacedPatchId = existing.id;
    options.patchMap.delete(existing.id);
  }
  options.patchMap.set(nextId, staged);

  return { ok: true, staged, replacedPatchId };
}

/**
 * Checks for duplicate paths across patchIds, creates, and deletes.
 * Returns an error string if any path appears more than once.
 */
export function findDuplicateCommitPath(
  patchedPaths: readonly string[],
  createPaths: readonly string[],
  deletePaths: readonly string[],
): string | null {
  const seen = new Map<string, string>();
  const register = (rawPath: string, kind: string): string | null => {
    const key = normalizeRepoPath(rawPath);
    if (!key) {
      return null;
    }
    const prevKind = seen.get(key);
    if (prevKind) {
      return `Duplicate path "${key}" across ${prevKind} and ${kind}.`;
    }
    seen.set(key, kind);
    return null;
  };

  for (const p of patchedPaths) {
    const err = register(p, 'patchIds');
    if (err) return err;
  }
  for (const p of createPaths) {
    const err = register(p, 'creates');
    if (err) return err;
  }
  for (const p of deletePaths) {
    const err = register(p, 'deletes');
    if (err) return err;
  }
  return null;
}

/**
 * Verifies every `creates` path does NOT already exist on the target branch.
 * Only proceeds when `readFileFn` rejects with a 404 error.
 */
export async function ensureCreatesDoNotExist(
  createPaths: readonly string[],
  readFileFn: (path: string) => Promise<{ sha: string }>,
): Promise<string | null> {
  for (const rawPath of createPaths) {
    const safePath = normalizeRepoPath(rawPath);
    try {
      await readFileFn(safePath);
      return `${safePath} already exists; use propose_file_patch`;
    } catch (error) {
      const status =
        error && typeof error === 'object' && 'status' in error
          ? Number((error as { status?: unknown }).status)
          : NaN;
      if (status === 404) {
        continue;
      }
      const message =
        error instanceof Error ? error.message : 'Unable to verify file existence.';
      return `Could not verify whether "${safePath}" already exists: ${message}`;
    }
  }
  return null;
}
