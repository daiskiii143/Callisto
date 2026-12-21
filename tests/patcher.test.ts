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

test('applySearchReplacePatch falls back to whitespace-tolerant match when unique', () => {
  const original = 'function greet() {   \n  return   "hello";\t \n}\n';
  const result = applySearchReplacePatch(original, [
    { search: 'function greet() {\n return "hello";\n}', replace: 'function greet() {\n  return "hi";\n}' },
  ]);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.content, 'function greet() {\n  return "hi";\n}\n');
  }
});

test('applySearchReplacePatch rejects ambiguous whitespace-tolerant matches', () => {
  const original = 'const  x =   1;\nconst x   = 1;\t\n';
  const result = applySearchReplacePatch(original, [
    { search: 'const x = 1;', replace: 'const x = 2;' },
  ]);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error, /whitespace-tolerant match is ambiguous/i);
    assert.equal(result.matchCount, 2);
  }
});

test('applySearchReplacePatch reports 3 nearest lines when patch cannot be found', () => {
  const original = [
    'import React from "react";',
    'export function calculateTotal(items) {',
    '  const subtotal = items.reduce((a, b) => a + b, 0);',
    '  const discount = calculateDiscount(subtotal);',
    '  return subtotal - discount;',
    '}',
  ].join('\n');
  const result = applySearchReplacePatch(original, [
    { search: 'const totalDiscount = calcDiscount(sub);', replace: 'const totalDiscount = 0;' },
  ]);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error, /Nearest lines:/);
    const lineRefs = result.error.match(/  L\d+:/g) ?? [];
    assert.equal(lineRefs.length, 3);
    assert.match(result.error, /calculateDiscount/);
  }
});

test('applySearchReplacePatch preserves CRLF on whitespace-tolerant match', () => {
  const original = 'alpha  =   1;\r\nbeta = 2;\r\n';
  const result = applySearchReplacePatch(original, [
    { search: 'alpha = 1;', replace: 'alpha = 10;' },
  ]);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.content, 'alpha = 10;\r\nbeta = 2;\r\n');
  }
});
