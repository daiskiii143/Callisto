import type { SseMessage } from '../sse';
import {
  PROVIDER_DEFAULTS,
  type ProviderRequestConfig,
  type StreamEvent,
  type StreamRequestSpec,
} from '../types';

const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_ANTHROPIC_MAX_TOKENS = 4096;

function safeParseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function buildAnthropicRequest(config: ProviderRequestConfig): StreamRequestSpec {
  const baseUrl = (config.baseUrl?.trim() || PROVIDER_DEFAULTS.anthropic.baseUrl).replace(
    /\/+$/,
    '',
  );
  const url = `${baseUrl}/messages`;

  const headers: Record<string, string> = {
    'anthropic-version': ANTHROPIC_VERSION,
  };
  if (config.apiKey?.trim()) {
    headers['x-api-key'] = config.apiKey.trim();
  }

  const systemParts: string[] = [];
  if (config.systemPrompt?.trim()) {
    systemParts.push(config.systemPrompt.trim());
  }

  const messages: Record<string, unknown>[] = [];
  for (const msg of config.messages) {
    if (msg.role === 'system') {
      if (msg.content.trim()) {
        systemParts.push(msg.content.trim());
      }
      continue;
    }
    if (msg.role === 'tool') {
      messages.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: msg.toolCallId ?? '',
            content: msg.content,
          },
        ],
      });
      continue;
    }
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      const blocks: Record<string, unknown>[] = [];
      if (msg.content) {
        blocks.push({ type: 'text', text: msg.content });
      }
      for (const tc of msg.toolCalls) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: safeParseJsonObject(tc.arguments),
        });
      }
      messages.push({ role: 'assistant', content: blocks });
      continue;
    }
    messages.push({ role: msg.role, content: msg.content });
  }

  const body: Record<string, unknown> = {
    model: config.model,
    max_tokens: config.maxTokens ?? DEFAULT_ANTHROPIC_MAX_TOKENS,
    messages,
    stream: true,
    ...(systemParts.length > 0 ? { system: systemParts.join('\n\n') } : {}),
    ...(config.temperature !== undefined ? { temperature: config.temperature } : {}),
  };

  if (config.tools && config.tools.length > 0) {
    body.tools = config.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
  }

  return { url, headers, body };
}

interface AnthropicSsePayload {
  type?: string;
  index?: number;
  message?: {
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  content_block?: {
    type?: string;
    id?: string;
    name?: string;
  };
  delta?: {
    type?: string;
    text?: string;
    partial_json?: string;
    stop_reason?: string | null;
  };
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
  error?: {
    type?: string;
    message?: string;
  };
}

export function parseAnthropicSseEvent(message: SseMessage): StreamEvent[] {
  const trimmed = message.data.trim();
  if (!trimmed) {
    return [];
  }

  let parsed: AnthropicSsePayload;
  try {
    parsed = JSON.parse(trimmed) as AnthropicSsePayload;
  } catch {
    return [];
  }

  const eventType = message.event ?? parsed.type;
  const events: StreamEvent[] = [];

  if (eventType === 'error' || parsed.error?.message) {
    events.push({
      type: 'error',
      message: parsed.error?.message ?? 'Anthropic streaming error.',
    });
    return events;
  }

  if (eventType === 'message_start' && parsed.message?.usage) {
    events.push({
      type: 'usage',
      usage: {
        inputTokens: parsed.message.usage.input_tokens,
        outputTokens: parsed.message.usage.output_tokens,
      },
    });
  } else if (
    eventType === 'content_block_start' &&
    parsed.content_block?.type === 'tool_use'
  ) {
    events.push({
      type: 'tool_call',
      delta: {
        index: parsed.index ?? 0,
        id: parsed.content_block.id,
        name: parsed.content_block.name,
        argumentsDelta: '',
      },
    });
  } else if (eventType === 'content_block_delta' && parsed.delta) {
    if (parsed.delta.type === 'text_delta' && parsed.delta.text) {
      events.push({ type: 'token', delta: parsed.delta.text });
    } else if (
      parsed.delta.type === 'input_json_delta' &&
      parsed.delta.partial_json
    ) {
      events.push({
        type: 'tool_call',
        delta: {
          index: parsed.index ?? 0,
          argumentsDelta: parsed.delta.partial_json,
        },
      });
    }
  } else if (eventType === 'message_delta') {
    if (parsed.usage) {
      events.push({
        type: 'usage',
        usage: {
          outputTokens: parsed.usage.output_tokens,
        },
      });
    }
    if (parsed.delta?.stop_reason) {
      events.push({ type: 'done', finishReason: parsed.delta.stop_reason });
    }
  } else if (eventType === 'message_stop') {
    events.push({ type: 'done' });
  }

  return events;
}
