export const DB_NAME = 'callisto.db';

export interface Migration {
  version: number;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        repo_full_name TEXT,
        default_branch TEXT NOT NULL DEFAULT 'main',
        agent_rules TEXT NOT NULL DEFAULT '',
        preview_url TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY NOT NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY NOT NULL,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
        content TEXT NOT NULL,
        model TEXT,
        provider TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        latency_ms INTEGER,
        est_cost_usd REAL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tool_calls (
        id TEXT PRIMARY KEY NOT NULL,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        tool_name TEXT NOT NULL,
        risk_level TEXT NOT NULL CHECK (risk_level IN ('read', 'write', 'destructive')),
        args_json TEXT NOT NULL,
        result_json TEXT,
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'completed', 'failed')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_checkpoints (
        id TEXT PRIMARY KEY NOT NULL,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        phase TEXT NOT NULL,
        step_index INTEGER NOT NULL,
        state_json TEXT NOT NULL,
        external_run_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('running', 'waiting_approval', 'waiting_ci', 'completed', 'failed')),
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_threads_project_id ON threads(project_id);
      CREATE INDEX IF NOT EXISTS idx_threads_updated_at ON threads(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_thread_id ON messages(thread_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_tool_calls_thread_id ON tool_calls(thread_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_tool_calls_message_id ON tool_calls(message_id);
      CREATE INDEX IF NOT EXISTS idx_checkpoints_thread_id ON agent_checkpoints(thread_id, updated_at DESC);
    `,
  },
  {
    version: 2,
    sql: `
      ALTER TABLE messages ADD COLUMN tool_calls_json TEXT;
      ALTER TABLE messages ADD COLUMN tool_call_id TEXT;
      ALTER TABLE messages ADD COLUMN tool_name TEXT;
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE projects ADD COLUMN commit_straight_to_main INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE projects ADD COLUMN repo_is_private INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE projects ADD COLUMN active_pr_number INTEGER;
      ALTER TABLE projects ADD COLUMN active_pr_url TEXT;
      ALTER TABLE projects ADD COLUMN active_pr_branch TEXT;
      ALTER TABLE projects ADD COLUMN active_pr_title TEXT;
      ALTER TABLE projects ADD COLUMN active_pr_sha TEXT;

      CREATE TABLE IF NOT EXISTS repo_blobs (
        sha TEXT PRIMARY KEY NOT NULL,
        size INTEGER NOT NULL,
        content TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `,
  },
] as const;

export const SCHEMA_VERSION =
  MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;
