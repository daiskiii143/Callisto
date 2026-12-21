import { settingsRepo, type ProviderId } from '@/storage';

export const AUTO_FREE_MODEL_ID = 'auto:free';
export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
const MODELS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const FETCH_TIMEOUT_MS = 12_000;
const MAX_AUTO_CANDIDATES = 6;

export interface ModelOption {
  id: string;
  label: string;
  provider: ProviderId;
  isFree?: boolean;
  supportsTools?: boolean;
  /** False only when the catalog explicitly guarantees zero data retention / no training. */
  allowsTraining?: boolean;
  contextLength?: number;
  description?: string;
}

export interface CachedProviderModels {
  updatedAt: number;
  models: ModelOption[];
}

export type CachedModelsMap = Partial<Record<ProviderId, CachedProviderModels>>;

export const AUTO_FREE_OPTION: ModelOption = {
  id: AUTO_FREE_MODEL_ID,
  label: 'Auto (Best Free)',
  provider: 'openrouter',
  isFree: true,
  description: 'Automatically picks the best available free model with fallback',
};

/**
 * Curated fallback free OpenRouter models used only before the first live fetch
 * succeeds or when the device is offline.
 */
export const FALLBACK_OPENROUTER_FREE_MODELS: readonly ModelOption[] = [
  {
    id: 'openrouter/free',
    label: 'OpenRouter Free Router',
    provider: 'openrouter',
    isFree: true,
    contextLength: 200_000,
    description: 'Managed zero-cost router',
  },
  {
    id: 'google/gemma-4-31b-it:free',
    label: 'Gemma 4 31B',
    provider: 'openrouter',
    isFree: true,
    contextLength: 262_144,
  },
  {
    id: 'z-ai/glm-5.3:free',
    label: 'GLM 5.3',
    provider: 'openrouter',
    isFree: true,
    contextLength: 1_048_576,
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    label: 'Nemotron 3 Ultra 550B',
    provider: 'openrouter',
    isFree: true,
    contextLength: 1_000_000,
  },
  {
    id: 'google/gemma-4-26b-a4b-it:free',
    label: 'Gemma 4 26B A4B',
    provider: 'openrouter',
    isFree: true,
    contextLength: 262_144,
  },
  {
    id: 'prime-intellect/intellect-4:free',
    label: 'Intellect 4',
    provider: 'openrouter',
    isFree: true,
    contextLength: 1_048_576,
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    label: 'Nemotron 3.5 Lightning',
    provider: 'openrouter',
    isFree: true,
    contextLength: 1_000_000,
  },
];

