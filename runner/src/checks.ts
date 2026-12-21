import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { maskSecrets, sanitizeEnv } from './safety';

export interface CheckItemResult {
  name: string;
  command: string;
  ok: boolean;
  output: string;
}

export interface RunChecksSummary {
  ok: boolean;
  results: CheckItemResult[];
}

const CHECK_TIMEOUT_MS = 120_000;
const MAX_CHECK_OUTPUT_CHARS = 4_000;

function trimOutput(raw: string, secrets: readonly string[]): string {
  const masked = maskSecrets(raw.trim(), secrets);
  if (masked.length <= MAX_CHECK_OUTPUT_CHARS) {
    return masked;
  }
  return `... (truncated)\n${masked.slice(masked.length - MAX_CHECK_OUTPUT_CHARS)}`;
}

function runSingleCheck(
  cwd: string,
  name: string,
  command: string,
  secrets: readonly string[],
): CheckItemResult {
  try {
    const out = execSync(command, {
      cwd,
      env: sanitizeEnv(process.env, secrets),
      timeout: CHECK_TIMEOUT_MS,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 2 * 1024 * 1024,
    });
    return {
      name,
      command,
      ok: true,
      output: trimOutput(out || 'Passed.', secrets),
    };
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    const combined = [err.stdout, err.stderr, err.message]
      .filter(Boolean)
      .join('\n');
    return {
      name,
      command,
      ok: false,
      output: trimOutput(combined || 'Check failed.', secrets),
    };
  }
}

export function detectChecks(workspaceDir: string): Array<{ name: string; command: string }> {
  const checks: Array<{ name: string; command: string }> = [];
  const pkgPath = path.join(workspaceDir, 'package.json');
  const hasTsConfig = fs.existsSync(path.join(workspaceDir, 'tsconfig.json'));

  let scripts: Record<string, string> = {};
  if (fs.existsSync(pkgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        scripts?: Record<string, string>;
      };
      scripts = parsed.scripts ?? {};
    } catch {
      scripts = {};
    }
  }

  if (typeof scripts.typecheck === 'string') {
    checks.push({ name: 'tsc', command: 'npm run typecheck' });
  } else if (typeof scripts.tsc === 'string') {
    checks.push({ name: 'tsc', command: 'npm run tsc' });
  } else if (hasTsConfig) {
    checks.push({ name: 'tsc', command: 'npx tsc --noEmit' });
  }

  if (typeof scripts.lint === 'string') {
    checks.push({ name: 'lint', command: 'npm run lint' });
  }
  if (typeof scripts.test === 'string') {
    checks.push({ name: 'test', command: 'npm test' });
  }
  if (typeof scripts.build === 'string') {
    checks.push({ name: 'build', command: 'npm run build' });
  }

  return checks;
}

/**
 * Fast `tsc --noEmit` check run after every `edit_file` when a `tsconfig.json` exists.
 */
export function runFastTypecheck(
  workspaceDir: string,
  secrets: readonly string[],
): CheckItemResult | null {
  if (!fs.existsSync(path.join(workspaceDir, 'tsconfig.json'))) {
    return null;
  }
  return runSingleCheck(workspaceDir, 'tsc', 'npx tsc --noEmit', secrets);
}

/**
 * Runs detected repository checks (tsc, lint, test, build) using a sanitized environment.
 */
export function runDetectedChecks(
  workspaceDir: string,
  secrets: readonly string[],
): RunChecksSummary {
  const detected = detectChecks(workspaceDir);
  if (detected.length === 0) {
    return {
      ok: true,
      results: [
        {
          name: 'checks',
          command: '(none detected)',
          ok: true,
          output: 'No tsc/lint/test/build scripts detected in package.json.',
        },
      ],
    };
  }

  const results = detected.map((check) =>
    runSingleCheck(workspaceDir, check.name, check.command, secrets),
  );
  return {
    ok: results.every((r) => r.ok),
    results,
  };
}
