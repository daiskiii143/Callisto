const SENSITIVE_ENV_KEYS = new Set([
  'CALLISTO_MODEL_KEY',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'GEMINI_API_KEY',
  'ANTHROPIC_API_KEY',
]);

const SENSITIVE_ENV_PREFIXES = [
  'ACTIONS_',
  'INPUT_CALLISTO_',
  'GITHUB_TOKEN',
];

/**
 * Masks any occurrence of secret values in logs or `.callisto/` files.
 */
export function maskSecrets(
  text: string,
  secrets: readonly (string | undefined | null)[],
): string {
  let out = text;
  for (const secret of secrets) {
    const trimmed = secret?.trim();
    if (!trimmed || trimmed.length < 4) {
      continue;
    }
    out = out.split(trimmed).join('***');
  }
  return out;
}

/**
 * Returns a copy of `env` with model keys, GitHub tokens, and any matching
 * secret values removed so subprocesses (e.g. `bash`) cannot read them.
 */
export function sanitizeEnv(
  env: Record<string, string | undefined>,
  secretValues: readonly (string | undefined | null)[] = [],
): Record<string, string> {
  const cleanSecrets = secretValues
    .map((s) => s?.trim())
    .filter((s): s is string => Boolean(s && s.length >= 4));

  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (SENSITIVE_ENV_KEYS.has(upper)) continue;
    if (SENSITIVE_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))) continue;
    if (cleanSecrets.some((sec) => value.includes(sec))) continue;
    out[key] = value;
  }
  return out;
}

export interface CommandCheckResult {
  allowed: boolean;
  reason?: string;
}

const DENY_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  {
    pattern: /\brm\s+(?:-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\s+\/(?:\s|$|\*)/i,
    reason: 'Destructive root filesystem deletion is blocked.',
  },
  {
    pattern: /\b(?:curl|wget)\b[^|;\n]*\|\s*(?:sh|bash|zsh)\b/i,
    reason: 'Piping remote scripts directly into a shell is blocked.',
  },
  {
    pattern: /(?:^|[;&|\n]\s*)(?:env|printenv|export\s+-p|set)\s*(?:$|[;&|\n>])/i,
    reason: 'Environment dump commands are blocked.',
  },
  {
    pattern: /(?:~|\$HOME|\/root|\/home\/[^/\s]+)\/\.ssh\b/i,
    reason: 'Access to ~/.ssh is blocked.',
  },
  {
    pattern: /\/proc\/[^/\s]+\/environ\b/i,
    reason: 'Reading /proc/*/environ is blocked.',
  },
  {
    pattern: /\b(?:CALLISTO_MODEL_KEY|GITHUB_TOKEN|GH_TOKEN)\b/,
    reason: 'Referencing runner secrets in bash commands is blocked.',
  },
];

/**
 * Defense-in-depth deny-list for bash commands.
 * NOTE: This is NOT a security sandbox — subprocesses still run inside the
 * GitHub Actions runner VM with sanitized environment variables.
 */
export function checkBashCommandAllowed(command: string): CommandCheckResult {
  const trimmed = command.trim();
  if (!trimmed) {
    return { allowed: false, reason: 'Command cannot be empty.' };
  }
  for (const rule of DENY_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { allowed: false, reason: rule.reason };
    }
  }
  return { allowed: true };
}
