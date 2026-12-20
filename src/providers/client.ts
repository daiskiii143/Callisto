import { getSecret, settingsRepo } from '@/storage';

import { getProviderAdapter } from './adapters';
import {
  AUTO_FREE_MODEL_ID,
  resolveOpenRouterAutoCandidates,
} from './models';
import { ProviderHttpError, postSseStream } from './sse';
import {
  PROVIDER_DEFAULTS,
  type ChatMessageInput,
  type CompletedToolCall,
  type ProviderConnectionTestResult,
  type ProviderId,
  type StreamEvent,
  type StreamResult,
  type TokenUsage,
  type ToolCallDefinition,
} from './types';

export interface StreamChatOptions {
  messages: ChatMessageInput[];
  tools?: ToolCallDefinition[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Optional explicit overrides (defaults come from SQLite routing config). */
  provider?: ProviderId;
  model?: string;
  baseUrl?: string;
  /** Disable cross-provider fallback routing when testing a specific provider. */
  disableFallback?: boolean;
  /** Disable auto free-model cycling when testing an exact model ID. */
  disableAutoCandidates?: boolean;
  /** Maximum retries per target provider on transient 429/5xx/network errors. */
  maxRetries?: number;
  /** Request timeout per attempt in milliseconds. */
  timeoutMs?: number;
  onEvent?: (event: StreamEvent) => void;
}

interface ResolvedTarget {
  provider: ProviderId;
  model: string;
  baseUrl: string;
  isFallback: boolean;
  isAutoCandidate?: boolean;
}

const DEFAULT_MAX_RETRIES = 2;
const BASE_BACKOFF_MS = 450;
const MAX_BACKOFF_MS = 6000;

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    signal?.addEventListener('abort', onAbort);
  });
}

function computeBackoffMs(attempt: number): number {
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, attempt));
  const jitter = Math.random() * 0.3 * exp;
  return Math.round(exp + jitter);
}

function mergeUsage(base: TokenUsage, incoming: TokenUsage): TokenUsage {
  const inputTokens = incoming.inputTokens ?? base.inputTokens;
  const outputTokens = incoming.outputTokens ?? base.outputTokens;
  const totalTokens =
    incoming.totalTokens ??
    (inputTokens !== undefined && outputTokens !== undefined
      ? inputTokens + outputTokens
      : base.totalTokens);
  const estCostUsd = incoming.estCostUsd ?? base.estCostUsd;

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(estCostUsd !== undefined ? { estCostUsd } : {}),
  };
}

