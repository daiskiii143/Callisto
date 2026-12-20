import assert from 'node:assert/strict';
import test from 'node:test';

import { createSseLineParser, type SseMessage } from '../src/providers/sseParser';

test('createSseLineParser handles split chunks across lines and fields', () => {
  const messages: SseMessage[] = [];
  const parser = createSseLineParser((msg) => messages.push(msg));

  parser.push('event: delta\nda');
  parser.push('ta: {"text":"hel');
  parser.push('lo"}\n\n');
  parser.finish();

  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.event, 'delta');
  assert.equal(messages[0]?.data, '{"text":"hello"}');
});

test('createSseLineParser handles CRLF line endings and multi-line data', () => {
  const messages: SseMessage[] = [];
  const parser = createSseLineParser((msg) => messages.push(msg));

  parser.push('id: 1\r\ndata: line1\r\ndata: line2\r\n\r\n');
  parser.finish();

  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.id, '1');
  assert.equal(messages[0]?.data, 'line1\nline2');
});

test('createSseLineParser flushes a truncated final frame on finish()', () => {
  const messages: SseMessage[] = [];
  const parser = createSseLineParser((msg) => messages.push(msg));

  parser.push('data: partial-final-frame');
  assert.equal(messages.length, 0);
  parser.finish();

  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.data, 'partial-final-frame');
});
