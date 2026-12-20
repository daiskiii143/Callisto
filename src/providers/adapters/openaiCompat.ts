import type { SseMessage } from '../sse';
import {
  PROVIDER_DEFAULTS,
  type ChatMessageInput,
  type ProviderRequestConfig,
  type StreamEvent,
  type StreamRequestSpec,
} from '../types';

function resolveChatCompletionsUrl(provider: ProviderRequestConfig['provider'], baseUrl?: string): string {
  const rawBase = (baseUrl?.trim() || PROVIDER_DEFAULTS[provider].baseUrl).replace(/\/+$/, '');
  if (!rawBase) {
    throw new Error('Custom provider Base URL is not set. Configure it in Control Hub.');
  }
  if (rawBase.endsWith('/chat/completions')) {
    return rawBase;
  }
  return `${rawBase}/chat/completions`;
}

function serializeMessages(
  messages: ChatMessageInput[],
  systemPrompt?: string,
): Record<string, unknown>[] {
  const serialized: Record<string, unknown>[] = [];
  if (systemPrompt?.trim()) {
    serialized.push({ role: 'system', content: systemPrompt.trim() });
  }
  for (const msg of messages) {
    if (msg.role === 'tool') {
      serialized.push({
        role: 'tool',
        tool_call_id: msg.toolCallId ?? '',
        content: msg.content,
      });
      continue;
    }
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      serialized.push({
        role: 'assistant',
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: tc.arguments },
        })),
      });
      continue;
    }
    serialized.push({
      role: msg.role,
      content: msg.content,
      ...(msg.name ? { name: msg.name } : {}),
    });
  }
  return serialized;
}

export function buildOpenAiCompatRequest(config: ProviderRequestConfig): StreamRequestSpec {
  const url = resolveChatCompletionsUrl(config.provider, config.baseUrl);
  const headers: Record<string, string> = {};

  if (config.apiKey?.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  if (config.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/daiskiii143/Callisto';
    headers['X-Title'] = 'Callisto';
  }

  const body: Record<string, unknown> = {
    model: config.model,
    messages: serializeMessages(config.messages, config.systemPrompt),
    stream: true,
    ...(config.temperature !== undefined ? { temperature: config.temperature } : {}),
    ...(config.maxTokens !== undefined ? { max_tokens: config.maxTokens } : {}),
  };

  if (config.provider !== 'custom') {
    body.stream_options = { include_usage: true };
  }

  if (config.tools && config.tools.length > 0) {
    body.tools = config.tools.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
  }

  return { url, headers, body };
}

interface OpenAiSseChunk {
  error?: { message?: string };
  choices?: {
    finish_reason?: string | null;
    delta?: {
      content?: string | null;
      tool_calls?: {
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    cost?: number;
  };
}

export function parseOpenAiCompatSseEvent(message: SseMessage): StreamEvent[] {
  const trimmed = message.data.trim();
  if (!trimmed) {
    return [];
  }
  if (trimmed === '[DONE]') {
    return [{ type: 'done' }];
  }

  let parsed: OpenAiSseChunk;
  try {
    parsed = JSON.parse(trimmed) as OpenAiSseChunk;
  } catch {
    return [];
  }

  const events: StreamEvent[] = [];

  if (parsed.error?.message) {
    events.push({ type: 'error', message: parsed.error.message });
    return events;
  }

  const choice = parsed.choices?.[0];
  if (choice?.delta?.content) {
    events.push({ type: 'token', delta: choice.delta.content });
  }

  if (choice?.delta?.tool_calls) {
    for (const tc of choice.delta.tool_calls) {
      events.push({
        type: 'tool_call',
        delta: {
          index: tc.index ?? 0,
          id: tc.id,
          name: tc.function?.name,
          argumentsDelta: tc.function?.arguments ?? '',
        },
      });
    }
  }

  if (parsed.usage) {
    events.push({
      type: 'usage',
      usage: {
        inputTokens: parsed.usage.prompt_tokens,
        outputTokens: parsed.usage.completion_tokens,
        totalTokens: parsed.usage.total_tokens,
        estCostUsd: typeof parsed.usage.cost === 'number' ? parsed.usage.cost : undefined,
      },
    });
  }

  if (choice?.finish_reason) {
    events.push({ type: 'done', finishReason: choice.finish_reason });
  }

  return events;
}
