import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { runDetectedChecks, runFastTypecheck, type RunChecksSummary } from './checks';
import type { LlmToolDefinition } from './llm';
import { applySearchReplacePatch, type SearchReplacePatch } from './patcher';
import { checkBashCommandAllowed, maskSecrets, sanitizeEnv } from './safety';

const BASH_TIMEOUT_MS = 120_000;
const BASH_MAX_OUTPUT_BYTES = 16 * 1024;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.next', 'dist', '.expo']);

function resolveSafePath(workspaceDir: string, relPath: string): string {
  const cleaned = relPath.replace(/\\/g, '/').trim().replace(/^\/+/, '');
  const full = path.resolve(workspaceDir, cleaned);
  const root = path.resolve(workspaceDir);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error(`Path "${relPath}" escapes the workspace root.`);
  }
  return full;
}

function walkFiles(rootDir: string, currentDir = rootDir, out: string[] = []): string[] {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(rootDir, full, out);
    } else if (entry.isFile()) {
      out.push(path.relative(rootDir, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!normalized || normalized === '*' || normalized === '**') return /^.*$/;
  let re = '^';
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i] ?? '';
    const next = normalized[i + 1] ?? '';
    if (ch === '*' && next === '*') {
      if (normalized[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (ch === '*') {
      re += '[^/]*';
    } else if (ch === '?') {
      re += '[^/]';
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`${re}$`, 'i');
}

function capUtf8(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return text;
  const suffix = '\n... (output truncated at 16 KB)';
  return `${buf.subarray(0, Math.max(0, maxBytes - suffix.length)).toString('utf8')}${suffix}`;
}

export interface RunnerToolContext {
  workspaceDir: string;
  mode: 'plan' | 'build';
  secrets: readonly string[];
  onChecksResult?: (summary: RunChecksSummary) => void;
}

export const READ_ONLY_TOOL_DEFS: readonly LlmToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'glob',
      description: 'List repository files matching a glob pattern (skips .git and node_modules).',
      parameters: {
        type: 'object',
        required: ['pattern'],
        properties: { pattern: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep',
      description: 'Search text files in the working tree (skips .git and node_modules).',
      parameters: {
        type: 'object',
        required: ['pattern'],
        properties: {
          pattern: { type: 'string' },
          glob: { type: 'string' },
          maxResults: { type: 'integer' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a UTF-8 file from the workspace.',
      parameters: {
        type: 'object',
        required: ['path'],
        properties: { path: { type: 'string' } },
      },
    },
  },
];

export const BUILD_TOOL_DEFS: readonly LlmToolDefinition[] = [
  ...READ_ONLY_TOOL_DEFS,
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description:
        'Apply search-and-replace patches using Callisto patch ladder. Runs fast tsc --noEmit if tsconfig.json exists.',
      parameters: {
        type: 'object',
        required: ['path', 'patches'],
        properties: {
          path: { type: 'string' },
          patches: {
            type: 'array',
            items: {
              type: 'object',
              required: ['search', 'replace'],
              properties: {
                search: { type: 'string' },
                replace: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a UTF-8 file in the workspace.',
      parameters: {
        type: 'object',
        required: ['path', 'content'],
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'bash',
      description: 'Run a shell command with sanitized environment, 120s timeout, and 16 KB output cap.',
      parameters: {
        type: 'object',
        required: ['command'],
        properties: { command: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_checks',
      description: 'Detect and run package.json checks (tsc, lint, test, build).',
      parameters: { type: 'object', properties: {} },
    },
  },
];

export function getToolDefsForMode(mode: 'plan' | 'build'): LlmToolDefinition[] {
  return mode === 'plan' ? [...READ_ONLY_TOOL_DEFS] : [...BUILD_TOOL_DEFS];
}

export async function executeRunnerTool(
  name: string,
  rawArgs: string,
  ctx: RunnerToolContext,
): Promise<{ ok: boolean; output: string }> {
  let args: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawArgs || '{}') as unknown;
    args =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
  } catch (error) {
    return {
      ok: false,
      output: `Invalid JSON arguments for ${name}: ${
        error instanceof Error ? error.message : 'parse error'
      }`,
    };
  }

  if (
    ctx.mode === 'plan' &&
    name !== 'glob' &&
    name !== 'grep' &&
    name !== 'read_file'
  ) {
    return {
      ok: false,
      output: `Tool "${name}" is disabled in plan mode (read-only).`,
    };
  }

  try {
    if (name === 'glob') {
      const pattern = String(args.pattern ?? '*');
      const re = globToRegExp(pattern);
      const files = walkFiles(ctx.workspaceDir).filter((file) => re.test(file));
      return {
        ok: true,
        output: files.length > 0 ? capUtf8(files.join('\n'), BASH_MAX_OUTPUT_BYTES) : 'No matches.',
      };
    }

    if (name === 'grep') {
      const pattern = String(args.pattern ?? '');
      if (!pattern) return { ok: false, output: 'pattern is required.' };
      const globPat = typeof args.glob === 'string' ? args.glob : '';
      const maxResults =
        typeof args.maxResults === 'number'
          ? Math.max(1, Math.min(Math.floor(args.maxResults), 200))
          : 50;
      let matcher: (line: string) => boolean;
      try {
        const re = new RegExp(pattern, 'i');
        matcher = (line) => re.test(line);
      } catch {
        const lower = pattern.toLowerCase();
        matcher = (line) => line.toLowerCase().includes(lower);
      }
      const fileRe = globPat ? globToRegExp(globPat) : null;
      const files = walkFiles(ctx.workspaceDir).filter((f) => !fileRe || fileRe.test(f));
      const matches: string[] = [];
      for (const rel of files) {
        if (matches.length >= maxResults) break;
        const full = path.join(ctx.workspaceDir, rel);
        const stat = fs.statSync(full);
        if (stat.size > 200 * 1024) continue;
        const content = fs.readFileSync(full, 'utf8');
        if (content.slice(0, 1024).includes('\0')) continue;
        const lines = content.replace(/\r\n/g, '\n').split('\n');
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i] ?? '';
          if (matcher(line)) {
            matches.push(`${rel}:${i + 1}: ${line.trim().slice(0, 180)}`);
            if (matches.length >= maxResults) break;
          }
        }
      }
      return {
        ok: true,
        output: maskSecrets(
          matches.length > 0 ? capUtf8(matches.join('\n'), BASH_MAX_OUTPUT_BYTES) : 'No matches.',
          ctx.secrets,
        ),
      };
    }

    if (name === 'read_file') {
      const rel = String(args.path ?? '');
      const full = resolveSafePath(ctx.workspaceDir, rel);
      const content = fs.readFileSync(full, 'utf8');
      return { ok: true, output: maskSecrets(capUtf8(content, 32 * 1024), ctx.secrets) };
    }

    if (name === 'edit_file') {
      const rel = String(args.path ?? '');
      const patches = Array.isArray(args.patches)
        ? (args.patches as SearchReplacePatch[])
        : [];
      const full = resolveSafePath(ctx.workspaceDir, rel);
      const before = fs.readFileSync(full, 'utf8');
      const result = applySearchReplacePatch(before, patches);
      if (!result.ok) {
        return { ok: false, output: result.error };
      }
      fs.writeFileSync(full, result.content, 'utf8');
      const fastTsc = runFastTypecheck(ctx.workspaceDir, ctx.secrets);
      if (fastTsc) {
        return {
          ok: true,
          output: `Patched ${rel} (${result.appliedCount} patch(es)).\ntsc --noEmit: ${
            fastTsc.ok ? 'PASS' : `FAIL\n${fastTsc.output}`
          }`,
        };
      }
      return { ok: true, output: `Patched ${rel} (${result.appliedCount} patch(es)).` };
    }

    if (name === 'write_file') {
      const rel = String(args.path ?? '');
      const content = String(args.content ?? '');
      const full = resolveSafePath(ctx.workspaceDir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
      return { ok: true, output: `Wrote ${rel} (${content.length} chars).` };
    }

    if (name === 'bash') {
      const command = String(args.command ?? '');
      const check = checkBashCommandAllowed(command);
      if (!check.allowed) {
        return { ok: false, output: `Command denied: ${check.reason}` };
      }
      try {
        const out = execSync(command, {
          cwd: ctx.workspaceDir,
          env: sanitizeEnv(process.env, ctx.secrets),
          timeout: BASH_TIMEOUT_MS,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          maxBuffer: 2 * 1024 * 1024,
        });
        return {
          ok: true,
          output: capUtf8(maskSecrets(out || '(no output)', ctx.secrets), BASH_MAX_OUTPUT_BYTES),
        };
      } catch (error) {
        const err = error as { stdout?: string; stderr?: string; message?: string };
        const combined = [err.stdout, err.stderr, err.message].filter(Boolean).join('\n');
        return {
          ok: false,
          output: capUtf8(maskSecrets(combined || 'Command failed.', ctx.secrets), BASH_MAX_OUTPUT_BYTES),
        };
      }
    }

    if (name === 'run_checks') {
      const summary = runDetectedChecks(ctx.workspaceDir, ctx.secrets);
      ctx.onChecksResult?.(summary);
      const report = summary.results
        .map((r) => `[${r.ok ? 'PASS' : 'FAIL'}] ${r.name} (${r.command})\n${r.output}`)
        .join('\n\n');
      return {
        ok: summary.ok,
        output: capUtf8(maskSecrets(report, ctx.secrets), BASH_MAX_OUTPUT_BYTES),
      };
    }

    return { ok: false, output: `Unknown tool "${name}".` };
  } catch (error) {
    return {
      ok: false,
      output: maskSecrets(
        error instanceof Error ? error.message : 'Tool execution error.',
        ctx.secrets,
      ),
    };
  }
}
