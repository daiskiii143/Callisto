import assert from 'node:assert/strict';
import test from 'node:test';

import type { MessageRecord } from '../src/storage/types';
import { toChatHistory } from '../src/agent/history';

function makeMsg(overrides: Partial<MessageRecord> & Pick<MessageRecord, 'id' | 'role' | 'content'>): MessageRecord {
  return {
    threadId: 'thread_1',
    toolCallsJson: null,
    toolCallId: null,
    toolName: null,
    model: null,
    provider: null,
    inputTokens: null,
    outputTokens: null,
    latencyMs: null,
    estCostUsd: null,
    createdAt: Date.now(),
    ...overrides,
  };
}

test('toChatHistory drops unanswered toolCalls while keeping assistant text', () => {
  const history = toChatHistory([
    makeMsg({ id: 'm1', role: 'user', content: 'Edit file' }),
    makeMsg({
      id: 'm2',
      role: 'assistant',
      content: 'Let me check first.',
      toolCallsJson: JSON.stringify([
        { id: 'c1', name: 'read_repo_file', arguments: '{"path":"index.html"}' },
      ]),
    }),
    makeMsg({ id: 'm3', role: 'user', content: 'Next prompt' }),
  ]);

  assert.deepEqual(history, [
    { role: 'user', content: 'Edit file' },
    { role: 'assistant', content: 'Let me check first.' },
    { role: 'user', content: 'Next prompt' },
  ]);
});

test('toChatHistory keeps matched parallel tool calls and drops partial ones', () => {
  const valid = toChatHistory([
    makeMsg({ id: 'm1', role: 'user', content: 'Read both' }),
    makeMsg({
      id: 'm2',
      role: 'assistant',
      content: '',
      toolCallsJson: JSON.stringify([
        { id: 'c1', name: 'read_repo_file', arguments: '{"path":"a.ts"}' },
        { id: 'c2', name: 'read_repo_file', arguments: '{"path":"b.ts"}' },
      ]),
    }),
    makeMsg({ id: 'm3', role: 'tool', content: 'content a', toolCallId: 'c1', toolName: 'read_repo_file' }),
    makeMsg({ id: 'm4', role: 'tool', content: 'content b', toolCallId: 'c2', toolName: 'read_repo_file' }),
  ]);

  assert.equal(valid.length, 4);
  assert.equal(valid[1]?.toolCalls?.length, 2);

  const partial = toChatHistory([
    makeMsg({ id: 'm1', role: 'user', content: 'Read both' }),
    makeMsg({
      id: 'm2',
      role: 'assistant',
      content: 'Checking...',
      toolCallsJson: JSON.stringify([
        { id: 'c1', name: 'read_repo_file', arguments: '{"path":"a.ts"}' },
        { id: 'c2', name: 'read_repo_file', arguments: '{"path":"b.ts"}' },
      ]),
    }),
    makeMsg({ id: 'm3', role: 'tool', content: 'content a', toolCallId: 'c1', toolName: 'read_repo_file' }),
    makeMsg({ id: 'm4', role: 'user', content: 'Retry' }),
  ]);

  assert.deepEqual(partial, [
    { role: 'user', content: 'Read both' },
    { role: 'assistant', content: 'Checking...' },
    { role: 'user', content: 'Retry' },
  ]);
});

test('toChatHistory drops orphaned tool messages and empty assistant rows', () => {
  const history = toChatHistory([
    makeMsg({ id: 'm1', role: 'tool', content: 'stray', toolCallId: 'ghost', toolName: 'x' }),
    makeMsg({ id: 'm2', role: 'assistant', content: '   ' }),
    makeMsg({ id: 'm3', role: 'user', content: 'hi' }),
  ]);

  assert.deepEqual(history, [{ role: 'user', content: 'hi' }]);
});
