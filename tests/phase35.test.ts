import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clearActiveBranchByName,
  commitWithPrFlow,
  getThreadActiveBranch,
  setThreadActiveBranch,
} from '../src/cloud/prFlow';
import {
  grepOverCachedFiles,
  isBinaryLikePath,
  prefetchMissingBlobs,
} from '../src/cloud/searchCore';

test('prefetchMissingBlobs fetches missing text blobs with concurrency cap and skips binary/oversized', async () => {
  const targets = [
    { path: 'src/a.ts', sha: 'sha_a', size: 100 },
    { path: 'src/b.ts', sha: 'sha_b', size: 100 },
    { path: 'src/c.ts', sha: 'sha_c', size: 100 },
    { path: 'src/d.ts', sha: 'sha_d', size: 100 },
    { path: 'src/e.ts', sha: 'sha_e', size: 100 },
    { path: 'src/f.ts', sha: 'sha_f', size: 100 },
    { path: 'src/g.ts', sha: 'sha_g', size: 100 },
    { path: 'assets/logo.png', sha: 'sha_png', size: 500 },
    { path: 'src/huge.ts', sha: 'sha_huge', size: 250 * 1024 },
    { path: 'src/already.ts', sha: 'sha_cached', size: 100 },
  ];

  let inFlight = 0;
  let maxInFlight = 0;
  const saved = new Map<string, string>();
  const requestedShas: string[] = [];

  const prefetch = await prefetchMissingBlobs({
    targets,
    cachedShas: new Set(['sha_cached']),
    concurrency: 6,
    maxBlobs: 150,
    async getBlobContent(sha) {
      requestedShas.push(sha);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return { sha, size: 42, content: `export const id = "${sha}";\n` };
    },
    async saveCachedBlob(sha, content) {
      saved.set(sha, content);
    },
  });

  assert.equal(isBinaryLikePath('assets/logo.png'), true);
  assert.equal(isBinaryLikePath('src/a.ts'), false);
  assert.equal(prefetch.skippedBinaryOrOversized, 2);
  assert.equal(prefetch.remainingUnfetched, 0);
  assert.equal(prefetch.aborted, false);
  assert.equal(requestedShas.length, 7);
  assert.equal(saved.size, 7);
  assert.ok(maxInFlight <= 6 && maxInFlight >= 2);

  const grepRes = grepOverCachedFiles(
    Array.from(prefetch.fetched.entries()).map(([sha, content]) => ({
      path: `${sha}.ts`,
      content,
    })),
    'sha_d',
  );
  assert.equal(grepRes.matches.length, 1);
  assert.equal(grepRes.matches[0]?.path, 'sha_d.ts');
});

test('prefetchMissingBlobs enforces maxBlobs and reports remaining count', async () => {
  const targets = Array.from({ length: 10 }, (_, i) => ({
    path: `src/f${i}.ts`,
    sha: `sha_${i}`,
    size: 50,
  }));

  const res = await prefetchMissingBlobs({
    targets,
    cachedShas: new Set(),
    concurrency: 6,
    maxBlobs: 4,
    async getBlobContent(sha) {
      return { sha, size: 10, content: 'hello' };
    },
    async saveCachedBlob() {},
  });

  assert.equal(res.fetched.size, 4);
  assert.equal(res.remainingUnfetched, 6);
});

test('prefetchMissingBlobs stops cleanly when aborted', async () => {
  const controller = new AbortController();
  const targets = Array.from({ length: 6 }, (_, i) => ({
    path: `src/f${i}.ts`,
    sha: `sha_${i}`,
    size: 50,
  }));

  let calls = 0;
  const res = await prefetchMissingBlobs({
    targets,
    cachedShas: new Set(),
    concurrency: 1,
    maxBlobs: 150,
    signal: controller.signal,
    async getBlobContent(sha) {
      calls += 1;
      controller.abort();
      return { sha, size: 10, content: 'hello' };
    },
    async saveCachedBlob() {},
  });

  assert.equal(calls, 1);
  assert.equal(res.aborted, true);
  assert.ok(res.remainingUnfetched >= 5);
});

