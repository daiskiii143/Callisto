import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ensureCreatesDoNotExist,
  findDuplicateCommitPath,
  stagePatchedFile,
} from '../src/cloud/stagedPatches';
import type { StagedPatch } from '../src/cloud/types';

test('stagePatchedFile stacks two patches on the same path and preserves baseSha', () => {
  const patchMap = new Map<string, StagedPatch>();
  const remoteContent = 'title = "A"\nsubtitle = "B"\n';

  const first = stagePatchedFile({
    patchMap,
    path: 'src/config.ts',
    remoteContent,
    remoteSha: 'sha_original',
    patches: [{ search: 'title = "A"', replace: 'title = "A2"' }],
    patchId: 'patch_1',
  });
  assert.equal(first.ok, true);
  assert.equal(patchMap.size, 1);

  const second = stagePatchedFile({
    patchMap,
    path: 'src/config.ts',
    remoteContent,
    remoteSha: 'sha_original',
    patches: [{ search: 'subtitle = "B"', replace: 'subtitle = "B2"' }],
    patchId: 'patch_2',
  });
  assert.equal(second.ok, true);
  assert.equal(patchMap.size, 1);
  assert.equal(patchMap.has('patch_1'), false);
  assert.equal(patchMap.has('patch_2'), true);

  if (second.ok) {
    assert.equal(second.replacedPatchId, 'patch_1');
    assert.equal(second.staged.baseSha, 'sha_original');
    assert.equal(second.staged.afterContent, 'title = "A2"\nsubtitle = "B2"\n');
  }
});

test('ensureCreatesDoNotExist rejects existing files and allows 404s', async () => {
  const existsErr = await ensureCreatesDoNotExist(
    ['src/existing.ts'],
    async () => ({ sha: 'abc123' }),
  );
  assert.equal(existsErr, 'src/existing.ts already exists; use propose_file_patch');

  const okErr = await ensureCreatesDoNotExist(
    ['src/brand-new.ts'],
    async () => {
      const err = new Error('Not Found') as Error & { status: number };
      err.status = 404;
      throw err;
    },
  );
  assert.equal(okErr, null);
});

test('findDuplicateCommitPath detects conflicts across patchIds, creates, and deletes', () => {
  const dup = findDuplicateCommitPath(
    ['src/a.ts'],
    ['src/b.ts'],
    ['src/a.ts'],
  );
  assert.match(dup ?? '', /Duplicate path "src\/a\.ts"/);

  const clean = findDuplicateCommitPath(
    ['src/a.ts'],
    ['src/b.ts'],
    ['src/c.ts'],
  );
  assert.equal(clean, null);
});
