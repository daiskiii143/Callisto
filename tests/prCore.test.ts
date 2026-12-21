import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCallistoBranchName, buildPrBody } from '../src/cloud/prCore';
import { capOutputUtf8, grepOverCachedFiles, matchGlob } from '../src/cloud/searchCore';

test('buildCallistoBranchName strips conventional prefix and appends 4-char id', () => {
  const branch = buildCallistoBranchName('feat(ui): Add PR Merge Button!', 'A1B2');
  assert.equal(branch, 'callisto/add-pr-merge-button-a1b2');
});

test('buildCallistoBranchName truncates long slugs and handles empty messages', () => {
  const longBranch = buildCallistoBranchName(
    'fix: extremely long commit message describing lots of subtle changes across files',
    'xy9z',
  );
  assert.match(longBranch, /^callisto\/[a-z0-9-]+-xy9z$/);
  const slugPart = longBranch.replace(/^callisto\//, '').replace(/-xy9z$/, '');
  assert.ok(slugPart.length <= 32);

  const fallbackBranch = buildCallistoBranchName('   !!!   ', '00aa');
  assert.equal(fallbackBranch, 'callisto/changes-00aa');
});

test('buildCallistoBranchName produces a 4-char random id when omitted', () => {
  const branch = buildCallistoBranchName('chore: bump version');
  assert.match(branch, /^callisto\/bump-version-[a-z0-9]{4}$/);
});

test('buildPrBody includes changed files list and string plan', () => {
  const body = buildPrBody({
    changedFiles: ['src/cloud/patcher.ts', 'tests/patcher.test.ts'],
    plan: 'Add whitespace-tolerant matching and nearest-line diagnostics.',
  });
  assert.match(body, /## Changed files/);
  assert.match(body, /- `src\/cloud\/patcher\.ts`/);
  assert.match(body, /- `tests\/patcher\.test\.ts`/);
  assert.match(body, /## Plan/);
  assert.match(body, /whitespace-tolerant matching/);
});

test('buildPrBody formats array plans and handles empty file list', () => {
  const body = buildPrBody({
    changedFiles: [],
    plan: ['Step one', 'Step two'],
  });
  assert.match(body, /\(none listed\)/);
  assert.match(body, /- Step one\n- Step two/);
});

test('matchGlob matches nested paths and basename patterns', () => {
  assert.equal(matchGlob('src/**/*.ts', 'src/cloud/patcher.ts'), true);
  assert.equal(matchGlob('src/**/*.ts', 'app/index.tsx'), false);
  assert.equal(matchGlob('*.json', 'nested/app.json'), true);
  assert.equal(matchGlob('src/**/*.{ts,tsx}', 'src/components/Button.tsx'), true);
});

test('grepOverCachedFiles respects maxResults and reports unscanned files', () => {
  const result = grepOverCachedFiles(
    [
      { path: 'a.ts', content: 'const foo = 1;\nconst foo = 2;\n' },
      { path: 'b.ts', content: 'const bar = 3;\nconst foo = 4;\n' },
    ],
    'foo',
    { maxResults: 2, unscannedFiles: 5 },
  );
  assert.equal(result.matches.length, 2);
  assert.equal(result.scannedFiles, 2);
  assert.equal(result.unscannedFiles, 5);
  assert.equal(result.truncatedByLimit, true);
  assert.equal(result.matches[0]?.path, 'a.ts');
  assert.equal(result.matches[0]?.line, 1);
});

test('capOutputUtf8 truncates output cleanly under 8 KB', () => {
  const big = 'x'.repeat(20_000);
  const capped = capOutputUtf8(big);
  assert.ok(Buffer.byteLength(capped, 'utf8') <= 8 * 1024);
  assert.match(capped, /truncated at 8 KB/);
});
