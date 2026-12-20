import { createLocalId, getDatabase } from '../db';
import type {
  CreateProjectInput,
  ProjectRecord,
  UpdateProjectInput,
} from '../types';

export const DEFAULT_PROJECT_ID = 'project_default';

interface ProjectRow {
  id: string;
  name: string;
  repo_full_name: string | null;
  default_branch: string;
  agent_rules: string;
  preview_url: string | null;
  created_at: number;
  updated_at: number;
}

function mapProjectRow(row: ProjectRow): ProjectRecord {
  return {
    id: row.id,
    name: row.name,
    repoFullName: row.repo_full_name,
    defaultBranch: row.default_branch,
    agentRules: row.agent_rules,
    previewUrl: row.preview_url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listProjects(limit = 50): Promise<ProjectRecord[]> {
  const db = await getDatabase();
  const safeLimit = Math.max(1, Math.min(limit, 200));
  const rows = await db.getAllAsync<ProjectRow>(
    `SELECT id, name, repo_full_name, default_branch, agent_rules, preview_url, created_at, updated_at
     FROM projects
     ORDER BY updated_at DESC
     LIMIT ?;`,
    safeLimit,
  );
  return rows.map(mapProjectRow);
}

export async function getProjectById(id: string): Promise<ProjectRecord | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<ProjectRow>(
    `SELECT id, name, repo_full_name, default_branch, agent_rules, preview_url, created_at, updated_at
     FROM projects
     WHERE id = ?;`,
    id,
  );
  return row ? mapProjectRow(row) : null;
}

export async function createProject(input: CreateProjectInput): Promise<ProjectRecord> {
  const db = await getDatabase();
  const id = input.id ?? createLocalId('project');
  const now = Date.now();
  const name = input.name.trim();
  if (!name) {
    throw new Error('Project name cannot be empty.');
  }
  const defaultBranch = input.defaultBranch?.trim() || 'main';
  const agentRules = input.agentRules ?? '';
  const repoFullName = input.repoFullName?.trim() || null;
  const previewUrl = input.previewUrl?.trim() || null;

  await db.runAsync(
    `INSERT INTO projects (id, name, repo_full_name, default_branch, agent_rules, preview_url, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
    id,
    name,
    repoFullName,
    defaultBranch,
    agentRules,
    previewUrl,
    now,
    now,
  );

  return {
    id,
    name,
    repoFullName,
    defaultBranch,
    agentRules,
    previewUrl,
    createdAt: now,
    updatedAt: now,
  };
}

export async function getOrCreateDefaultProject(): Promise<ProjectRecord> {
  const existing = await getProjectById(DEFAULT_PROJECT_ID);
  if (existing) {
    return existing;
  }
  return createProject({
    id: DEFAULT_PROJECT_ID,
    name: 'Default Workspace',
    defaultBranch: 'main',
    agentRules: '',
  });
}

export async function updateProject(
  id: string,
  input: UpdateProjectInput,
): Promise<ProjectRecord | null> {
  const existing = await getProjectById(id);
  if (!existing) {
    return null;
  }

  const db = await getDatabase();
  const now = Date.now();
  const name = input.name !== undefined ? input.name.trim() : existing.name;
  if (!name) {
    throw new Error('Project name cannot be empty.');
  }
  const repoFullName =
    input.repoFullName !== undefined
      ? input.repoFullName?.trim() || null
      : existing.repoFullName;
  const defaultBranch =
    input.defaultBranch !== undefined
      ? input.defaultBranch.trim() || 'main'
      : existing.defaultBranch;
  const agentRules = input.agentRules ?? existing.agentRules;
  const previewUrl =
    input.previewUrl !== undefined
      ? input.previewUrl?.trim() || null
      : existing.previewUrl;

  await db.runAsync(
    `UPDATE projects
     SET name = ?, repo_full_name = ?, default_branch = ?, agent_rules = ?, preview_url = ?, updated_at = ?
     WHERE id = ?;`,
    name,
    repoFullName,
    defaultBranch,
    agentRules,
    previewUrl,
    now,
    id,
  );

  return {
    ...existing,
    name,
    repoFullName,
    defaultBranch,
    agentRules,
    previewUrl,
    updatedAt: now,
  };
}

export async function deleteProject(id: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM projects WHERE id = ?;', id);
}