export const CURATED_MODELS: Record<ProviderId, readonly ModelOption[]> = {
  openrouter: [AUTO_FREE_OPTION, ...FALLBACK_OPENROUTER_FREE_MODELS],
  gemini: [
    {
      id: 'gemini-2.5-flash',
      label: 'Gemini 2.5 Flash',
      provider: 'gemini',
      description: 'Fast everyday coding and chat',
    },
    {
      id: 'gemini-2.5-pro',
      label: 'Gemini 2.5 Pro',
      provider: 'gemini',
      description: 'Deep reasoning and architecture',
    },
    {
      id: 'gemini-2.0-flash',
      label: 'Gemini 2.0 Flash',
      provider: 'gemini',
      description: 'Low-latency multimodal',
    },
    {
      id: 'gemini-2.0-flash-lite',
      label: 'Gemini 2.0 Flash Lite',
      provider: 'gemini',
      description: 'Lightweight and fast',
    },
  ],
  groq: [
    {
      id: 'llama-3.3-70b-versatile',
      label: 'Llama 3.3 70B',
      provider: 'groq',
      description: 'Strong general coding model',
    },
    {
      id: 'meta-llama/llama-4-scout-17b-16e-instruct',
      label: 'Llama 4 Scout 17B',
      provider: 'groq',
      description: 'Fast instruction following',
    },
    {
      id: 'qwen/qwen3-32b',
      label: 'Qwen 3 32B',
      provider: 'groq',
      description: 'Balanced reasoning and code',
    },
    {
      id: 'deepseek-r1-distill-llama-70b',
      label: 'DeepSeek R1 70B',
      provider: 'groq',
      description: 'Step-by-step reasoning',
    },
    {
      id: 'llama-3.1-8b-instant',
      label: 'Llama 3.1 8B Instant',
      provider: 'groq',
      description: 'Ultra-fast responses',
    },
  ],
  openai: [
    {
      id: 'gpt-4.1-mini',
      label: 'GPT-4.1 Mini',
      provider: 'openai',
      description: 'Fast and capable coding model',
    },
    {
      id: 'gpt-4.1',
      label: 'GPT-4.1',
      provider: 'openai',
      description: 'Flagship coding and reasoning',
    },
    {
      id: 'gpt-4o-mini',
      label: 'GPT-4o Mini',
      provider: 'openai',
      description: 'Affordable everyday model',
    },
    {
      id: 'gpt-4o',
      label: 'GPT-4o',
      provider: 'openai',
      description: 'Balanced multimodal flagship',
    },
    {
      id: 'o4-mini',
      label: 'o4-mini',
      provider: 'openai',
      description: 'Compact reasoning model',
    },
  ],
  anthropic: [
    {
      id: 'claude-sonnet-4-20250514',
      label: 'Claude Sonnet 4',
      provider: 'anthropic',
      description: 'Balanced coding and prose',
    },
    {
      id: 'claude-3-7-sonnet-20250219',
      label: 'Claude 3.7 Sonnet',
      provider: 'anthropic',
      description: 'Strong multi-step coding',
    },
    {
      id: 'claude-3-5-haiku-20241022',
      label: 'Claude 3.5 Haiku',
      provider: 'anthropic',
      description: 'Fast lightweight responses',
    },
  ],
  custom: [],
};

interface OpenRouterRawModel {
  id?: unknown;
  name?: unknown;
  context_length?: unknown;
  supported_parameters?: unknown;
  pricing?: {
    prompt?: unknown;
    completion?: unknown;
  };
  architecture?: {
    output_modalities?: unknown;
    modality?: unknown;
  };
}

function isZeroPrice(value: unknown): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  const str = String(value).trim();
  if (!str) {
    return false;
  }
  const num = Number(str);
  return Number.isFinite(num) && num === 0;
}

function isExcludedNonChatModel(raw: OpenRouterRawModel, id: string): boolean {
  if (/lyria|tts|whisper|embed|rerank|moderation|imagen|flux|veo/i.test(id)) {
    return true;
  }
  const outMods = raw.architecture?.output_modalities;
  if (Array.isArray(outMods) && outMods.length > 0) {
    const normalized = outMods.map((m) => String(m).toLowerCase());
    if (!normalized.includes('text')) {
      return true;
    }
    if (normalized.includes('audio') && !id.endsWith(':free')) {
      return true;
    }
  }
  return false;
}

function cleanOpenRouterLabel(rawName: unknown, id: string): string {
  const base =
    typeof rawName === 'string' && rawName.trim()
      ? rawName.trim()
      : id.split('/').pop() ?? id;
  return base
    .replace(/^[^:]+:\s*/, '')
    .replace(/\s*\(free\)\s*$/i, '')
    .replace(/:free$/i, '')
    .trim() || id;
}

