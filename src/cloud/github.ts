import { getSecret } from '@/storage';

import { decodeBase64Utf8, encodeBase64Utf8 } from './base64';
import type {
  AtomicCommitResult,
  AtomicFileChange,
  GitHubFileContent,
  GitHubRepoSummary,
  GitHubRepoTreeResult,
  GitHubTreeEntry,
  GitHubUserInfo,
  RepoContext,
} from './types';

const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';

const IGNORED_PATH_PREFIXES = [
  'node_modules/',
  '.next/',
  '.git/',
  '.expo/',
  'dist/',
  'build/',
  'coverage/',
  '.turbo/',
  '.vercel/',
];

const IGNORED_FILE_NAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'Cargo.lock',
  'poetry.lock',
  '.DS_Store',
]);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
  '.mp4',
  '.mov',
  '.mp3',
  '.wav',
  '.zip',
  '.tar',
  '.gz',
  '.pdf',
  '.sqlite',
  '.db',
  '.bin',
  '.exe',
  '.dylib',
  '.so',
]);

export class GitHubApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
  }
}

export function parseRepoFullName(fullName: string): { owner: string; repo: string } | null {
  const parts = fullName.trim().split('/').filter(Boolean);
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }
  return { owner: parts[0], repo: parts[1] };
}

function assertSafeRelativePath(path: string): string {
  const normalized = path.replace(/\\/g, '/').trim().replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) {
    throw new Error(`Invalid repository file path: "${path}"`);
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..')) {
    throw new Error(`Invalid repository file path: "${path}"`);
  }
  return normalized;
}

function encodeBranchPath(branch: string): string {
  return branch
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/');
}

function encodePathSegments(path: string): string {
  return assertSafeRelativePath(path)
    .split('/')
    .map(encodeURIComponent)
    .join('/');
}

async function getRequiredPat(): Promise<string> {
  const token = await getSecret('github_pat');
  if (!token) {
    throw new GitHubApiError(
      'No GitHub PAT saved. Add one in Control Hub to access repositories.',
      401,
    );
  }
  return token;
}

export async function githubRequest(
  endpoint: string,
  init: RequestInit = {},
  options: { accept?: string } = {},
): Promise<Response> {
  const token = await getRequiredPat();
  const url = endpoint.startsWith('http')
    ? endpoint
    : `${GITHUB_API_BASE}${endpoint}`;

  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: options.accept ?? 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    let detail = '';
    try {
      const text = await response.text();
      if (text) {
        const parsed = JSON.parse(text) as { message?: string };
        detail = parsed.message ? `: ${parsed.message}` : '';
      }
    } catch {
      // Ignore parse errors on error body.
    }

    if (response.status === 401) {
      throw new GitHubApiError(
        `GitHub PAT rejected (401)${detail}. Update it in Control Hub.`,
        401,
      );
    }
    if (response.status === 403) {
      throw new GitHubApiError(
        `GitHub access denied or rate limited (403)${detail}.`,
        403,
      );
    }
    if (response.status === 404) {
      throw new GitHubApiError(`GitHub resource not found (404)${detail}.`, 404);
    }
    throw new GitHubApiError(
      `GitHub request failed (${response.status})${detail}.`,
      response.status,
    );
  }

  return response;
}

function shouldIgnoreTreePath(path: string): boolean {
  for (const prefix of IGNORED_PATH_PREFIXES) {
    if (path === prefix.slice(0, -1) || path.startsWith(prefix)) {
      return true;
    }
  }
  const slashIdx = path.lastIndexOf('/');
  const fileName = slashIdx === -1 ? path : path.slice(slashIdx + 1);
  if (IGNORED_FILE_NAMES.has(fileName)) {
    return true;
  }
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx > 0) {
    const ext = fileName.slice(dotIdx).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) {
      return true;
    }
  }
  return false;
}

/**
 * Verifies the saved GitHub PAT and returns basic authenticated account info.
 */
