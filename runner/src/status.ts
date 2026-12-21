import fs from 'node:fs';
import path from 'node:path';

import { maskSecrets } from './safety';

export type RunnerState = 'starting' | 'running' | 'checking' | 'done' | 'failed';

export interface StatusCheckEntry {
  name: string;
  ok: boolean;
}

export interface RunnerStatus {
  state: RunnerState;
  step: number;
  message: string;
  checks: StatusCheckEntry[];
  updatedAt: string;
  branch?: string;
  prUrl?: string;
}

export function writeStatusJson(
  workspaceDir: string,
  status: Omit<RunnerStatus, 'updatedAt'> & { updatedAt?: string },
  secrets: readonly string[],
): string {
  const dir = path.join(workspaceDir, '.callisto');
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, 'status.json');
  const payload: RunnerStatus = {
    state: status.state,
    step: status.step,
    message: maskSecrets(status.message, secrets),
    checks: status.checks,
    updatedAt: status.updatedAt ?? new Date().toISOString(),
    ...(status.branch ? { branch: status.branch } : {}),
    ...(status.prUrl ? { prUrl: status.prUrl } : {}),
  };
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return filePath;
}

export function writePlanMarkdown(
  workspaceDir: string,
  content: string,
  secrets: readonly string[],
): string {
  const dir = path.join(workspaceDir, '.callisto');
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, 'plan.md');
  fs.writeFileSync(filePath, `${maskSecrets(content.trim(), secrets)}\n`, 'utf8');
  return filePath;
}

export function readPlanMarkdown(workspaceDir: string): string | null {
  const filePath = path.join(workspaceDir, '.callisto', 'plan.md');
  if (!fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath, 'utf8');
}
