import type { ProviderId } from '@/storage';

export type { ProviderId };

export type ChatMessageRole = 'user' | 'assistant' | 'system' | 'tool';

export interface ToolCallRecordLite {
  id: string;
  name: string;
  arguments: string;
}

export interface ChatMessageInput {
  role: ChatMessageRole;
  content: string;
  name?: string;
  toolCallId?: string;
  toolCalls?: ToolCallRecordLite[];
}

export interface ToolCallDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  argumentsDelta: string;
}

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estCostUsd?: number;
}

export type StreamEvent =
  | { type: 'token'; delta: string }
  | { type: 'tool_call'; delta: ToolCallDelta }
  | { type: 'usage'; usage: TokenUsage }
  | {
      type: 'status';
      status: 'retrying' | 'fallback';
      message: string;
      attempt?: number;
      provider?: ProviderId;
      model?: string;
    }
  | { type: 'done'; finishReason?: string }
  | {
      type: 'error';
      message: string;
      statusCode?: number;
      retryable?: boolean;
      aborted?: boolean;
    };

export interface ProviderDefaults {
  id: ProviderId;
  displayName: string;
  baseUrl: string;
  defaultModel: string;
  requiresApiKey: boolean;
}

export const PROVIDER_DEFAULTS: Record<ProviderId, ProviderDefaults> = {
  openrouter: {
    id: 'openrouter',
    displayName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat:free',
    requiresApiKey: true,
  },
  gemini: {
    id: 'gemini',
    displayName: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    requiresApiKey: true,
  },
  groq: {
    id: 'groq',
    displayName: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresApiKey: true,
  },
  openai: {
    id: 'openai',
    displayName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresApiKey: true,
  },
  anthropic: {
    id: 'anthropic',
    displayName: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    requiresApiKey: true,
  },
  custom: {
    id: 'custom',
    displayName: 'Custom',
    baseUrl: '',
    defaultModel: 'gpt-4o-mini',
    requiresApiKey: false,
  },
};

export interface ProviderRequestConfig {
  provider: ProviderId;
  model: string;
  baseUrl?: string;
  apiKey: string | null;
  messages: ChatMessageInput[];
  tools?: ToolCallDefinition[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface StreamRequestSpec {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export interface CompletedToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface StreamResult {
  content: string;
  toolCalls: CompletedToolCall[];
  usage: TokenUsage;
  provider: ProviderId;
  model: string;
  latencyMs: number;
  finishReason?: string;
  aborted: boolean;
  usedFallback: boolean;
}

export interface ProviderConnectionTestResult {
  ok: boolean;
  provider: ProviderId;
  model: string;
  latencyMs: number;
  message: string;
}
