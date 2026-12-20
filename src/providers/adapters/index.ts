import type { SseMessage } from '../sse';
import type {
  ProviderId,
  ProviderRequestConfig,
  StreamEvent,
  StreamRequestSpec,
} from '../types';
import { buildAnthropicRequest, parseAnthropicSseEvent } from './anthropic';
import { buildGeminiRequest, parseGeminiSseEvent } from './gemini';
import {
  buildOpenAiCompatRequest,
  parseOpenAiCompatSseEvent,
} from './openaiCompat';

export interface ProviderAdapter {
  buildRequest: (config: ProviderRequestConfig) => StreamRequestSpec;
  parseSseEvent: (message: SseMessage) => StreamEvent[];
}

const openAiCompatAdapter: ProviderAdapter = {
  buildRequest: buildOpenAiCompatRequest,
  parseSseEvent: parseOpenAiCompatSseEvent,
};

const geminiAdapter: ProviderAdapter = {
  buildRequest: buildGeminiRequest,
  parseSseEvent: parseGeminiSseEvent,
};

const anthropicAdapter: ProviderAdapter = {
  buildRequest: buildAnthropicRequest,
  parseSseEvent: parseAnthropicSseEvent,
};

export function getProviderAdapter(provider: ProviderId): ProviderAdapter {
  switch (provider) {
    case 'gemini':
      return geminiAdapter;
    case 'anthropic':
      return anthropicAdapter;
    case 'openrouter':
    case 'groq':
    case 'openai':
    case 'custom':
      return openAiCompatAdapter;
  }
}

export {
  buildAnthropicRequest,
  buildGeminiRequest,
  buildOpenAiCompatRequest,
  parseAnthropicSseEvent,
  parseGeminiSseEvent,
  parseOpenAiCompatSseEvent,
};
