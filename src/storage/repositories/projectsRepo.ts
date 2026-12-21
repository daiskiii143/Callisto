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
  commit_straight_to_main: number | null;
  repo_is_private: number | null;
  active_pr_number: number | null;
  active_pr_url: string | null;
  active_pr_branch: string | null;
  active_pr_title: string | null;
  active_pr_sha: string | null;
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
    commitStraightToMain: Boolean(row.commit_straight_to_main),
    repoIsPrivate: Boolean(row.repo_is_private),
    activePrNumber: row.active_pr_number ?? null,
    activePrUrl: row.active_pr_url ?? null,
    activePrBranch: row.active_pr_branch ?? null,
    activePrTitle: row.active_pr_title ?? null,
    activePrSha: row.active_pr_sha ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const PROJECT_SELECT_COLUMNS =
  'id, name, repo_full_name, default_branch, agent_rules, preview_url, commit_straight_to_main, repo_is_private, active_pr_number, active_pr_url, active_pr_branch, active_pr_title, active_pr_sha, created_at, updated_at';

export async function listProjects(limit = 50): Promise<ProjectRecord[]> {
  const db = await getDatabase();
  const safeLimit = Math.max(1, Math.min(limit, 200));
  const rows = await db.getAllAsync<ProjectRow>(
    `SELECT ${PROJECT_SELECT_COLUMNS}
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
    `SELECT ${PROJECT_SELECT_COLUMNS}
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
  const commitStraightToMain = Boolean(input.commitStraightToMain);
  const repoIsPrivate = Boolean(input.repoIsPrivate);
  const activePrNumber = input.activePrNumber ?? null;
  const activePrUrl = input.activePrUrl?.trim() || null;
  const activePrBranch = input.activePrBranch?.trim() || null;
  const activePrTitle = input.activePrTitle?.trim() || null;
  const activePrSha = input.activePrSha?.trim() || null;

  await db.runAsync(
    `INSERT INTO projects (
       id, name, repo_full_name, default_branch, agent_rules, preview_url,
       commit_straight_to_main, repo_is_private,
       active_pr_number, active_pr_url, active_pr_branch, active_pr_title, active_pr_sha,
       created_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    id,
    name,
    repoFullName,
    defaultBranch,
    agentRules,
    previewUrl,
    commitStraightToMain ? 1 : 0,
    repoIsPrivate ? 1 : 0,
    activePrNumber,
    activePrUrl,
    activePrBranch,
    activePrTitle,
    activePrSha,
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
    commitStraightToMain,
    repoIsPrivate,
    activePrNumber,
    activePrUrl,
    activePrBranch,
    activePrTitle,
    activePrSha,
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
  const commitStraightToMain =
    input.commitStraightToMain !== undefined
      ? Boolean(input.commitStraightToMain)
      : existing.commitStraightToMain;
  const repoIsPrivate =
    input.repoIsPrivate !== undefined
      ? Boolean(input.repoIsPrivate)
      : existing.repoIsPrivate;
  const activePrNumber =
    input.activePrNumber !== undefined
      ? input.activePrNumber
      : existing.activePrNumber;
  const activePrUrl =
    input.activePrUrl !== undefined
      ? input.activePrUrl?.trim() || null
      : existing.activePrUrl;
  const activePrBranch =
    input.activePrBranch !== undefined
      ? input.activePrBranch?.trim() || null
      : existing.activePrBranch;
  const activePrTitle =
    input.activePrTitle !== undefined
      ? input.activePrTitle?.trim() || null
      : existing.activePrTitle;
  const activePrSha =
    input.activePrSha !== undefined
      ? input.activePrSha?.trim() || null
      : existing.activePrSha;

  await db.runAsync(
    `UPDATE projects
     SET name = ?, repo_full_name = ?, default_branch = ?, agent_rules = ?, preview_url = ?,
         commit_straight_to_main = ?, repo_is_private = ?,
         active_pr_number = ?, active_pr_url = ?, active_pr_branch = ?, active_pr_title = ?, active_pr_sha = ?,
         updated_at = ?
     WHERE id = ?;`,
    name,
    repoFullName,
    defaultBranch,
    agentRules,
    previewUrl,
    commitStraightToMain ? 1 : 0,
    repoIsPrivate ? 1 : 0,
    activePrNumber,
    activePrUrl,
    activePrBranch,
    activePrTitle,
    activePrSha,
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
    commitStraightToMain,
    repoIsPrivate,
    activePrNumber,
    activePrUrl,
    activePrBranch,
    activePrTitle,
    activePrSha,
    updatedAt: now,
  };
}

export async function deleteProject(id: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM projects WHERE id = ?;', id);
}
