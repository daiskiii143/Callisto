export const MAX_SEARCH_OUTPUT_BYTES = 8 * 1024;
export const MAX_TEXT_BLOB_BYTES = 200 * 1024;
export const DEFAULT_GREP_MAX_RESULTS = 50;
export const GREP_PREFETCH_CONCURRENCY = 6;
export const GREP_PREFETCH_MAX_BLOBS = 150;

const BINARY_LIKE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.svgz',
  '.ttf', '.otf', '.woff', '.woff2', '.eot',
  '.mp3', '.mp4', '.mov', '.avi', '.mkv', '.wav', '.ogg', '.webm',
  '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.sqlite', '.sqlite3', '.db', '.bin', '.exe', '.dll', '.dylib', '.so', '.wasm',
  '.class', '.jar', '.pyc', '.o', '.a', '.apk', '.ipa',
]);

export function isBinaryLikePath(path: string): boolean {
  const clean = path.toLowerCase();
  const slashIdx = clean.lastIndexOf('/');
  const fileName = slashIdx === -1 ? clean : clean.slice(slashIdx + 1);
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx <= 0) {
    return false;
  }
  return BINARY_LIKE_EXTENSIONS.has(fileName.slice(dotIdx));
}

export interface PrefetchBlobTarget {
  path: string;
  sha: string;
  size?: number;
}

export interface PrefetchMissingBlobsOptions {
  targets: readonly PrefetchBlobTarget[];
  cachedShas: ReadonlySet<string>;
  getBlobContent: (sha: string) => Promise<{ sha: string; size: number; content: string }>;
  saveCachedBlob: (sha: string, content: string, size: number) => Promise<void>;
  concurrency?: number;
  maxBlobs?: number;
  maxBlobBytes?: number;
  signal?: AbortSignal;
}

export interface PrefetchMissingBlobsResult {
  fetched: Map<string, string>;
  skippedBinaryOrOversized: number;
  remainingUnfetched: number;
  aborted: boolean;
}

/**
 * Fetches missing text blobs with bounded concurrency (default 6) and a per-call
 * cap (default 150), skipping files > 200 KB and binary-looking paths.
 */
export async function prefetchMissingBlobs(
  options: PrefetchMissingBlobsOptions,
): Promise<PrefetchMissingBlobsResult> {
  const concurrency = Math.max(1, options.concurrency ?? GREP_PREFETCH_CONCURRENCY);
  const maxBlobs = Math.max(1, options.maxBlobs ?? GREP_PREFETCH_MAX_BLOBS);
  const maxBlobBytes = options.maxBlobBytes ?? MAX_TEXT_BLOB_BYTES;

  const fetched = new Map<string, string>();
  let skippedBinaryOrOversized = 0;

  const seenShas = new Set<string>();
  const missing: PrefetchBlobTarget[] = [];

  for (const target of options.targets) {
    if (!target.sha) continue;
    if (
      isBinaryLikePath(target.path) ||
      (target.size !== undefined && target.size > maxBlobBytes)
    ) {
      skippedBinaryOrOversized += 1;
      continue;
    }
    if (options.cachedShas.has(target.sha) || seenShas.has(target.sha)) {
      continue;
    }
    seenShas.add(target.sha);
    missing.push(target);
  }

  const batch = missing.slice(0, maxBlobs);
  let remainingUnfetched = Math.max(0, missing.length - batch.length);
  let aborted = false;
  let cursor = 0;

  const worker = async () => {
    while (cursor < batch.length) {
      if (options.signal?.aborted) {
        aborted = true;
        return;
      }
      const idx = cursor;
      cursor += 1;
      const item = batch[idx];
      if (!item) continue;

      try {
        const blob = await options.getBlobContent(item.sha);
        if (options.signal?.aborted) {
          aborted = true;
          return;
        }
        if (blob.size > maxBlobBytes || isLikelyBinaryText(blob.content)) {
          skippedBinaryOrOversized += 1;
          continue;
        }
        fetched.set(item.sha, blob.content);
        await options.saveCachedBlob(item.sha, blob.content, blob.size).catch(() => {});
      } catch {
        // Leave individual blob failures unscanned rather than aborting the whole grep.
      }
    }
  };

  const workerCount = Math.min(concurrency, batch.length);
  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  if (aborted) {
    const unstarted = Math.max(0, batch.length - cursor);
    remainingUnfetched += unstarted;
  }

  return {
    fetched,
    skippedBinaryOrOversized,
    remainingUnfetched,
    aborted,
  };
}

