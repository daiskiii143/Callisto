import Constants from 'expo-constants';

import { createSseLineParser } from '@/providers';

import { getMcpServerToken } from './storage';
import type {
  JsonRpcRequest,
  JsonRpcResponse,
  McpContentBlock,
  McpInitializeResult,
  McpServerConfig,
  McpToolCallResult,
  McpToolSchema,
} from './types';

const MCP_PROTOCOL_VERSION = '2025-03-26';
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_TOOL_PAGES = 10;

function getClientVersion(): string {
  return Constants.expoConfig?.version ?? '0.0.0';
}

export class McpClientError extends Error {
  readonly code?: number;
  readonly status?: number;

  constructor(message: string, options?: { code?: number; status?: number }) {
    super(message);
    this.name = 'McpClientError';
    this.code = options?.code;
    this.status = options?.status;
  }
}

function buildAuthHeader(
  headerName: string | undefined,
  token: string,
): Record<string, string> {
  const name = headerName?.trim() || 'Authorization';
  if (
    name.toLowerCase() === 'authorization' &&
    !/^(bearer|basic|token)\s+/i.test(token)
  ) {
    return { [name]: `Bearer ${token}` };
  }
  return { [name]: token };
}

function extractTextFromBlocks(blocks: readonly McpContentBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text);
    } else if (block.type === 'resource' && typeof block.uri === 'string') {
      parts.push(`[resource: ${block.uri}]`);
    } else if (block.type === 'image') {
      parts.push(`[image: ${block.mimeType ?? 'unknown'}]`);
    }
  }
  return parts.join('\n').trim();
}

function parseSseJsonRpc<T>(
  rawSse: string,
  targetId: number | string,
): JsonRpcResponse<T> | null {
  let matched: JsonRpcResponse<T> | null = null;
  let lastResponse: JsonRpcResponse<T> | null = null;

  const parser = createSseLineParser((msg) => {
    const data = msg.data.trim();
    if (!data || data === '[DONE]') {
      return;
    }
    try {
      const parsed = JSON.parse(data) as JsonRpcResponse<T>;
      if (parsed && parsed.jsonrpc === '2.0') {
        lastResponse = parsed;
        if (parsed.id === targetId) {
          matched = parsed;
        }
      }
    } catch {
      // Ignore non-JSON notification/keep-alive frames.
    }
  });
  parser.push(rawSse);
  parser.finish();

  return matched ?? lastResponse;
}

/**
 * Thin remote MCP client supporting Streamable HTTP JSON-RPC 2.0 (`POST`)
 * with SSE frame response parsing fallback.
 */
export class McpClient {
  private readonly server: McpServerConfig;
  private readonly timeoutMs: number;
  private sessionId: string | null = null;
  private nextId = 1;
  private initialized = false;

  constructor(server: McpServerConfig, options?: { timeoutMs?: number }) {
    this.server = server;
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private async sendRpc<T>(
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const id = this.nextId;
    this.nextId += 1;

    const payload: JsonRpcRequest = {
      jsonrpc: '2.0',
      id,
      method,
      ...(params ? { params } : {}),
    };

    const token = await getMcpServerToken(this.server.id);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(token ? buildAuthHeader(this.server.authHeaderName, token) : {}),
      ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
    };

    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) {
      throw new McpClientError('MCP request aborted.');
    }
    signal?.addEventListener('abort', onExternalAbort);

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);

    try {
      const response = await fetch(this.server.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const incomingSession = response.headers.get('mcp-session-id');
      if (incomingSession) {
        this.sessionId = incomingSession;
      }

      const rawText = await response.text();
      if (!response.ok) {
        const snippet = rawText.trim().slice(0, 180);
        throw new McpClientError(
          `MCP HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`,
          { status: response.status },
        );
      }

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      let rpc: JsonRpcResponse<T> | null = null;

      if (contentType.includes('text/event-stream') || rawText.trimStart().startsWith('event:') || rawText.trimStart().startsWith('data:')) {
        rpc = parseSseJsonRpc<T>(rawText, id);
      } else {
        try {
          rpc = JSON.parse(rawText) as JsonRpcResponse<T>;
        } catch {
          rpc = parseSseJsonRpc<T>(rawText, id);
        }
      }

      if (!rpc) {
        throw new McpClientError('Invalid or empty JSON-RPC response from MCP server.');
      }

      if (rpc.error) {
        throw new McpClientError(rpc.error.message || 'MCP RPC error', {
          code: rpc.error.code,
        });
      }

      return rpc.result as T;
    } catch (error) {
      if (error instanceof McpClientError) {
        throw error;
      }
      if (timedOut) {
        throw new McpClientError(`MCP request timed out after ${this.timeoutMs}ms.`);
      }
      if (signal?.aborted) {
        throw new McpClientError('MCP request aborted.');
      }
      throw new McpClientError(
        error instanceof Error ? error.message : 'Network error connecting to MCP server.',
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  private async sendNotification(
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<void> {
    const payload: Record<string, unknown> = {
      jsonrpc: '2.0',
      method,
      ...(params ? { params } : {}),
    };

    const token = await getMcpServerToken(this.server.id);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(token ? buildAuthHeader(this.server.authHeaderName, token) : {}),
      ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
    };

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) {
      return;
    }
    signal?.addEventListener('abort', onExternalAbort);
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      await fetch(this.server.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch {
      // Best-effort notification per MCP Streamable HTTP spec.
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  /** Performs protocol handshake, stores any returned session ID, and sends notifications/initialized. */
  async initialize(signal?: AbortSignal): Promise<McpInitializeResult> {
    const result = await this.sendRpc<McpInitializeResult>(
      'initialize',
      {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: {
          name: 'Callisto',
          version: getClientVersion(),
        },
      },
      signal,
    );
    this.initialized = true;
    await this.sendNotification('notifications/initialized', undefined, signal);
    return result;
  }

  /** Lists all advertised MCP tools, following cursor pagination safely. */
  async listTools(signal?: AbortSignal): Promise<McpToolSchema[]> {
    if (!this.initialized) {
      await this.initialize(signal);
    }

    const tools: McpToolSchema[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
      const result = await this.sendRpc<{
        tools?: McpToolSchema[];
        nextCursor?: string;
      }>('tools/list', cursor ? { cursor } : undefined, signal);

      if (Array.isArray(result?.tools)) {
        tools.push(...result.tools);
      }

      cursor = result?.nextCursor;
      if (!cursor) {
        break;
      }
    }

    return tools;
  }

  /** Invokes a remote MCP tool and normalizes text/structured content output. */
  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpToolCallResult> {
    if (!this.initialized) {
      await this.initialize(signal);
    }

    const result = await this.sendRpc<{
      content?: McpContentBlock[];
      structuredContent?: unknown;
      isError?: boolean;
    }>(
      'tools/call',
      {
        name,
        arguments: args,
      },
      signal,
    );

    const content = Array.isArray(result?.content) ? result.content : [];
    const text =
      extractTextFromBlocks(content) ||
      (result?.structuredContent !== undefined
        ? JSON.stringify(result.structuredContent, null, 2)
        : '');

    return {
      content,
      text,
      structuredContent: result?.structuredContent,
      isError: Boolean(result?.isError),
    };
  }

  /** Lightweight health check against the remote MCP endpoint. */
  async ping(signal?: AbortSignal): Promise<{ ok: boolean; latencyMs: number }> {
    const startedAt = Date.now();
    try {
      await this.sendRpc('ping', undefined, signal);
    } catch {
      await this.initialize(signal);
    }
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
    };
  }
}
