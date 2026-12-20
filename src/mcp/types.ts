export type McpTransport = 'http' | 'sse';

export interface McpServerConfig {
  id: string;
  name: string;
  url: string;
  transport: McpTransport;
  /** Optional custom auth header name (defaults to `Authorization` when a token is saved). */
  authHeaderName?: string;
  enabled: boolean;
  lastConnectedAt?: number;
  lastError?: string | null;
  lastToolCount?: number;
}

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolSchema {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: McpToolAnnotations;
}

export interface McpContentBlock {
  type: string;
  text?: string;
  mimeType?: string;
  data?: string;
  uri?: string;
}

export interface McpToolCallResult {
  content: McpContentBlock[];
  text: string;
  structuredContent?: unknown;
  isError: boolean;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse<T = unknown> {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: T;
  error?: JsonRpcError;
}

export interface McpInitializeResult {
  protocolVersion: string;
  capabilities?: Record<string, unknown>;
  serverInfo?: {
    name?: string;
    version?: string;
  };
}

export interface McpDiscoveryResult {
  serverId: string;
  serverName: string;
  ok: boolean;
  tools: McpToolSchema[];
  error?: string;
}