/**
 * Converts a repository glob pattern (`**`, `*`, `?`, `{a,b}`) into a RegExp.
 */
export function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!normalized || normalized === '*' || normalized === '**') {
    return /^.*$/;
  }

  let regexStr = '^';
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i] ?? '';
    const next = normalized[i + 1] ?? '';

    if (ch === '*' && next === '*') {
      const after = normalized[i + 2] ?? '';
      if (after === '/') {
        regexStr += '(?:.*/)?';
        i += 3;
      } else {
        regexStr += '.*';
        i += 2;
      }
      continue;
    }

    if (ch === '*') {
      regexStr += '[^/]*';
      i += 1;
      continue;
    }

    if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
      continue;
    }

    if (ch === '{') {
      const closeIdx = normalized.indexOf('}', i + 1);
      if (closeIdx > i + 1) {
        const inner = normalized
          .slice(i + 1, closeIdx)
          .split(',')
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        regexStr += `(?:${inner.join('|')})`;
        i = closeIdx + 1;
        continue;
      }
    }

    regexStr += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    i += 1;
  }

  regexStr += '$';
  return new RegExp(regexStr, 'i');
}

export function matchGlob(pattern: string, path: string): boolean {
  const cleanPath = path.replace(/\\/g, '/').replace(/^\/+/, '');
  const trimmed = pattern.trim();
  if (!trimmed) return true;
  const matcher = globToRegExp(trimmed);
  if (matcher.test(cleanPath)) {
    return true;
  }
  // Convenience: if pattern has no slash (e.g. "*.ts"), also match basename.
  if (!trimmed.includes('/')) {
    const slashIdx = cleanPath.lastIndexOf('/');
    const base = slashIdx === -1 ? cleanPath : cleanPath.slice(slashIdx + 1);
    return matcher.test(base);
  }
  return false;
}

export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

export function capOutputUtf8(text: string, maxBytes = MAX_SEARCH_OUTPUT_BYTES): string {
  if (utf8ByteLength(text) <= maxBytes) {
    return text;
  }
  const suffix = '\n... (output truncated at 8 KB)';
  const targetBytes = Math.max(0, maxBytes - utf8ByteLength(suffix));
  let bytes = 0;
  let end = 0;
  while (end < text.length) {
    const code = text.charCodeAt(end);
    const charBytes =
      code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xd800 && code <= 0xdbff ? 4 : 3;
    if (bytes + charBytes > targetBytes) {
      break;
    }
    bytes += charBytes;
    end += code >= 0xd800 && code <= 0xdbff ? 2 : 1;
  }
  return `${text.slice(0, end)}${suffix}`;
}

export function isLikelyBinaryText(content: string): boolean {
  const sample = content.slice(0, 1024);
  return sample.includes('\0');
}

export interface GrepMatch {
  path: string;
  line: number;
  context: string;
}

export interface GrepCachedResult {
  matches: GrepMatch[];
  scannedFiles: number;
  unscannedFiles: number;
  truncatedByLimit: boolean;
}

function buildPatternMatcher(pattern: string): (line: string) => boolean {
  try {
    const re = new RegExp(pattern, 'i');
    return (line) => re.test(line);
  } catch {
    const lower = pattern.toLowerCase();
    return (line) => line.toLowerCase().includes(lower);
  }
}

export function grepOverCachedFiles(
  files: readonly { path: string; content: string }[],
  pattern: string,
  options: { maxResults?: number; unscannedFiles?: number } = {},
): GrepCachedResult {
  const maxResults = Math.max(
    1,
    Math.min(options.maxResults ?? DEFAULT_GREP_MAX_RESULTS, 200),
  );
  const matcher = buildPatternMatcher(pattern);
  const matches: GrepMatch[] = [];
  let truncatedByLimit = false;

  for (const file of files) {
    if (truncatedByLimit) break;
    const lines = file.content.replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const lineText = lines[i] ?? '';
      if (matcher(lineText)) {
        const clipped =
          lineText.trim().length > 180
            ? `${lineText.trim().slice(0, 180)}...`
            : lineText.trim();
        matches.push({
          path: file.path,
          line: i + 1,
          context: clipped,
        });
        if (matches.length >= maxResults) {
          truncatedByLimit = true;
          break;
        }
      }
    }
  }

  return {
    matches,
    scannedFiles: files.length,
    unscannedFiles: options.unscannedFiles ?? 0,
    truncatedByLimit,
  };
}