export async function verifyGitHubToken(): Promise<GitHubUserInfo> {
  const response = await githubRequest('/user');
  const data = (await response.json()) as {
    login?: string;
    name?: string | null;
  };
  const scopesHeader = response.headers.get('x-oauth-scopes') ?? '';
  const rateHeader = response.headers.get('x-ratelimit-remaining');

  return {
    login: data.login ?? 'unknown',
    name: data.name ?? null,
    scopes: scopesHeader
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    rateLimitRemaining: rateHeader ? Number.parseInt(rateHeader, 10) : null,
  };
}

/**
 * Lists repositories accessible to the authenticated GitHub PAT.
 */
export async function listUserRepos(limit = 30): Promise<GitHubRepoSummary[]> {
  const perPage = Math.max(1, Math.min(limit, 100));
  const response = await githubRequest(
    `/user/repos?sort=updated&per_page=${perPage}&affiliation=owner,collaborator,organization_member`,
  );
  const items = (await response.json()) as {
    id: number;
    full_name: string;
    owner?: { login?: string };
    name: string;
    default_branch?: string;
    private?: boolean;
    html_url?: string;
    updated_at?: string;
    description?: string | null;
  }[];

  return items.map((repo) => ({
    id: repo.id,
    fullName: repo.full_name,
    owner: repo.owner?.login ?? repo.full_name.split('/')[0] ?? '',
    name: repo.name,
    defaultBranch: repo.default_branch ?? 'main',
    isPrivate: Boolean(repo.private),
    htmlUrl: repo.html_url ?? `https://github.com/${repo.full_name}`,
    updatedAt: repo.updated_at ?? '',
    description: repo.description ?? null,
  }));
}

/**
 * Fetches and filters a repository tree, stripping noise such as node_modules,
 * build outputs, lockfiles, and binary assets.
 */
