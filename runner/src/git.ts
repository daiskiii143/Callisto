import { execFileSync } from 'node:child_process';

import { maskSecrets } from './safety';

function randomFourCharId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 4; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)] ?? '0';
  }
  return out;
}

export function buildRunnerBranchName(task: string, idOverride?: string): string {
  const slug = task
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '') || 'task';
  const id = (idOverride || randomFourCharId()).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4);
  return `callisto/${slug}-${id || '0000'}`;
}

function runGit(cwd: string, args: string[], secrets: readonly string[]): string {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    const err = error as { stderr?: string; message?: string };
    throw new Error(maskSecrets(err.stderr || err.message || 'git failed', secrets));
  }
}

export function getCurrentBranch(cwd: string, secrets: readonly string[]): string {
  return runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], secrets) || 'main';
}

export function createAndCheckoutBranch(
  cwd: string,
  branch: string,
  secrets: readonly string[],
): void {
  runGit(cwd, ['checkout', '-B', branch], secrets);
}

export function hasWorkingTreeChanges(cwd: string, secrets: readonly string[]): boolean {
  return runGit(cwd, ['status', '--porcelain'], secrets).length > 0;
}

export function stageAndCommitAll(
  cwd: string,
  message: string,
  secrets: readonly string[],
): boolean {
  if (!hasWorkingTreeChanges(cwd, secrets)) {
    return false;
  }
  runGit(cwd, ['config', 'user.name', 'callisto-agent[bot]'], secrets);
  runGit(cwd, ['config', 'user.email', 'callisto-agent[bot]@users.noreply.github.com'], secrets);
  runGit(cwd, ['add', '-A'], secrets);
  runGit(cwd, ['commit', '-m', maskSecrets(message, secrets)], secrets);
  return true;
}

export function pushBranch(cwd: string, branch: string, secrets: readonly string[]): boolean {
  try {
    runGit(cwd, ['remote', 'get-url', 'origin'], secrets);
  } catch {
    return false;
  }
  runGit(cwd, ['push', '-u', 'origin', branch], secrets);
  return true;
}

export interface OpenPrResult {
  ok: boolean;
  prNumber?: number;
  prUrl?: string;
  error?: string;
}

export async function openPullRequestOnGitHub(input: {
  repository: string;
  githubToken: string;
  title: string;
  body: string;
  head: string;
  base: string;
  secrets: readonly string[];
}): Promise<OpenPrResult> {
  if (!input.repository || !input.githubToken) {
    return {
      ok: false,
      error: 'Missing GITHUB_REPOSITORY or GITHUB_TOKEN; skipping PR creation.',
    };
  }
  const url = `https://api.github.com/repos/${input.repository}/pulls`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${input.githubToken}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      title: maskSecrets(input.title, input.secrets),
      body: maskSecrets(input.body, input.secrets),
      head: input.head,
      base: input.base,
    }),
  });

  if (!res.ok) {
    const text = maskSecrets(await res.text().catch(() => ''), input.secrets);
    if (res.status === 403 && /not permitted to create or approve pull requests/i.test(text)) {
      return {
        ok: false,
        error:
          'GitHub denied PR creation (403). Enable repository setting: Settings → Actions → General → Workflow permissions → "Allow GitHub Actions to create and approve pull requests".',
      };
    }
    return {
      ok: false,
      error: `GitHub PR creation failed (HTTP ${res.status}): ${text.slice(0, 300)}`,
    };
  }

  const data = (await res.json()) as { number?: number; html_url?: string };
  return {
    ok: true,
    prNumber: data.number,
    prUrl: data.html_url,
  };
}
