import { getDatabase } from '../db';

export interface CachedBlobRow {
  sha: string;
  size: number;
  content: string;
  updated_at: number;
}

export async function getCachedBlob(sha: string): Promise<string | null> {
  if (!sha) return null;
  const db = await getDatabase();
  const row = await db.getFirstAsync<Pick<CachedBlobRow, 'content'>>(
    'SELECT content FROM repo_blobs WHERE sha = ?;',
    sha,
  );
  return row ? row.content : null;
}

export async function getCachedBlobs(
  shas: readonly string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const unique = Array.from(new Set(shas.filter(Boolean)));
  if (unique.length === 0) {
    return result;
  }

  const db = await getDatabase();
  const chunkSize = 100;
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db.getAllAsync<Pick<CachedBlobRow, 'sha' | 'content'>>(
      `SELECT sha, content FROM repo_blobs WHERE sha IN (${placeholders});`,
      ...chunk,
    );
    for (const row of rows) {
      result.set(row.sha, row.content);
    }
  }
  return result;
}

export async function saveCachedBlob(
  sha: string,
  content: string,
  size = content.length,
): Promise<void> {
  if (!sha) return;
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO repo_blobs (sha, size, content, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(sha) DO UPDATE SET
       size = excluded.size,
       content = excluded.content,
       updated_at = excluded.updated_at;`,
    sha,
    size,
    content,
    Date.now(),
  );
}
