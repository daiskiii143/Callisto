import { createLocalId, getDatabase, runTransaction } from '../db';
import type {
  CreateMessageInput,
  CreateToolCallInput,
  MessageRecord,
  MessageRole,
  ToolCallRecord,
  ToolCallStatus,
  ToolRiskLevel,
} from '../types';

interface MessageRow {
  id: string;
  thread_id: string;
  role: MessageRole;
  content: string;
  tool_calls_json: string | null;
  tool_call_id: string | null;
  tool_name: string | null;
  model: string | null;
  provider: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  latency_ms: number | null;
  est_cost_usd: number | null;
  created_at: number;
}

interface ToolCallRow {
  id: string;
  message_id: string;
  thread_id: string;
  tool_name: string;
  risk_level: ToolRiskLevel;
  args_json: string;
  result_json: string | null;
  status: ToolCallStatus;
  created_at: number;
  updated_at: number;
}

function mapMessageRow(row: MessageRow): MessageRecord {
  return {
    id: row.id,
    threadId: row.thread_id,
    role: row.role,
    content: row.content,
    toolCallsJson: row.tool_calls_json ?? null,
    toolCallId: row.tool_call_id ?? null,
    toolName: row.tool_name ?? null,
    model: row.model,
    provider: row.provider,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    latencyMs: row.latency_ms,
    estCostUsd: row.est_cost_usd,
    createdAt: row.created_at,
  };
}

function mapToolCallRow(row: ToolCallRow): ToolCallRecord {
  return {
    id: row.id,
    messageId: row.message_id,
    threadId: row.thread_id,
    toolName: row.tool_name,
    riskLevel: row.risk_level,
    argsJson: row.args_json,
    resultJson: row.result_json,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listMessages(
  threadId: string,
  limit = 100,
): Promise<MessageRecord[]> {
  const db = await getDatabase();
  const safeLimit = Math.max(1, Math.min(limit, 500));
  const rows = await db.getAllAsync<MessageRow>(
    `SELECT id, thread_id, role, content, tool_calls_json, tool_call_id, tool_name,
            model, provider, input_tokens, output_tokens, latency_ms, est_cost_usd, created_at
     FROM messages
     WHERE thread_id = ?
     ORDER BY created_at ASC
     LIMIT ?;`,
    threadId,
    safeLimit,
  );
  return rows.map(mapMessageRow);
}

export async function addMessage(input: CreateMessageInput): Promise<MessageRecord> {
  const db = await getDatabase();
  const id = input.id ?? createLocalId('msg');
  const now = Date.now();

  await runTransaction(db, async (txn) => {
    await txn.runAsync(
      `INSERT INTO messages (
         id, thread_id, role, content, tool_calls_json, tool_call_id, tool_name,
         model, provider, input_tokens, output_tokens, latency_ms, est_cost_usd, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      id,
      input.threadId,
      input.role,
      input.content,
      input.toolCallsJson ?? null,
      input.toolCallId ?? null,
      input.toolName ?? null,
      input.model ?? null,
      input.provider ?? null,
      input.inputTokens ?? null,
      input.outputTokens ?? null,
      input.latencyMs ?? null,
      input.estCostUsd ?? null,
      now,
    );
    await txn.runAsync(
      'UPDATE threads SET updated_at = ? WHERE id = ?;',
      now,
      input.threadId,
    );
  });

  return {
    id,
    threadId: input.threadId,
    role: input.role,
    content: input.content,
    toolCallsJson: input.toolCallsJson ?? null,
    toolCallId: input.toolCallId ?? null,
    toolName: input.toolName ?? null,
    model: input.model ?? null,
    provider: input.provider ?? null,
    inputTokens: input.inputTokens ?? null,
    outputTokens: input.outputTokens ?? null,
    latencyMs: input.latencyMs ?? null,
    estCostUsd: input.estCostUsd ?? null,
    createdAt: now,
  };
}

export async function deleteMessage(id: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM messages WHERE id = ?;', id);
}

export async function listToolCallsForThread(
  threadId: string,
  limit = 200,
): Promise<ToolCallRecord[]> {
  const db = await getDatabase();
  const safeLimit = Math.max(1, Math.min(limit, 500));
  const rows = await db.getAllAsync<ToolCallRow>(
    `SELECT id, message_id, thread_id, tool_name, risk_level, args_json, result_json, status, created_at, updated_at
     FROM tool_calls
     WHERE thread_id = ?
     ORDER BY created_at ASC
     LIMIT ?;`,
    threadId,
    safeLimit,
  );
  return rows.map(mapToolCallRow);
}

export async function addToolCall(
  input: CreateToolCallInput,
): Promise<ToolCallRecord> {
  const db = await getDatabase();
  const id = input.id ?? createLocalId('tool');
  const now = Date.now();
  const status = input.status ?? 'pending';
  const resultJson = input.resultJson ?? null;

  await db.runAsync(
    `INSERT INTO tool_calls (
       id, message_id, thread_id, tool_name, risk_level,
       args_json, result_json, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    id,
    input.messageId,
    input.threadId,
    input.toolName,
    input.riskLevel,
    input.argsJson,
    resultJson,
    status,
    now,
    now,
  );

  return {
    id,
    messageId: input.messageId,
    threadId: input.threadId,
    toolName: input.toolName,
    riskLevel: input.riskLevel,
    argsJson: input.argsJson,
    resultJson,
    status,
    createdAt: now,
    updatedAt: now,
  };
}

export async function updateToolCallStatus(
  id: string,
  status: ToolCallStatus,
  resultJson?: string | null,
): Promise<void> {
  const db = await getDatabase();
  const now = Date.now();
  if (resultJson !== undefined) {
    await db.runAsync(
      'UPDATE tool_calls SET status = ?, result_json = ?, updated_at = ? WHERE id = ?;',
      status,
      resultJson,
      now,
      id,
    );
    return;
  }
  await db.runAsync(
    'UPDATE tool_calls SET status = ?, updated_at = ? WHERE id = ?;',
    status,
    now,
    id,
  );
}