test('commitWithPrFlow creates one PR on first commit and reuses branch on follow-up commit', async () => {
  const calls: string[] = [];
  const deps = {
    async createBranchFromRef(newBranch: string, baseBranch: string) {
      calls.push(`createBranch:${newBranch}:${baseBranch}`);
    },
    async deleteBranch(branch: string) {
      calls.push(`deleteBranch:${branch}`);
    },
    async commitFilesAtomic(branch: string, message: string) {
      calls.push(`commit:${branch}:${message}`);
      return {
        commitSha: 'abc123456789',
        treeSha: 'tree123',
        branch,
        url: `https://github.com/o/r/commit/abc123456789`,
        filesChanged: 1,
      };
    },
    async createPullRequest(input: { title: string; body: string; head: string; base: string }) {
      calls.push(`createPr:${input.head}->${input.base}`);
      return {
        number: 42,
        htmlUrl: 'https://github.com/o/r/pull/42',
        headRef: input.head,
        baseRef: input.base,
        title: input.title,
      };
    },
  };

  const first = await commitWithPrFlow(deps, {
    baseBranch: 'main',
    message: 'feat: first change',
    changedFiles: ['src/a.ts'],
    plan: 'First step',
    straightToMain: false,
    existingActiveBranch: null,
    branchIdOverride: 'a1b2',
  });

  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.mode, 'pr_created');
  assert.equal(first.activeBranch?.branch, 'callisto/first-change-a1b2');
  assert.equal(first.activeBranch?.prNumber, 42);

  const second = await commitWithPrFlow(deps, {
    baseBranch: 'main',
    message: 'fix: follow-up tweak',
    changedFiles: ['src/a.ts'],
    plan: 'Second step',
    straightToMain: false,
    existingActiveBranch: first.activeBranch,
  });

  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.mode, 'pr_reused');
  assert.equal(second.result.branch, 'callisto/first-change-a1b2');
  assert.equal(second.result.prNumber, 42);
  assert.deepEqual(calls, [
    'createBranch:callisto/first-change-a1b2:main',
    'commit:callisto/first-change-a1b2:feat: first change',
    'createPr:callisto/first-change-a1b2->main',
    'commit:callisto/first-change-a1b2:fix: follow-up tweak',
  ]);
});

test('commitWithPrFlow deletes newly created branch when commit throws', async () => {
  const deleted: string[] = [];
  const res = await commitWithPrFlow(
    {
      async createBranchFromRef() {},
      async deleteBranch(branch) {
        deleted.push(branch);
      },
      async commitFilesAtomic() {
        throw new Error('HTTP 500 commit error');
      },
      async createPullRequest() {
        throw new Error('should not be called');
      },
    },
    {
      baseBranch: 'main',
      message: 'fix: broken commit',
      changedFiles: ['src/a.ts'],
      straightToMain: false,
      existingActiveBranch: null,
      branchIdOverride: 'dead',
    },
  );

  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.equal(res.stage, 'commit');
  assert.equal(res.branchDeleted, true);
  assert.deepEqual(deleted, ['callisto/broken-commit-dead']);
  assert.equal(res.activeBranch, null);
});

test('commitWithPrFlow keeps branch when commit succeeds but PR creation fails', async () => {
  const deleted: string[] = [];
  const res = await commitWithPrFlow(
    {
      async createBranchFromRef() {},
      async deleteBranch(branch) {
        deleted.push(branch);
      },
      async commitFilesAtomic(branch) {
        return {
          commitSha: 'sha999',
          treeSha: 'tree999',
          branch,
          url: 'https://github.com/o/r/commit/sha999',
          filesChanged: 2,
        };
      },
      async createPullRequest() {
        throw new Error('PR creation forbidden');
      },
    },
    {
      baseBranch: 'main',
      message: 'feat: retry pr',
      changedFiles: ['src/a.ts'],
      straightToMain: false,
      existingActiveBranch: null,
      branchIdOverride: 'keep',
    },
  );

  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.equal(res.stage, 'pr_create');
  assert.equal(res.branchDeleted, false);
  assert.equal(res.branch, 'callisto/retry-pr-keep');
  assert.equal(res.commitSha, 'sha999');
  assert.deepEqual(deleted, []);
  assert.match(res.error, /callisto\/retry-pr-keep/);
  assert.equal(res.activeBranch?.branch, 'callisto/retry-pr-keep');
});

test('clearActiveBranchByName clears matching thread active branch', () => {
  setThreadActiveBranch('t1', { branch: 'callisto/demo-1111', prNumber: 1 });
  setThreadActiveBranch('t2', { branch: 'callisto/other-2222', prNumber: 2 });
  clearActiveBranchByName('callisto/demo-1111');
  assert.equal(getThreadActiveBranch('t1'), null);
  assert.equal(getThreadActiveBranch('t2')?.branch, 'callisto/other-2222');
  clearActiveBranchByName('callisto/other-2222');
});

test('commitWithPrFlow opens PR on reused branch when prNumber is missing', async () => {
  const calls: string[] = [];
  const res = await commitWithPrFlow(
    {
      async createBranchFromRef() {
        calls.push('createBranch');
      },
      async deleteBranch() {
        calls.push('deleteBranch');
      },
      async commitFilesAtomic(branch) {
        calls.push(`commit:${branch}`);
        return {
          commitSha: 'sha777',
          treeSha: 'tree777',
          branch,
          url: 'https://github.com/o/r/commit/sha777',
          filesChanged: 1,
        };
      },
      async createPullRequest(input) {
        calls.push(`createPr:${input.head}->${input.base}`);
        return {
          number: 77,
          htmlUrl: 'https://github.com/o/r/pull/77',
          headRef: input.head,
          baseRef: input.base,
          title: input.title,
        };
      },
    },
    {
      baseBranch: 'main',
      message: 'fix: retry missing pr',
      changedFiles: ['src/b.ts'],
      straightToMain: false,
      existingActiveBranch: { branch: 'callisto/retry-pr-keep' },
    },
  );

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.mode, 'pr_created');
  assert.equal(res.activeBranch?.prNumber, 77);
  assert.deepEqual(calls, [
    'commit:callisto/retry-pr-keep',
    'createPr:callisto/retry-pr-keep->main',
  ]);
});
