import type { SseMessage } from '../sse';
import {
  PROVIDER_DEFAULTS,
  type ProviderRequestConfig,
  type StreamEvent,
  type StreamRequestSpec,
} from '../types';

function safeParseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function buildGeminiRequest(config: ProviderRequestConfig): StreamRequestSpec {
  const baseUrl = (config.baseUrl?.trim() || PROVIDER_DEFAULTS.gemini.baseUrl).replace(
    /\/+$/,
    '',
  );
  const modelPath = encodeURIComponent(config.model);
  const url = `${baseUrl}/models/${modelPath}:streamGenerateContent?alt=sse`;

  const headers: Record<string, string> = {};
  if (config.apiKey?.trim()) {
    // Prefer header auth over ?key= query param so credentials stay out of URLs/logs.
    headers['x-goog-api-key'] = config.apiKey.trim();
  }

  const systemParts: string[] = [];
  if (config.systemPrompt?.trim()) {
    systemParts.push(config.systemPrompt.trim());
  }

  const contents: Record<string, unknown>[] = [];
  for (const msg of config.messages) {
    if (msg.role === 'system') {
      if (msg.content.trim()) {
        systemParts.push(msg.content.trim());
      }
      continue;
    }
    if (msg.role === 'tool') {
      contents.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: msg.name ?? 'tool',
              response: { content: msg.content },
            },
          },
        ],
      });
      continue;
    }
    if (msg.role === 'assistant') {
      const parts: Record<string, unknown>[] = [];
      if (msg.content) {
        parts.push({ text: msg.content });
      }
      if (msg.toolCalls) {
        for (const tc of msg.toolCalls) {
          parts.push({
            functionCall: {
              name: tc.name,
              args: safeParseArgs(tc.arguments),
            },
          });
        }
      }
      if (parts.length > 0) {
        contents.push({ role: 'model', parts });
      }
      continue;
    }
    contents.push({ role: 'user', parts: [{ text: msg.content }] });
  }

  const body: Record<string, unknown> = {
    contents,
  };

  if (systemParts.length > 0) {
    body.systemInstruction = {
      parts: [{ text: systemParts.join('\n\n') }],
    };
  }

  const generationConfig: Record<string, unknown> = {};
  if (config.temperature !== undefined) {
    generationConfig.temperature = config.temperature;
  }
  if (config.maxTokens !== undefined) {
    generationConfig.maxOutputTokens = config.maxTokens;
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig;
  }

  if (config.tools && config.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: config.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        })),
      },
    ];
  }

  return { url, headers, body };
}

interface GeminiSseChunk {
  error?: { message?: string; code?: number };
  candidates?: {
    finishReason?: string;
    content?: {
      parts?: {
        text?: string;
        functionCall?: { name?: string; args?: Record<string, unknown> };
      }[];
    };
  }[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

export function parseGeminiSseEvent(message: SseMessage): StreamEvent[] {
  const trimmed = message.data.trim();
  if (!trimmed || trimmed === '[DONE]') {
    return trimmed === '[DONE]' ? [{ type: 'done' }] : [];
  }

  let parsed: GeminiSseChunk;
  try {
    parsed = JSON.parse(trimmed) as GeminiSseChunk;
  } catch {
    return [];
  }

  const events: StreamEvent[] = [];

  if (parsed.error?.message) {
    events.push({
      type: 'error',
      message: parsed.error.message,
      statusCode: parsed.error.code,
    });
    return events;
  }

  const candidate = parsed.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];
  let toolIndex = 0;
  for (const part of parts) {
    if (part.text) {
      events.push({ type: 'token', delta: part.text });
    }
    if (part.functionCall?.name) {
      events.push({
        type: 'tool_call',
        delta: {
          index: toolIndex,
          id: `gemini_call_${toolIndex}`,
          name: part.functionCall.name,
          argumentsDelta: JSON.stringify(part.functionCall.args ?? {}),
        },
      });
      toolIndex += 1;
    }
  }

  if (parsed.usageMetadata) {
    events.push({
      type: 'usage',
      usage: {
        inputTokens: parsed.usageMetadata.promptTokenCount,
        outputTokens: parsed.usageMetadata.candidatesTokenCount,
        totalTokens: parsed.usageMetadata.totalTokenCount,
      },
    });
  }

  if (candidate?.finishReason) {
    events.push({ type: 'done', finishReason: candidate.finishReason });
  }

  return events;
}