function canSwitchToFallback(error: unknown, isAutoCandidate = false): boolean {
  if (error instanceof ProviderHttpError) {
    if (error.isAborted) {
      return false;
    }
    if (
      error.retryable ||
      error.status === 404 ||
      error.status === 429 ||
      error.status === 503
    ) {
      return true;
    }
    if (isAutoCandidate) {
      if (
        error.status === 400 ||
        error.status === 402 ||
        error.status === 500 ||
        error.status === 502 ||
        error.status === 504 ||
        error.isTimeout ||
        error.isNetworkError
      ) {
        return true;
      }
      if (
        /rate.?limit|no endpoints|temporarily|unavailable|overloaded|not found|deprecated|capacity|credit/i.test(
          error.message,
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

async function runSingleAttempt(
  target: ResolvedTarget,
  apiKey: string | null,
  options: StreamChatOptions,
  state: {
    content: string;
    toolMap: Map<number, CompletedToolCall>;
    usage: TokenUsage;
    finishReason?: string;
  },
): Promise<void> {
  const adapter = getProviderAdapter(target.provider);
  const spec = adapter.buildRequest({
    provider: target.provider,
    model: target.model,
    baseUrl: target.baseUrl,
    apiKey,
    messages: options.messages,
    tools: options.tools,
    systemPrompt: options.systemPrompt,
    temperature: options.temperature,
    maxTokens: options.maxTokens,
    signal: options.signal,
  });

  let streamError: string | null = null;
  let emittedDone = false;

  await postSseStream({
    url: spec.url,
    headers: spec.headers,
    body: spec.body,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    onMessage(sseMsg) {
      const normalized = adapter.parseSseEvent(sseMsg);
      for (const evt of normalized) {
        if (evt.type === 'token') {
          state.content += evt.delta;
          options.onEvent?.(evt);
        } else if (evt.type === 'tool_call') {
          const existing = state.toolMap.get(evt.delta.index) ?? {
            id: evt.delta.id ?? `call_${evt.delta.index}`,
            name: evt.delta.name ?? '',
            arguments: '',
          };
          if (evt.delta.id) {
            existing.id = evt.delta.id;
          }
          if (evt.delta.name) {
            existing.name = evt.delta.name;
          }
          existing.arguments += evt.delta.argumentsDelta;
          state.toolMap.set(evt.delta.index, existing);
          options.onEvent?.(evt);
        } else if (evt.type === 'usage') {
          state.usage = mergeUsage(state.usage, evt.usage);
          options.onEvent?.(evt);
        } else if (evt.type === 'done') {
          if (evt.finishReason) {
            state.finishReason = evt.finishReason;
          }
          if (!emittedDone) {
            emittedDone = true;
            options.onEvent?.(evt);
          }
        } else if (evt.type === 'error') {
          streamError = evt.message;
        }
      }
    },
  });

  if (streamError) {
    throw new ProviderHttpError(streamError, { retryable: false });
  }
}

const MAX_AUTO_FREE_CANDIDATES = 4;

async function expandProviderTargets(
  provider: ProviderId,
  model: string,
  baseUrl: string,
  isFallback: boolean,
  disableAutoCandidates: boolean,
  requireTools: boolean,
): Promise<ResolvedTarget[]> {
  const isOpenRouterAuto =
    provider === 'openrouter' &&
    (!model || model === AUTO_FREE_MODEL_ID);

  if (isOpenRouterAuto && !disableAutoCandidates) {
    const apiKey = await getSecret('openrouter');
    const candidates = (
      await resolveOpenRouterAutoCandidates(apiKey, {
        requireTools,
      })
    ).slice(0, MAX_AUTO_FREE_CANDIDATES);
    return candidates.map((candidateId, index) => ({
      provider,
      model: candidateId,
      baseUrl,
      isFallback: isFallback || index > 0,
      isAutoCandidate: true,
    }));
  }

  return [
    {
      provider,
      model: model || PROVIDER_DEFAULTS[provider].defaultModel,
      baseUrl,
      isFallback,
      isAutoCandidate: false,
    },
  ];
}

async function resolveTargets(options: StreamChatOptions): Promise<ResolvedTarget[]> {
  const routing = await settingsRepo.getModelRoutingConfig();
  const primaryProvider = options.provider ?? routing.activeProvider;
  const primaryModel =
    options.model?.trim() ||
    (options.provider ? PROVIDER_DEFAULTS[primaryProvider].defaultModel : routing.activeModel.trim()) ||
    PROVIDER_DEFAULTS[primaryProvider].defaultModel;
  const primaryBaseUrl =
    options.baseUrl?.trim() ||
    (primaryProvider === 'custom'
      ? routing.customBaseUrl.trim()
      : PROVIDER_DEFAULTS[primaryProvider].baseUrl);

  const requireTools = Boolean(options.tools && options.tools.length > 0);
  const targets = await expandProviderTargets(
    primaryProvider,
    primaryModel,
    primaryBaseUrl,
    false,
    Boolean(options.disableAutoCandidates),
    requireTools,
  );

  if (!options.disableFallback && routing.fallbackProvider) {
    const fbProvider = routing.fallbackProvider;
    const fbModel =
      routing.fallbackModel.trim() || PROVIDER_DEFAULTS[fbProvider].defaultModel;
    const fbBaseUrl =
      fbProvider === 'custom'
        ? routing.customBaseUrl.trim()
        : PROVIDER_DEFAULTS[fbProvider].baseUrl;

    const fbTargets = await expandProviderTargets(
      fbProvider,
      fbModel,
      fbBaseUrl,
      true,
      Boolean(options.disableAutoCandidates),
      requireTools,
    );

    const existingKeys = new Set(targets.map((t) => `${t.provider}::${t.model}`));
    for (const fb of fbTargets) {
      const key = `${fb.provider}::${fb.model}`;
      if (!existingKeys.has(key)) {
        existingKeys.add(key);
        targets.push(fb);
      }
    }
  }

  return targets;
}

/**
 * Streams a chat completion using the active SQLite routing config and
 * encrypted vault keys, with jittered exponential backoff and fallback routing.
 */
export async function streamChatCompletion(
  options: StreamChatOptions,
): Promise<StreamResult> {
  const startedAt = Date.now();
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const targets = await resolveTargets(options);

  let lastError: Error | null = null;
  let usedFallback = false;

  for (let tIdx = 0; tIdx < targets.length; tIdx += 1) {
    const target = targets[tIdx];
    if (!target) {
      continue;
    }
    const defaults = PROVIDER_DEFAULTS[target.provider];
    const apiKey = await getSecret(target.provider);

    if (defaults.requiresApiKey && !apiKey) {
      const missingErr = new Error(
        `No API key configured for ${defaults.displayName}. Add one in Control Hub.`,
      );
      lastError = missingErr;
      const nextTarget = targets[tIdx + 1];
      if (nextTarget) {
        options.onEvent?.({
          type: 'status',
          status: 'fallback',
          message: `${defaults.displayName} key missing — switching to ${PROVIDER_DEFAULTS[nextTarget.provider].displayName}`,
          provider: nextTarget.provider,
          model: nextTarget.model,
        });
        continue;
      }
      options.onEvent?.({
        type: 'error',
        message: missingErr.message,
        retryable: false,
      });
      throw missingErr;
    }

    if (target.provider === 'custom' && !target.baseUrl.trim()) {
      const urlErr = new Error(
        'Custom provider Base URL is missing. Set it in Control Hub.',
      );
      lastError = urlErr;
      const nextTarget = targets[tIdx + 1];
      if (nextTarget) {
        options.onEvent?.({
          type: 'status',
          status: 'fallback',
          message: `Custom Base URL missing — switching to ${PROVIDER_DEFAULTS[nextTarget.provider].displayName}`,
          provider: nextTarget.provider,
          model: nextTarget.model,
        });
        continue;
      }
      options.onEvent?.({
        type: 'error',
        message: urlErr.message,
        retryable: false,
      });
      throw urlErr;
    }

    if (target.isFallback) {
      usedFallback = true;
    }

    const effectiveRetries = target.isAutoCandidate
      ? Math.min(maxRetries, 1)
      : maxRetries;

    for (let attempt = 0; attempt <= effectiveRetries; attempt += 1) {
      const state = {
        content: '',
        toolMap: new Map<number, CompletedToolCall>(),
        usage: {} as TokenUsage,
        finishReason: undefined as string | undefined,
      };

      try {
        await runSingleAttempt(target, apiKey, options, state);
        return {
          content: state.content,
          toolCalls: Array.from(state.toolMap.values()),
          usage: state.usage,
          provider: target.provider,
          model: target.model,
          latencyMs: Date.now() - startedAt,
          finishReason: state.finishReason,
          aborted: false,
          usedFallback,
        };
      } catch (error) {
        if (
          (error instanceof ProviderHttpError && error.isAborted) ||
          options.signal?.aborted
        ) {
          return {
            content: state.content,
            toolCalls: Array.from(state.toolMap.values()),
            usage: state.usage,
            provider: target.provider,
            model: target.model,
            latencyMs: Date.now() - startedAt,
            finishReason: 'aborted',
            aborted: true,
            usedFallback,
          };
        }

        const errObj =
          error instanceof Error ? error : new Error('Unknown streaming error.');
        lastError = errObj;

        const isRetryable =
          error instanceof ProviderHttpError ? error.retryable : false;

        // If an auto free candidate fails with rate-limit/404/unavailable, hop to the next free model fast.
        const nextTarget = targets[tIdx + 1];
        if (
          nextTarget &&
          state.content.length === 0 &&
          target.isAutoCandidate &&
          canSwitchToFallback(error, true)
        ) {
          const totalAuto = targets.filter((t) => t.isAutoCandidate).length;
          const nextIdx = tIdx + 2;
          options.onEvent?.({
            type: 'status',
            status: 'fallback',
            message: nextTarget.isAutoCandidate
              ? `Trying free model ${nextIdx}/${totalAuto}`
              : `Switching to ${nextTarget.model}`,
            provider: nextTarget.provider,
            model: nextTarget.model,
          });
          break;
        }

        // Only retry if no content was emitted yet so tokens are never duplicated.
        if (isRetryable && attempt < effectiveRetries && state.content.length === 0) {
          const waitMs = computeBackoffMs(attempt);
          options.onEvent?.({
            type: 'status',
            status: 'retrying',
            message: `${defaults.displayName} busy — retrying (${attempt + 1}/${effectiveRetries})`,
            attempt: attempt + 1,
            provider: target.provider,
            model: target.model,
          });
          await sleepWithAbort(waitMs, options.signal);
          if (options.signal?.aborted) {
            return {
              content: '',
              toolCalls: [],
              usage: {},
              provider: target.provider,
              model: target.model,
              latencyMs: Date.now() - startedAt,
              finishReason: 'aborted',
              aborted: true,
              usedFallback,
            };
          }
          continue;
        }

        // Switch to fallback only before tokens were emitted to avoid garbled merges.
        if (nextTarget && state.content.length === 0 && canSwitchToFallback(error, target.isAutoCandidate)) {
          options.onEvent?.({
            type: 'status',
            status: 'fallback',
            message: `Switching to ${PROVIDER_DEFAULTS[nextTarget.provider].displayName} (${nextTarget.model})`,
            provider: nextTarget.provider,
            model: nextTarget.model,
          });
          break;
        }

        options.onEvent?.({
          type: 'error',
          message: errObj.message,
          statusCode:
            error instanceof ProviderHttpError ? error.status : undefined,
          retryable: isRetryable,
        });
        throw errObj;
      }
    }
  }

  const finalErr = lastError ?? new Error('All configured providers failed.');
  options.onEvent?.({ type: 'error', message: finalErr.message });
  throw finalErr;
}

/**
 * Verifies a provider key and endpoint using a minimal streaming ping.
 */
export async function testProviderConnection(
  provider: ProviderId,
  options?: { model?: string; baseUrl?: string; signal?: AbortSignal },
): Promise<ProviderConnectionTestResult> {
  const startedAt = Date.now();
  const model =
    options?.model?.trim() || PROVIDER_DEFAULTS[provider].defaultModel;

  try {
    const result = await streamChatCompletion({
      provider,
      model,
      baseUrl: options?.baseUrl,
      disableFallback: true,
      maxRetries: 0,
      maxTokens: 8,
      timeoutMs: 15_000,
      signal: options?.signal,
      messages: [{ role: 'user', content: 'Reply with: ok' }],
    });
    return {
      ok: true,
      provider,
      model: result.model,
      latencyMs: Date.now() - startedAt,
      message: result.content.trim()
        ? `Connected (${Date.now() - startedAt}ms)`
        : 'Connected',
    };
  } catch (error) {
    return {
      ok: false,
      provider,
      model,
      latencyMs: Date.now() - startedAt,
      message: error instanceof Error ? error.message : 'Connection failed.',
    };
  }
}
