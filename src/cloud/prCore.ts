const DEFAULT_SLUG = 'changes';
const MAX_SLUG_LEN = 32;

function randomFourCharId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 4; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)] ?? '0';
  }
  return out;
}

function sanitizeFourCharId(rawId?: string): string {
  if (!rawId) {
    return randomFourCharId();
  }
  const cleaned = rawId.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (cleaned.length >= 4) {
    return cleaned.slice(0, 4);
  }
  return (cleaned + randomFourCharId()).slice(0, 4);
}

/**
 * Generates a branch name of the form `callisto/<short-slug>-<4 char id>`.
 */
export function buildCallistoBranchName(
  commitMessage: string,
  idOverride?: string,
): string {
  const firstLine = commitMessage.split(/\r?\n/)[0] ?? '';
  const slug = firstLine
    .toLowerCase()
    .replace(/^[a-z]+(\([^)]+\))?!?:\s*/i, '') // strip conventional-commit prefix
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LEN)
    .replace(/-+$/g, '');

  const safeSlug = slug || DEFAULT_SLUG;
  const id = sanitizeFourCharId(idOverride);
  return `callisto/${safeSlug}-${id}`;
}

export interface PrBodyInput {
  changedFiles: readonly string[];
  plan?: string | readonly string[] | null;
}

/**
 * Builds a concise GitHub pull request body listing changed files and the plan.
 */
export function buildPrBody(input: PrBodyInput): string {
  const sections: string[] = [];

  const files = input.changedFiles
    .map((f) => f.trim())
    .filter(Boolean);

  sections.push('## Changed files');
  if (files.length > 0) {
    sections.push(files.map((file) => `- \`${file}\``).join('\n'));
  } else {
    sections.push('- (none listed)');
  }

  sections.push('');
  sections.push('## Plan');
  if (Array.isArray(input.plan)) {
    const items = input.plan
      .map((item) => String(item).trim())
      .filter(Boolean);
    sections.push(
      items.length > 0
        ? items.map((item) => `- ${item}`).join('\n')
        : '- Apply the staged changes described in the commit title.',
    );
  } else if (typeof input.plan === 'string' && input.plan.trim()) {
    sections.push(input.plan.trim());
  } else {
    sections.push('- Apply the staged changes described in the commit title.');
  }

  sections.push('');
  sections.push('_Opened automatically by Callisto._');

  return sections.join('\n');
}
