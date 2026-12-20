import { createLocalId, getDatabase } from '../db';
import type { CreateThreadInput, ThreadRecord } from '../types';

interface ThreadRow {
  id: string;
  project_id: string | null;
  title: string;
  created_at: number;
  updated_at: number;
}

function mapThreadRow(row: ThreadRow): ThreadRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listThreads(
  options: { projectId?: string; limit?: number } = {},
): Promise<ThreadRecord[]> {
  const db = await getDatabase();
  const safeLimit = Math.max(1, Math.min(options.limit ?? 50, 200));

  if (options.projectId) {
    const rows = await db.getAllAsync<ThreadRow>(
      `SELECT id, project_id, title, created_at, updated_at
       FROM threads
       WHERE project_id = ?
       ORDER BY updated_at DESC
       LIMIT ?;`,
      options.projectId,
      safeLimit,
    );
    return rows.map(mapThreadRow);
  }

  const rows = await db.getAllAsync<ThreadRow>(
    `SELECT id, project_id, title, created_at, updated_at
     FROM threads
     ORDER BY updated_at DESC
     LIMIT ?;`,
    safeLimit,
  );
  return rows.map(mapThreadRow);
}

export async function getThreadById(id: string): Promise<ThreadRecord | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<ThreadRow>(
    `SELECT id, project_id, title, created_at, updated_at
     FROM threads
     WHERE id = ?;`,
    id,
  );
  return row ? mapThreadRow(row) : null;
}

export async function createThread(input: CreateThreadInput): Promise<ThreadRecord> {
  const db = await getDatabase();
  const id = input.id ?? createLocalId('thread');
  const title = input.title.trim() || 'Untitled session';
  const projectId = input.projectId ?? null;
  const now = Date.now();

  await db.runAsync(
    `INSERT INTO threads (id, project_id, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?);`,
    id,
    projectId,
    title,
    now,
    now,
  );

  return {
    id,
    projectId,
    title,
    createdAt: now,
    updatedAt: now,
  };
}

export async function renameThread(id: string, title: string): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) {
    throw new Error('Thread title cannot be empty.');
  }
  const db = await getDatabase();
  await db.runAsync(
    'UPDATE threads SET title = ?, updated_at = ? WHERE id = ?;',
    trimmed,
    Date.now(),
    id,
  );
}

export async function touchThread(id: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    'UPDATE threads SET updated_at = ? WHERE id = ?;',
    Date.now(),
    id,
  );
}

export async function deleteThread(id: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM threads WHERE id = ?;', id);
}
