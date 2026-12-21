import { getSecret } from '@/storage';

import { decodeBase64Utf8, encodeBase64Utf8 } from './base64';
import type {
  AtomicCommitResult,
  AtomicFileChange,
  GitHubFileContent,
  GitHubPullRequestResult,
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

const RESERVED_GITHUB_PATHS = new Set([
  'about',
  'blog',
  'collections',
  'contact',
  'enterprise',
  'events',
  'explore',
  'features',
  'issues',
  'login',
  'marketplace',
  'new',
  'notifications',
  'organizations',
  'pricing',
  'pulls',
  'search',
  'security',
  'settings',
  'signup',
  'sponsors',
  'topics',
  'trending',
]);

export interface ParsedRepoRef {
  owner: string;
  repo: string;
  fullName: string;
}

export function parseRepoFullName(fullName: string): { owner: string; repo: string } | null {
  const parts = fullName.trim().split('/').filter(Boolean);
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }
  return { owner: parts[0], repo: parts[1] };
}

/**
 * Parses a GitHub repository URL or bare `owner/repo` string into `{ owner, repo, fullName }`.
 * Strips trailing `.git` and `/`.
 */
export function parseGitHubRepoUrl(input: string): ParsedRepoRef | null {
  let raw = input.trim();
  if (!raw) return null;

  // Strip protocol & github.com host if present.
  raw = raw
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/^(?:www\.)?github\.com\//i, '')
    .replace(/^git@github\.com:/i, '');

  // Drop query strings / hashes.
  raw = raw.split(/[?#]/)[0] ?? '';

  // Strip leading/trailing slashes and trailing .git.
  raw = raw.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').replace(/\/+$/g, '');

  const parts = raw.split('/').filter(Boolean);
  if (parts.length < 2) {
    return null;
  }
  const owner = parts[0] ?? '';
  const repo = (parts[1] ?? '').replace(/\.git$/i, '');

  if (
    !owner ||
    !repo ||
    RESERVED_GITHUB_PATHS.has(owner.toLowerCase()) ||
    !/^[A-Za-z0-9_.-]+$/.test(owner) ||
    !/^[A-Za-z0-9_.-]+$/.test(repo)
  ) {
    return null;
  }

  return { owner, repo, fullName: `${owner}/${repo}` };
}

/**
 * Detects an explicit GitHub repository URL inside free-form chat text.
 * Only matches URLs containing `github.com/owner/repo` to avoid false positives.
 */
export function extractGitHubRepoUrlFromText(text: string): ParsedRepoRef | null {
  const match = text.match(
    /(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#\s"'`),.;]|$)/i,
  );
  if (!match) {
    return null;
  }
  const owner = match[1] ?? '';
  const repo = (match[2] ?? '').replace(/\.git$/i, '');
  if (
    !owner ||
    !repo ||
    RESERVED_GITHUB_PATHS.has(owner.toLowerCase())
  ) {
    return null;
  }
  return { owner, repo, fullName: `${owner}/${repo}` };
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
  options: { accept?: string; allowAnonymous?: boolean } = {},
): Promise<Response> {
  const token = options.allowAnonymous
    ? await getSecret('github_pat').catch(() => null)
    : await getRequiredPat();
  const url = endpoint.startsWith('http')
    ? endpoint
    : `${GITHUB_API_BASE}${endpoint}`;

  const headers: Record<string, string> = {
    Accept: options.accept ?? 'application/vnd.github+json',
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };

  const response = await fetch(url, {
    ...init,
    headers,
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
        token
          ? `GitHub PAT rejected (401)${detail}. Update it in Control Hub.`
          : `GitHub authentication required (401)${detail}. Add a token in Control Hub.`,
        401,
      );
    }
    if (response.status === 403) {
      throw new GitHubApiError(
        token
          ? `GitHub access denied or rate limited (403)${detail}.`
          : `GitHub public API rate limit reached or repo is private (403)${detail}. Add a token in Control Hub for higher limits.`,
        403,
      );
    }
    if (response.status === 404) {
      throw new GitHubApiError(
        token
          ? `GitHub resource not found (404)${detail}.`
          : `Repository or file not found (404). If private, add a GitHub token in Control Hub.`,
        404,
      );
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
 * Fetches basic repository metadata (such as `default_branch`).
 * Supports public repositories without a saved GitHub PAT.
 */
export async function getRepoMetadata(
  owner: string,
  repo: string,
): Promise<{ fullName: string; defaultBranch: string; isPrivate: boolean }> {
  const response = await githubRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    {},
    { allowAnonymous: true },
  );
  const data = (await response.json()) as {
    full_name?: string;
    default_branch?: string;
    private?: boolean;
  };
  return {
    fullName: data.full_name ?? `${owner}/${repo}`,
    defaultBranch: data.default_branch ?? 'main',
    isPrivate: Boolean(data.private),
  };
}

/**
 * Fetches and filters a repository tree, stripping noise such as node_modules,
 * build outputs, lockfiles, and binary assets.
 * Supports public repositories without a saved GitHub PAT.
 */
export async function getRepoTree(
  owner: string,
  repo: string,
  branch: string,
): Promise<GitHubRepoTreeResult> {
  const response = await githubRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeBranchPath(branch)}?recursive=1`,
    {},
    { allowAnonymous: true },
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
 * Supports public repositories without a saved GitHub PAT.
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
    {},
    { allowAnonymous: true },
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

/**
 * Fetches a raw Git blob by SHA and decodes UTF-8 text.
 * Supports public repositories without a saved GitHub PAT.
 */
export async function getBlobContent(
  owner: string,
  repo: string,
  sha: string,
): Promise<{ sha: string; size: number; content: string }> {
  const response = await githubRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(sha)}`,
    {},
    { allowAnonymous: true },
  );
  const data = (await response.json()) as {
    sha?: string;
    size?: number;
    content?: string;
    encoding?: string;
  };
  const content =
    data.encoding === 'base64' && typeof data.content === 'string'
      ? decodeBase64Utf8(data.content)
      : (data.content ?? '');
  return {
    sha: data.sha ?? sha,
    size: data.size ?? content.length,
    content,
  };
}

/**
 * Resolves the HEAD commit SHA of a branch.
 */
export async function getBranchHeadSha(
  owner: string,
  repo: string,
  branch: string,
): Promise<string> {
  const baseEndpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const refRes = await githubRequest(
    `${baseEndpoint}/git/ref/heads/${encodeBranchPath(branch)}`,
    {},
    { allowAnonymous: true },
  );
  const refData = (await refRes.json()) as { object?: { sha?: string } };
  const sha = refData.object?.sha;
  if (!sha) {
    throw new GitHubApiError(`Could not resolve HEAD commit for branch "${branch}".`, 404);
  }
  return sha;
}

/**
 * Creates a new branch ref starting from the HEAD commit of `baseBranch`.
 */
export async function createBranchFromRef(
  owner: string,
  repo: string,
  newBranch: string,
  baseBranch: string,
): Promise<{ branch: string; baseSha: string }> {
  const baseSha = await getBranchHeadSha(owner, repo, baseBranch);
  const baseEndpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  await githubRequest(`${baseEndpoint}/git/refs`, {
    method: 'POST',
    body: JSON.stringify({
      ref: `refs/heads/${newBranch}`,
      sha: baseSha,
    }),
  });
  return { branch: newBranch, baseSha };
}

/**
 * Opens a pull request from `head` into `base`.
 */
export async function createPullRequest(
  owner: string,
  repo: string,
  input: {
    title: string;
    body: string;
    head: string;
    base: string;
  },
): Promise<GitHubPullRequestResult> {
  const baseEndpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const response = await githubRequest(`${baseEndpoint}/pulls`, {
    method: 'POST',
    body: JSON.stringify({
      title: input.title,
      body: input.body,
      head: input.head,
      base: input.base,
    }),
  });
  const data = (await response.json()) as {
    number?: number;
    html_url?: string;
    title?: string;
    head?: { ref?: string };
    base?: { ref?: string };
  };
  if (typeof data.number !== 'number' || !data.html_url) {
    throw new GitHubApiError('GitHub did not return pull request metadata.', 500);
  }
  return {
    number: data.number,
    htmlUrl: data.html_url,
    headRef: data.head?.ref ?? input.head,
    baseRef: data.base?.ref ?? input.base,
    title: data.title ?? input.title,
  };
}

/**
 * Squash-merges an open pull request via the GitHub API.
 */
export async function squashMergePullRequest(
  owner: string,
  repo: string,
  prNumber: number,
  commitTitle?: string,
): Promise<{ merged: boolean; sha: string | null; message: string }> {
  const baseEndpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const body: Record<string, unknown> = { merge_method: 'squash' };
  if (commitTitle?.trim()) {
    body.commit_title = commitTitle.trim();
  }
  const response = await githubRequest(
    `${baseEndpoint}/pulls/${encodeURIComponent(String(prNumber))}/merge`,
    {
      method: 'PUT',
      body: JSON.stringify(body),
    },
  );
  const data = (await response.json()) as {
    merged?: boolean;
    sha?: string;
    message?: string;
  };
  return {
    merged: Boolean(data.merged),
    sha: data.sha ?? null,
    message: data.message ?? 'Pull request merged.',
  };
}

/**
 * Closes an open pull request without merging.
 */
export async function closePullRequest(
  owner: string,
  repo: string,
  prNumber: number,
): Promise<void> {
  const baseEndpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  await githubRequest(
    `${baseEndpoint}/pulls/${encodeURIComponent(String(prNumber))}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ state: 'closed' }),
    },
  );
}

/**
 * Fetches a pull request's current state (`open` | `closed`) and merge status.
 */
export async function getPullRequestState(
  owner: string,
  repo: string,
  prNumber: number,
): Promise<{ state: 'open' | 'closed'; merged: boolean; headRef: string; htmlUrl: string; title: string }> {
  const baseEndpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const response = await githubRequest(
    `${baseEndpoint}/pulls/${encodeURIComponent(String(prNumber))}`,
    {},
    { allowAnonymous: true },
  );
  const data = (await response.json()) as {
    state?: string;
    merged?: boolean;
    head?: { ref?: string };
    html_url?: string;
    title?: string;
  };
  return {
    state: data.state === 'open' ? 'open' : 'closed',
    merged: Boolean(data.merged),
    headRef: data.head?.ref ?? '',
    htmlUrl: data.html_url ?? '',
    title: data.title ?? '',
  };
}

/**
 * Deletes a branch ref from the repository.
 */
export async function deleteBranch(
  owner: string,
  repo: string,
  branch: string,
): Promise<void> {
  const baseEndpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  await githubRequest(
    `${baseEndpoint}/git/refs/heads/${encodeBranchPath(branch)}`,
    { method: 'DELETE' },
  );
}

export function formatRepoContext(ctx: RepoContext): string {
  return `${ctx.owner}/${ctx.repo}@${ctx.branch}`;
}
