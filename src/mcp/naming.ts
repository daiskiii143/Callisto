const MAX_MCP_TOOL_NAME_LENGTH = 64;
const MAX_SERVER_ALIAS_LENGTH = 12;

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
}

function shortHash4(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(4, '0').slice(-4);
}

/**
 * Generates a provider-safe tool ID matching `^[a-zA-Z0-9_-]{1,64}$`.
 * Uses a short server alias + truncated tool name, appending a 4-char hash
 * when truncated or when resolving a collision.
 */
export function buildMcpToolName(
  serverId: string,
  toolName: string,
  options?: { forceHash?: boolean },
): string {
  const rawServer = sanitizeSegment(serverId) || 'srv';
  const rawTool = sanitizeSegment(toolName) || 'tool';
  const serverAlias = rawServer.slice(0, MAX_SERVER_ALIAS_LENGTH);
  const prefix = `mcp_${serverAlias}_`;
  const maxToolLen = MAX_MCP_TOOL_NAME_LENGTH - prefix.length;

  const needsHash = Boolean(options?.forceHash) || rawTool.length > maxToolLen;
  if (!needsHash) {
    return `${prefix}${rawTool}`.slice(0, MAX_MCP_TOOL_NAME_LENGTH);
  }

  const hash = shortHash4(`${serverId}:${toolName}`);
  const truncatedToolLen = Math.max(1, maxToolLen - 5); // "_" + 4-char hash
  const truncatedTool = rawTool.slice(0, truncatedToolLen);
  return `${prefix}${truncatedTool}_${hash}`.slice(0, MAX_MCP_TOOL_NAME_LENGTH);
}
