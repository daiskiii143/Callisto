import { createLocalId, getDatabase } from '../db';
import type {
  CheckpointRecord,
  CheckpointStatus,
  UpsertCheckpointInput,
} from '../types';

interface CheckpointRow {
  id: string;
  thread_id: string;
  phase: string;
  step_index: number;
  state_json: string;
  external_run_id: string | null;
  status: CheckpointStatus;
  updated_at: number;
}

function mapCheckpointRow(row: CheckpointRow): CheckpointRecord {
  return {
    id: row.id,
    threadId: row.thread_id,
    phase: row.phase,
    stepIndex: row.step_index,
    stateJson: row.state_json,
    externalRunId: row.external_run_id,
    status: row.status,
    updatedAt: row.updated_at,
  };
}

export async function getLatestCheckpoint(
  threadId: string,
): Promise<CheckpointRecord | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<CheckpointRow>(
    `SELECT id, thread_id, phase, step_index, state_json, external_run_id, status, updated_at
     FROM agent_checkpoints
     WHERE thread_id = ?
     ORDER BY updated_at DESC
     LIMIT 1;`,
    threadId,
  );
  return row ? mapCheckpointRow(row) : null;
}

export async function listActiveCheckpoints(
  limit = 20,
): Promise<CheckpointRecord[]> {
  const db = await getDatabase();
  const safeLimit = Math.max(1, Math.min(limit, 100));
  const rows = await db.getAllAsync<CheckpointRow>(
    `SELECT id, thread_id, phase, step_index, state_json, external_run_id, status, updated_at
     FROM agent_checkpoints
     WHERE status IN ('running', 'waiting_approval', 'waiting_ci')
     ORDER BY updated_at DESC
     LIMIT ?;`,
    safeLimit,
  );
  return rows.map(mapCheckpointRow);
}

export async function upsertCheckpoint(
  input: UpsertCheckpointInput,
): Promise<CheckpointRecord> {
  const db = await getDatabase();
  const id = input.id ?? createLocalId('ckpt');
  const now = Date.now();
  const externalRunId = input.externalRunId ?? null;

  await db.runAsync(
    `INSERT INTO agent_checkpoints (
       id, thread_id, phase, step_index, state_json, external_run_id, status, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       phase = excluded.phase,
       step_index = excluded.step_index,
       state_json = excluded.state_json,
       external_run_id = excluded.external_run_id,
       status = excluded.status,
       updated_at = excluded.updated_at;`,
    id,
    input.threadId,
    input.phase,
    input.stepIndex,
    input.stateJson,
    externalRunId,
    input.status,
    now,
  );

  return {
    id,
    threadId: input.threadId,
    phase: input.phase,
    stepIndex: input.stepIndex,
    stateJson: input.stateJson,
    externalRunId,
    status: input.status,
    updatedAt: now,
  };
}

export async function updateCheckpointStatus(
  id: string,
  status: CheckpointStatus,
  externalRunId?: string | null,
): Promise<void> {
  const db = await getDatabase();
  const now = Date.now();
  if (externalRunId !== undefined) {
    await db.runAsync(
      'UPDATE agent_checkpoints SET status = ?, external_run_id = ?, updated_at = ? WHERE id = ?;',
      status,
      externalRunId,
      now,
      id,
    );
    return;
  }
  await db.runAsync(
    'UPDATE agent_checkpoints SET status = ?, updated_at = ? WHERE id = ?;',
    status,
    now,
    id,
  );
}

export async function deleteCheckpoint(id: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM agent_checkpoints WHERE id = ?;', id);
}
