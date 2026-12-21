import type { RunnerProvider } from './config';

export interface LlmToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export type LlmMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: LlmToolCall[] }
  | { role: 'tool'; tool_call_id: string; name?: string; content: string };

export interface LlmChatRequest {
  provider: RunnerProvider;
  model: string;
  apiKey: string;
  baseUrl?: string;
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  temperature?: number;
  signal?: AbortSignal;
}

export interface LlmChatResponse {
  content: string;
  toolCalls: LlmToolCall[];
  finishReason: string | null;
}

const DEFAULT_BASE_URLS: Partial<Record<RunnerProvider, string>> = {
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
};

export function resolveChatCompletionsUrl(
  provider: RunnerProvider,
  baseUrlOverride?: string,
): string {
  if (provider === 'anthropic') {
    throw new Error(
      'Provider "anthropic" is out of scope for Phase 4a (OpenAI-compatible providers only). Use openrouter, openai, groq, gemini, or custom.',
    );
  }
  const base = (baseUrlOverride?.trim() || DEFAULT_BASE_URLS[provider] || '').replace(
    /\/+$/,
    '',
  );
  if (!base) {
    throw new Error(
      `No base URL configured for provider "${provider}". Provide base_url for custom endpoints.`,
    );
  }
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}

/**
 * Non-streaming OpenAI-compatible chat completions request with tool calling.
 */
export async function callOpenAiCompatibleChat(
  req: LlmChatRequest,
): Promise<LlmChatResponse> {
  const url = resolveChatCompletionsUrl(req.provider, req.baseUrl);
  const body: Record<string, unknown> = {
    model: req.model,
    messages: req.messages,
    stream: false,
  };
  if (req.tools && req.tools.length > 0) {
    body.tools = req.tools;
  }
  if (typeof req.temperature === 'number') {
    body.temperature = req.temperature;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${req.apiKey}`,
  };
  if (req.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://callisto.local';
    headers['X-Title'] = 'Callisto Runner';
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: req.signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(
      `LLM request failed (HTTP ${res.status}): ${text.slice(0, 400)}`,
    );
  }

  const json = (await res.json()) as {
    choices?: Array<{
      finish_reason?: string | null;
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id?: string;
          type?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
  };

  const choice = json.choices?.[0];
  const message = choice?.message;
  const toolCalls: LlmToolCall[] = (message?.tool_calls ?? [])
    .filter((tc) => Boolean(tc.function?.name))
    .map((tc, idx) => ({
      id: tc.id || `call_${Date.now()}_${idx}`,
      type: 'function' as const,
      function: {
        name: tc.function?.name ?? '',
        arguments: tc.function?.arguments ?? '{}',
      },
    }));

  return {
    content: typeof message?.content === 'string' ? message.content : '',
    toolCalls,
    finishReason: choice?.finish_reason ?? null,
  };
}