export async function getRepoTree(
  owner: string,
  repo: string,
  branch: string,
): Promise<GitHubRepoTreeResult> {
  const response = await githubRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeBranchPath(branch)}?recursive=1`,
  );
  const data = (await response.json()) as {
    sha: string;
    truncated?: boolean;
    tree?: { path: string; type: string; size?: number; sha: string }[];
  };

  const entries: GitHubTreeEntry[] = [];
  for (const item of data.tree ?? []) {
    if (item.type !== 'blob' && item.type !== 'tree') {
      continue;
    }
    if (shouldIgnoreTreePath(item.path)) {
      continue;
    }
    entries.push({
      path: item.path,
      type: item.type,
      size: item.size,
      sha: item.sha,
    });
  }

  entries.sort((a, b) => a.path.localeCompare(b.path));

  return {
    sha: data.sha,
    truncated: Boolean(data.truncated),
    entries,
  };
}

/**
 * Formats filtered tree entries into a compact path list suitable for injection
 * into `buildSystemPrompt({ repoMapSummary })`.
 */
export function formatCompactRepoMap(
  entries: readonly GitHubTreeEntry[],
  maxEntries = 120,
): string {
  const files = entries.filter((entry) => entry.type === 'blob');
  const sliced = files.slice(0, maxEntries).map((entry) => entry.path);
  const overflow = files.length - sliced.length;
  if (overflow > 0) {
    sliced.push(`... (+${overflow} more files)`);
  }
  return sliced.join('\n');
}

/**
 * Reads a UTF-8 file from GitHub Contents API using safe Hermes base64 decoding.
 */
export async function readFile(
  owner: string,
  repo: string,
  path: string,
  ref: string,
): Promise<GitHubFileContent> {
  const encodedPath = encodePathSegments(path);
  const response = await githubRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
  );
  const data = (await response.json()) as {
    type?: string;
    path: string;
    sha: string;
    size?: number;
    content?: string;
    encoding?: string;
  };

  if (data.type && data.type !== 'file') {
    throw new GitHubApiError(`Path "${path}" is not a file.`, 400);
  }

  const decoded =
    data.encoding === 'base64' && typeof data.content === 'string'
      ? decodeBase64Utf8(data.content)
      : (data.content ?? '');

  return {
    path: data.path,
    sha: data.sha,
    size: data.size ?? decoded.length,
    content: decoded,
  };
}

/**
 * Commits multiple file creates, updates, and deletes in ONE atomic commit via
 * the GitHub Git Data API (ref -> commit -> blobs -> tree -> commit -> patch ref).
 */
export async function commitFilesAtomic(
  owner: string,
  repo: string,
  branch: string,
  message: string,
  changes: readonly AtomicFileChange[],
): Promise<AtomicCommitResult> {
  const commitMessage = message.trim();
  if (!commitMessage) {
    throw new Error('Commit message cannot be empty.');
  }
  if (changes.length === 0) {
    throw new Error('At least one file change is required for a commit.');
  }

  const baseEndpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const refPath = `${baseEndpoint}/git/ref/heads/${encodeBranchPath(branch)}`;

  // 1. Resolve current branch HEAD commit SHA.
  const refRes = await githubRequest(refPath);
  const refData = (await refRes.json()) as { object?: { sha?: string } };
  const baseCommitSha = refData.object?.sha;
  if (!baseCommitSha) {
    throw new GitHubApiError(`Could not resolve HEAD commit for branch "${branch}".`, 404);
  }

  // 2. Resolve base tree SHA from HEAD commit.
  const commitRes = await githubRequest(`${baseEndpoint}/git/commits/${baseCommitSha}`);
  const commitData = (await commitRes.json()) as { tree?: { sha?: string } };
  const baseTreeSha = commitData.tree?.sha;
  if (!baseTreeSha) {
    throw new GitHubApiError('Could not resolve base tree SHA for HEAD commit.', 500);
  }

  // 3. Create blobs for creates/updates; deletes map to sha: null.
  const treeEntries: {
    path: string;
    mode: '100644';
    type: 'blob';
    sha: string | null;
  }[] = [];

  for (const change of changes) {
    const safePath = assertSafeRelativePath(change.path);
    if (change.action === 'delete') {
      treeEntries.push({
        path: safePath,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
      continue;
    }

    const fileContent = change.content ?? '';
    const blobRes = await githubRequest(`${baseEndpoint}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({
        content: encodeBase64Utf8(fileContent),
        encoding: 'base64',
      }),
    });
    const blobData = (await blobRes.json()) as { sha?: string };
    if (!blobData.sha) {
      throw new GitHubApiError(`Failed to create blob for "${safePath}".`, 500);
    }
    treeEntries.push({
      path: safePath,
      mode: '100644',
      type: 'blob',
      sha: blobData.sha,
    });
  }

  // 4. Create new tree referencing base_tree.
  const newTreeRes = await githubRequest(`${baseEndpoint}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeEntries,
    }),
  });
  const newTreeData = (await newTreeRes.json()) as { sha?: string };
  if (!newTreeData.sha) {
    throw new GitHubApiError('Failed to create Git tree.', 500);
  }

  // 5. Create new commit pointing to the new tree.
  const newCommitRes = await githubRequest(`${baseEndpoint}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: commitMessage,
      tree: newTreeData.sha,
      parents: [baseCommitSha],
    }),
  });
  const newCommitData = (await newCommitRes.json()) as {
    sha?: string;
    html_url?: string;
  };
  if (!newCommitData.sha) {
    throw new GitHubApiError('Failed to create Git commit.', 500);
  }

  // 6. Fast-forward branch ref atomically to the new commit.
  await githubRequest(
    `${baseEndpoint}/git/refs/heads/${encodeBranchPath(branch)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        sha: newCommitData.sha,
        force: false,
      }),
    },
  );

  return {
    commitSha: newCommitData.sha,
    treeSha: newTreeData.sha,
    branch,
    url:
      newCommitData.html_url ??
      `https://github.com/${owner}/${repo}/commit/${newCommitData.sha}`,
    filesChanged: changes.length,
  };
}

export function formatRepoContext(ctx: RepoContext): string {
  return `${ctx.owner}/${ctx.repo}@${ctx.branch}`;
}
