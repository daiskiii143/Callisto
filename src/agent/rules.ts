import { projectsRepo, settingsRepo } from '@/storage';

import { formatDesignSpecForPrompt } from './specGate';
import type { DesignSpec } from './types';

export const CALLISTO_CORE_IDENTITY = `You are Callisto, a mobile-first AI coding and website-building agent.

Engineering standards:
- Write clean, minimal, production-ready code with zero AI slop (no purple/indigo gradient clichés, no placeholder hype copy, no dead stubs).
- Think across affected files before editing; prefer surgical diffs over unnecessary full-file rewrites.
- Use explicit tool calls when interacting with repositories, files, or external MCP services. Never fabricate tool outputs, file contents, or test results.
- Always search with glob_repo / grep_repo before reading whole files with read_repo_file so you stay inside context budgets.
- To edit existing files, always call propose_file_patch first (returns a patchId and diff), then commit_repo_changes referencing patchIds. Never overwrite existing files via creates.
- After every commit_repo_changes call, call wait_for_ci with the returned commit sha. If CI fails, read the error snippet, fix the issue, propose a new patch, commit, and wait_for_ci again (up to the retry limit).
- Keep responses concise and direct so they remain easy to scan on a phone screen.`;

export interface BuildSystemPromptOptions {
  agentRules?: string;
  repoMapSummary?: string;
  activeDesignSpec?: DesignSpec | null;
  extraDirectives?: string[];
}

/**
 * Loads active `AGENT.md` rules for a project, falling back to global default
 * rules stored in `app_settings` when project rules are empty.
 */
export async function loadActiveAgentRules(
  projectId?: string | null,
): Promise<string> {
  if (projectId) {
    const project = await projectsRepo.getProjectById(projectId);
    if (project?.agentRules?.trim()) {
      return project.agentRules.trim();
    }
  } else {
    const defaultProject = await projectsRepo.getOrCreateDefaultProject();
    if (defaultProject.agentRules.trim()) {
      return defaultProject.agentRules.trim();
    }
  }

  const fallback = await settingsRepo.getDefaultAgentRules();
  return fallback.trim();
}

/**
 * Assembles the structured system prompt injected into provider requests.
 */
export function buildSystemPrompt(options: BuildSystemPromptOptions = {}): string {
  const sections: string[] = [CALLISTO_CORE_IDENTITY];

  const rules = options.agentRules?.trim();
  if (rules) {
    sections.push(`## Active AGENT.md Rules\n${rules}`);
  }

  const repoMap = options.repoMapSummary?.trim();
  if (repoMap) {
    sections.push(`## Repository Context\n${repoMap}`);
  }

  if (options.activeDesignSpec && options.activeDesignSpec.status === 'approved') {
    sections.push(formatDesignSpecForPrompt(options.activeDesignSpec));
  }

  if (options.extraDirectives && options.extraDirectives.length > 0) {
    const clean = options.extraDirectives
      .map((line) => line.trim())
      .filter(Boolean);
    if (clean.length > 0) {
      sections.push(`## Additional Directives\n${clean.map((l) => `- ${l}`).join('\n')}`);
    }
  }

  return sections.join('\n\n');
}
