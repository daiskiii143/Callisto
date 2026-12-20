import type {
  PatchApplyResult,
  SearchReplacePatch,
  UnifiedDiffLine,
  UnifiedDiffResult,
} from './types';

function countExactOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let offset = 0;
  while (true) {
    const idx = haystack.indexOf(needle, offset);
    if (idx === -1) {
      break;
    }
    count += 1;
    offset = idx + needle.length;
  }
  return count;
}

function clipSnippet(value: string, maxLen = 96): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length > maxLen ? `${flat.slice(0, maxLen)}...` : flat;
}

function normalizeToLf(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

function restoreLineEndings(text: string, useCrlf: boolean): string {
  return useCrlf ? text.replace(/\n/g, '\r\n') : text;
}

function hasMixedLineEndings(text: string): boolean {
  const hasCrlf = text.includes('\r\n');
  if (!hasCrlf) {
    return false;
  }
  const withoutCrlf = text.replace(/\r\n/g, '');
  return withoutCrlf.includes('\n');
}

/**
 * Strictly applies exact search-and-replace patches.
 * Normalizes CRLF to LF for matching and restores CRLF in the output when the
 * original file used CRLF. Fails loudly without mutating content if the file
 * has mixed line endings or any search block is empty, missing, or ambiguous.
 */
export function applySearchReplacePatch(
  originalContent: string,
  patches: readonly SearchReplacePatch[],
): PatchApplyResult {
  if (patches.length === 0) {
    return {
      ok: false,
      error: 'No patches provided.',
      failedPatchIndex: -1,
      matchCount: 0,
    };
  }

  if (hasMixedLineEndings(originalContent)) {
    return {
      ok: false,
      error: 'File has mixed line endings; edit manually.',
      failedPatchIndex: -1,
      matchCount: 0,
    };
  }

  const useCrlf = originalContent.includes('\r\n');
  let current = normalizeToLf(originalContent);

  for (let i = 0; i < patches.length; i += 1) {
    const patch = patches[i];
    if (!patch || !patch.search) {
      return {
        ok: false,
        error: `Patch #${i + 1} has an empty search block.`,
        failedPatchIndex: i,
        matchCount: 0,
      };
    }

    const search = normalizeToLf(patch.search);
    const replace = normalizeToLf(patch.replace);

    const matchCount = countExactOccurrences(current, search);
    if (matchCount === 0) {
      return {
        ok: false,
        error: `Patch #${i + 1} search block not found: "${clipSnippet(search)}"`,
        failedPatchIndex: i,
        matchCount: 0,
      };
    }
    if (matchCount > 1) {
      return {
        ok: false,
        error: `Patch #${i + 1} search block is ambiguous (matched ${matchCount} locations): "${clipSnippet(search)}"`,
        failedPatchIndex: i,
        matchCount,
      };
    }

    const idx = current.indexOf(search);
    // Slice concatenation keeps literal tokens like "$&" intact.
    current =
      current.slice(0, idx) +
      replace +
      current.slice(idx + search.length);
  }

  return {
    ok: true,
    content: restoreLineEndings(current, useCrlf),
    appliedCount: patches.length,
  };
}

interface RawDiffOp {
  type: 'context' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

const MAX_LCS_LINES = 600;

function computeLineOps(beforeLines: string[], afterLines: string[]): RawDiffOp[] {
  // Fast guard for very large files so mobile JS threads never stall.
  if (beforeLines.length > MAX_LCS_LINES || afterLines.length > MAX_LCS_LINES) {
    let prefix = 0;
    while (
      prefix < beforeLines.length &&
      prefix < afterLines.length &&
      beforeLines[prefix] === afterLines[prefix]
    ) {
      prefix += 1;
    }

    let suffix = 0;
    while (
      suffix < beforeLines.length - prefix &&
      suffix < afterLines.length - prefix &&
      beforeLines[beforeLines.length - 1 - suffix] ===
        afterLines[afterLines.length - 1 - suffix]
    ) {
      suffix += 1;
    }

    const ops: RawDiffOp[] = [];
    for (let i = 0; i < prefix; i += 1) {
      ops.push({ type: 'context', text: beforeLines[i] ?? '', oldLine: i + 1, newLine: i + 1 });
    }
    for (let i = prefix; i < beforeLines.length - suffix; i += 1) {
      ops.push({ type: 'remove', text: beforeLines[i] ?? '', oldLine: i + 1 });
    }
    for (let i = prefix; i < afterLines.length - suffix; i += 1) {
      ops.push({ type: 'add', text: afterLines[i] ?? '', newLine: i + 1 });
    }
    for (let i = 0; i < suffix; i += 1) {
      const oldIdx = beforeLines.length - suffix + i;
      const newIdx = afterLines.length - suffix + i;
      ops.push({
        type: 'context',
        text: beforeLines[oldIdx] ?? '',
        oldLine: oldIdx + 1,
        newLine: newIdx + 1,
      });
    }
    return ops;
  }

  const m = beforeLines.length;
  const n = afterLines.length;
  const dp: Int32Array[] = Array.from(
    { length: m + 1 },
    () => new Int32Array(n + 1),
  );

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    if (!row || !nextRow) continue;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (beforeLines[i] === afterLines[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        const down = nextRow[j] ?? 0;
        const right = row[j + 1] ?? 0;
        row[j] = down >= right ? down : right;
      }
    }
  }

  const ops: RawDiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (beforeLines[i] === afterLines[j]) {
      ops.push({ type: 'context', text: beforeLines[i] ?? '', oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      ops.push({ type: 'remove', text: beforeLines[i] ?? '', oldLine: i + 1 });
      i += 1;
    } else {
      ops.push({ type: 'add', text: afterLines[j] ?? '', newLine: j + 1 });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ type: 'remove', text: beforeLines[i] ?? '', oldLine: i + 1 });
    i += 1;
  }
  while (j < n) {
    ops.push({ type: 'add', text: afterLines[j] ?? '', newLine: j + 1 });
    j += 1;
  }
  return ops;
}

/**
 * Generates compact unified diff lines and formatted patch text for mobile
 * rendering in Workspace and tool approval cards.
 */
export function buildUnifiedDiff(
  path: string,
  before: string,
  after: string,
  contextLines = 3,
): UnifiedDiffResult {
  const beforeLines = before === '' ? [] : before.replace(/\r\n/g, '\n').split('\n');
  const afterLines = after === '' ? [] : after.replace(/\r\n/g, '\n').split('\n');
  const ops = computeLineOps(beforeLines, afterLines);

  let additions = 0;
  let deletions = 0;
  const changedIndices: number[] = [];

  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    if (!op) continue;
    if (op.type === 'add') {
      additions += 1;
      changedIndices.push(i);
    } else if (op.type === 'remove') {
      deletions += 1;
      changedIndices.push(i);
    }
  }

  if (changedIndices.length === 0) {
    return {
      path,
      additions: 0,
      deletions: 0,
      lines: [],
      text: `--- a/${path}\n+++ b/${path}\n(no changes)`,
    };
  }

  const ranges: [number, number][] = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 1) {
      last[1] = Math.max(last[1], end);
    } else {
      ranges.push([start, end]);
    }
  }

  const lines: UnifiedDiffLine[] = [];
  const textLines: string[] = [`--- a/${path}`, `+++ b/${path}`];

  for (const [start, end] of ranges) {
    const slice = ops.slice(start, end + 1);
    const firstOld = slice.find((op) => op.oldLine !== undefined)?.oldLine ?? 1;
    const firstNew = slice.find((op) => op.newLine !== undefined)?.newLine ?? 1;
    const oldCount = slice.filter((op) => op.type !== 'add').length;
    const newCount = slice.filter((op) => op.type !== 'remove').length;
    const hunkHeader = `@@ -${firstOld},${oldCount} +${firstNew},${newCount} @@`;

    lines.push({ type: 'hunk', text: hunkHeader });
    textLines.push(hunkHeader);

    for (const op of slice) {
      const prefix = op.type === 'add' ? '+' : op.type === 'remove' ? '-' : ' ';
      lines.push({
        type: op.type,
        text: op.text,
        oldLine: op.oldLine,
        newLine: op.newLine,
      });
      textLines.push(`${prefix}${op.text}`);
    }
  }

  return {
    path,
    additions,
    deletions,
    lines,
    text: textLines.join('\n'),
  };
}
