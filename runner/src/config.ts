export type RunnerMode = 'plan' | 'build';
export type RunnerProvider =
  | 'openrouter'
  | 'groq'
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'custom';

export interface RunnerConfig {
  task: string;
  mode: RunnerMode;
  provider: RunnerProvider;
  model: string;
  baseUrl?: string;
  maxSteps: number;
  modelKey: string;
  githubToken: string;
  repository: string;
  workspaceDir: string;
}

function readInput(env: NodeJS.ProcessEnv, ...names: string[]): string {
  for (const name of names) {
    const val = env[name];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RunnerConfig {
  const task = readInput(env, 'INPUT_TASK', 'CALLISTO_TASK');
  if (!task) {
    throw new Error('Missing required input: task');
  }

  const rawMode = readInput(env, 'INPUT_MODE', 'CALLISTO_MODE').toLowerCase() || 'build';
  if (rawMode !== 'plan' && rawMode !== 'build') {
    throw new Error(`Invalid mode "${rawMode}". Expected "plan" or "build".`);
  }

  const rawProvider = (
    readInput(env, 'INPUT_PROVIDER', 'CALLISTO_PROVIDER') || 'openrouter'
  ).toLowerCase();
  const allowedProviders: readonly string[] = [
    'openrouter',
    'groq',
    'openai',
    'gemini',
    'anthropic',
    'custom',
  ];
  if (!allowedProviders.includes(rawProvider)) {
    throw new Error(`Unsupported provider "${rawProvider}".`);
  }

  const provider = rawProvider as RunnerProvider;
  const model = readInput(env, 'INPUT_MODEL', 'CALLISTO_MODEL');
  if (!model) {
    throw new Error('Missing required input: model');
  }

  const baseUrl = readInput(env, 'INPUT_BASE_URL', 'CALLISTO_BASE_URL') || undefined;

  const rawMaxSteps = readInput(env, 'INPUT_MAX_STEPS', 'CALLISTO_MAX_STEPS');
  const parsedMaxSteps = rawMaxSteps ? Number.parseInt(rawMaxSteps, 10) : 25;
  const maxSteps =
    Number.isFinite(parsedMaxSteps) && parsedMaxSteps > 0
      ? Math.min(parsedMaxSteps, 100)
      : 25;

  const modelKey = readInput(env, 'CALLISTO_MODEL_KEY');
  if (!modelKey) {
    throw new Error('Missing required secret env var: CALLISTO_MODEL_KEY');
  }

  const githubToken = readInput(env, 'GITHUB_TOKEN', 'GH_TOKEN');
  const repository = readInput(env, 'GITHUB_REPOSITORY');
  const workspaceDir = readInput(env, 'GITHUB_WORKSPACE') || process.cwd();

  return {
    task,
    mode: rawMode,
    provider,
    model,
    baseUrl,
    maxSteps,
    modelKey,
    githubToken,
    repository,
    workspaceDir,
  };
}
