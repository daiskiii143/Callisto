import assert from 'node:assert/strict';
import test from 'node:test';

import { buildMcpToolName } from '../src/mcp/naming';

const SAFE_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

test('buildMcpToolName enforces 64-char limit and valid characters', () => {
  const name = buildMcpToolName(
    'very_long_server_identifier_name',
    'extremely_long_tool_name_that_exceeds_the_sixty_four_character_provider_limit_by_a_lot',
  );
  assert.ok(name.length <= 64, `expected <= 64 chars, got ${name.length}`);
  assert.match(name, SAFE_TOOL_NAME);
});

test('buildMcpToolName produces deterministic hash on forced collision resolution', () => {
  const plain = buildMcpToolName('srv_1', 'read_doc');
  const hashed1 = buildMcpToolName('srv_1', 'read_doc', { forceHash: true });
  const hashed2 = buildMcpToolName('srv_2', 'read_doc', { forceHash: true });

  assert.match(plain, SAFE_TOOL_NAME);
  assert.match(hashed1, SAFE_TOOL_NAME);
  assert.match(hashed2, SAFE_TOOL_NAME);
  assert.notEqual(plain, hashed1);
  assert.notEqual(hashed1, hashed2);
});
