import assert from 'node:assert/strict';
import test from 'node:test';

import { applySearchReplacePatch, buildUnifiedDiff } from '../src/cloud/patcher';

test('applySearchReplacePatch rejects ambiguous matches', () => {
  const original = 'const a = 1;\nconst a = 1;\n';
  const result = applySearchReplacePatch(original, [
    { search: 'const a = 1;', replace: 'const a = 2;' },
  ]);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error, /ambiguous/i);
    assert.equal(result.matchCount, 2);
  }
});

test('applySearchReplacePatch normalizes CRLF and preserves CRLF on output', () => {
  const original = 'line1\r\nhello world\r\nline3\r\n';
  const result = applySearchReplacePatch(original, [
    { search: 'hello world\nline3', replace: 'hi there\nline3' },
  ]);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.content, 'line1\r\nhi there\r\nline3\r\n');
  }
});

test('applySearchReplacePatch keeps literal "$&" intact', () => {
  const original = 'const label = "old";\n';
  const result = applySearchReplacePatch(original, [
    { search: '"old"', replace: '"$& literal"' },
  ]);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.content, 'const label = "$& literal";\n');
  }
});

test('buildUnifiedDiff emits accurate hunk headers', () => {
  const before = ['a', 'b', 'c', 'd', 'e'].join('\n');
  const after = ['a', 'b', 'C', 'd', 'e'].join('\n');
  const diff = buildUnifiedDiff('file.txt', before, after, 1);

  assert.equal(diff.additions, 1);
  assert.equal(diff.deletions, 1);
  const hunk = diff.lines.find((line) => line.type === 'hunk');
  assert.ok(hunk);
  assert.equal(hunk.text, '@@ -2,3 +2,3 @@');
});

test('applySearchReplacePatch rejects files with mixed LF and CRLF endings', () => {
  const mixed = 'line1\r\nline2\nline3\r\n';
  const result = applySearchReplacePatch(mixed, [
    { search: 'line2', replace: 'LINE2' },
  ]);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error, 'File has mixed line endings; edit manually.');
  }
});