function scoreFreeModel(model: ModelOption): number {
  const id = model.id.toLowerCase();
  if (id === 'openrouter/free') return 100;
  let score = 0;
  if (/coder|code/.test(id)) score += 35;
  if (/deepseek/.test(id)) score += 30;
  if (/qwen/.test(id)) score += 28;
  if (/gemma-4-31b|glm-5|ultra-550b/.test(id)) score += 26;
  if (/gemma-4|llama-4|llama-3\.3|nemotron-3/.test(id)) score += 22;
  if (/mistral|intellect|glm/.test(id)) score += 16;
  if (/lightning|fast/.test(id)) score += 8;
  if (/1\.7b|1b|2b|3b/.test(id)) score -= 12;
  if (id.startsWith('~')) score -= 15;
  if (model.contextLength && model.contextLength >= 200_000) score += 8;
  if (model.contextLength && model.contextLength >= 1_000_000) score += 4;
  return score;
}

export function formatContextLength(contextLength?: number): string | null {
  if (!contextLength || !Number.isFinite(contextLength) || contextLength <= 0) {
    return null;
  }
  if (contextLength >= 1_000_000) {
    const m = contextLength / 1_000_000;
    return `${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
  }
  return `${Math.round(contextLength / 1000)}k`;
}

export function getStaticModels(provider: ProviderId): ModelOption[] {
  return [...CURATED_MODELS[provider]];
}

export function getModelShortLabel(
  provider: ProviderId,
  modelId: string,
  availableModels?: readonly ModelOption[],
): string {
  const trimmed = modelId.trim();
  if (!trimmed || (provider === 'openrouter' && trimmed === AUTO_FREE_MODEL_ID)) {
    return 'Auto · Free';
  }
  const match =
    availableModels?.find((m) => m.id === trimmed) ??
    CURATED_MODELS[provider].find((m) => m.id === trimmed);
  if (match) {
    return match.label;
  }
  const tail = trimmed.split('/').pop() ?? trimmed;
  return tail.replace(/:free$/i, '');
}

async function readCachedModelsMap(): Promise<CachedModelsMap> {
  try {
    const raw = await settingsRepo.getSetting('cachedModels');
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as CachedModelsMap;
  } catch {
    return {};
  }
}

async function writeCachedModelsEntry(
  provider: ProviderId,
  models: ModelOption[],
): Promise<CachedProviderModels> {
  const map = await readCachedModelsMap();
  const entry: CachedProviderModels = {
    updatedAt: Date.now(),
    models,
  };
  map[provider] = entry;
  await settingsRepo.setSetting('cachedModels', JSON.stringify(map));
  return entry;
}

export async function getCachedModels(
  provider: ProviderId,
): Promise<{ models: ModelOption[]; updatedAt: number | null }> {
  if (provider !== 'openrouter') {
    return { models: getStaticModels(provider), updatedAt: null };
  }
  const map = await readCachedModelsMap();
  const entry = map.openrouter;
  if (entry && Array.isArray(entry.models) && entry.models.length > 0) {
    const hasAuto = entry.models.some((m) => m.id === AUTO_FREE_MODEL_ID);
    return {
      models: hasAuto ? entry.models : [AUTO_FREE_OPTION, ...entry.models],
      updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : null,
    };
  }
  return { models: getStaticModels('openrouter'), updatedAt: null };
}

/**
 * Fetches live free chat/coding models from OpenRouter's public models endpoint
 * (optionally authenticated with the user's API key) and caches them in SQLite.
 */
export async function fetchOpenRouterFreeModels(
  apiKey?: string | null,
  signal?: AbortSignal,
): Promise<ModelOption[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort);

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    const trimmedKey = apiKey?.trim();
    if (trimmedKey) {
      headers.Authorization = `Bearer ${trimmedKey}`;
    }

    const response = await fetch(OPENROUTER_MODELS_URL, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`OpenRouter returned HTTP ${response.status}`);
    }

    const payload = (await response.json()) as { data?: unknown };
    const rows = Array.isArray(payload?.data)
      ? (payload.data as OpenRouterRawModel[])
      : [];

    const seen = new Set<string>();
    const freeModels: ModelOption[] = [];

    for (const row of rows) {
      const id = typeof row.id === 'string' ? row.id.trim() : '';
      if (!id || seen.has(id) || id === AUTO_FREE_MODEL_ID) {
        continue;
      }
      const isFreeByPricing =
        isZeroPrice(row.pricing?.prompt) && isZeroPrice(row.pricing?.completion);
      const isFreeBySuffix = id.endsWith(':free');
      if (!isFreeByPricing && !isFreeBySuffix) {
        continue;
      }
      if (isExcludedNonChatModel(row, id)) {
        continue;
      }
      // Skip `~` alias rows if they duplicate another canonical entry.
      if (id.startsWith('~')) {
        continue;
      }

      seen.add(id);
      const ctx =
        typeof row.context_length === 'number' && row.context_length > 0
          ? row.context_length
          : undefined;
      const supportsTools = Array.isArray(row.supported_parameters)
        ? row.supported_parameters.some(
            (param) => typeof param === 'string' && param.toLowerCase() === 'tools',
          )
        : undefined;
      freeModels.push({
        id,
        label: cleanOpenRouterLabel(row.name, id),
        provider: 'openrouter',
        isFree: true,
        supportsTools,
        contextLength: ctx,
      });
    }

    freeModels.sort((a, b) => scoreFreeModel(b) - scoreFreeModel(a));

    const result =
      freeModels.length > 0
        ? [AUTO_FREE_OPTION, ...freeModels]
        : getStaticModels('openrouter');

    await writeCachedModelsEntry('openrouter', result);
    return result;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

export async function refreshProviderModels(
  provider: ProviderId,
  apiKey?: string | null,
  signal?: AbortSignal,
): Promise<{
  models: ModelOption[];
  updatedAt: number | null;
  fromCache: boolean;
  error?: string;
}> {
  if (provider !== 'openrouter') {
    return {
      models: getStaticModels(provider),
      updatedAt: null,
      fromCache: false,
    };
  }

  try {
    const fresh = await fetchOpenRouterFreeModels(apiKey, signal);
    return {
      models: fresh,
      updatedAt: Date.now(),
      fromCache: false,
    };
  } catch (error) {
    const cached = await getCachedModels('openrouter');
    return {
      models: cached.models,
      updatedAt: cached.updatedAt,
      fromCache: true,
      error:
        error instanceof Error
          ? error.message
          : 'Could not refresh free models.',
    };
  }
}

/**
 * Resolves ordered OpenRouter free model candidates when `auto:free` is selected,
 * using the SQLite cache first and refreshing in the background when stale.
 */
export async function resolveOpenRouterAutoCandidates(
  apiKey?: string | null,
  options?: { requireTools?: boolean },
): Promise<string[]> {
  const requireTools = Boolean(options?.requireTools);
  const cached = await getCachedModels('openrouter');
  let pool = cached.models.filter((m) => m.id !== AUTO_FREE_MODEL_ID);

  const missingToolsMetadata =
    requireTools && pool.length > 0 && pool.every((m) => m.supportsTools === undefined);
  const isStale =
    cached.updatedAt === null ||
    Date.now() - cached.updatedAt > MODELS_CACHE_TTL_MS ||
    missingToolsMetadata;

  if (isStale) {
    try {
      const fresh = await fetchOpenRouterFreeModels(apiKey);
      const freshPool = fresh.filter((m) => m.id !== AUTO_FREE_MODEL_ID);
      if (freshPool.length > 0) {
        pool = freshPool;
      }
    } catch {
      // Fall back to cached or curated free list offline.
    }
  }

  if (pool.length === 0) {
    pool = [...FALLBACK_OPENROUTER_FREE_MODELS];
  }

  if (requireTools) {
    const toolCapable = pool.filter((m) => m.supportsTools === true);
    if (toolCapable.length > 0) {
      pool = toolCapable;
    }
  }

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const item of pool) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      orderedIds.push(item.id);
    }
    if (orderedIds.length >= MAX_AUTO_CANDIDATES) {
      break;
    }
  }

  return orderedIds;
}
