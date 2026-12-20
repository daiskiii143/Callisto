import type { ToolExecutor } from '@/agent';
import type { ToolRiskLevel } from '@/storage';

import { McpClient, McpClientError } from './client';
import { buildMcpToolName } from './naming';
import { updateMcpServer } from './storage';

export { buildMcpToolName };
import type {
  McpDiscoveryResult,
  McpServerConfig,
  McpToolSchema,
} from './types';

const DESTRUCTIVE_PATTERN =
  /(?:^|_|-)(delete|remove|rm|drop|destroy|purge|truncate|wipe|reset|kill|force_?push|terminate|revoke)(?:$|_|-)/i;

const READ_PREFIX_PATTERN =
  /^(get|list|read|search|find|fetch|lookup|describe|inspect|check|query|show|view|count|stat)(?:_|-|$)/i;

const WRITE_PATTERN =
  /(?:^|_|-)(create|write|update|edit|patch|put|post|insert|upsert|append|set|add|commit|push|deploy|publish|send|execute|run|trigger|modify|rename|move)(?:$|_|-)/i;

/**
 * Classifies an MCP tool into `read`, `write`, or `destructive`.
 * Defaults conservatively to `write` when annotations and naming are ambiguous.
 */
export function classifyMcpToolRisk(tool: McpToolSchema): ToolRiskLevel {
  const annotations = tool.annotations;
  if (annotations?.destructiveHint === true) {
    return 'destructive';
  }
  if (annotations?.readOnlyHint === true) {
    return 'read';
  }

  const name = tool.name.trim();
  if (DESTRUCTIVE_PATTERN.test(name)) {
    return 'destructive';
  }
  if (WRITE_PATTERN.test(name)) {
    return 'write';
  }
  if (READ_PREFIX_PATTERN.test(name)) {
    return 'read';
  }

  return 'write';
}

function isMcpSessionExpiredError(error: unknown): boolean {
  if (!(error instanceof McpClientError)) {
    return false;
  }
  if (error.status === 404) {
    return true;
  }
  return /session.*(expired|not found|invalid|missing)|mcp-session-id/i.test(
    error.message,
  );
}

export interface RegisterMcpToolsCallbacks {
  onServerDiscovered?: (result: McpDiscoveryResult) => void;
  signal?: AbortSignal;
}

/**
 * Connects to a single MCP server to verify health, list advertised tools,
 * and persist discovery metadata cleanly.
 */
export async function discoverMcpServer(
  server: McpServerConfig,
  signal?: AbortSignal,
): Promise<McpDiscoveryResult> {
  const client = new McpClient(server);
  try {
    await client.initialize(signal);
    const tools = await client.listTools(signal);
    await updateMcpServer(server.id, {
      lastConnectedAt: Date.now(),
      lastError: null,
      lastToolCount: tools.length,
    });
    return {
      serverId: server.id,
      serverName: server.name,
      ok: true,
      tools,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to connect to MCP server.';
    await updateMcpServer(server.id, {
      lastError: message,
    });
    return {
      serverId: server.id,
      serverName: server.name,
      ok: false,
      tools: [],
      error: message,
    };
  }
}

interface CachedMcpServerSession {
  key: string;
  client: McpClient;
  tools: McpToolSchema[];
}

const sessionDiscoveryCache = new Map<string, CachedMcpServerSession>();

/** Clears the per-session MCP discovery cache (e.g., when servers change). */
export function clearMcpSessionCache(): void {
  sessionDiscoveryCache.clear();
}

/**
 * Discovers tools from all enabled MCP servers and registers them with Step 4's
 * `ToolExecutor` registry under namespaced IDs with conservative risk gating.
 * Caches discovery per session keyed by server id, URL, and auth header name.
 */
export async function registerMcpTools(
  registry: ToolExecutor,
  servers: readonly McpServerConfig[],
  callbacks?: RegisterMcpToolsCallbacks,
): Promise<McpDiscoveryResult[]> {
  const enabledServers = servers.filter((server) => server.enabled);
  const results: McpDiscoveryResult[] = [];
  const usedNames = new Set<string>(
    registry.listTools().map((entry) => entry.definition.name),
  );

  for (const server of enabledServers) {
    const cacheKey = `${server.id}|${server.url}|${server.authHeaderName ?? ''}`;
    const cached = sessionDiscoveryCache.get(server.id);

    let client: McpClient;
    let tools: McpToolSchema[];
    let usedCache = false;

    try {
      if (cached && cached.key === cacheKey) {
        client = cached.client;
        tools = cached.tools;
        usedCache = true;
      } else {
        client = new McpClient(server);
        await client.initialize(callbacks?.signal);
        tools = await client.listTools(callbacks?.signal);
        sessionDiscoveryCache.set(server.id, { key: cacheKey, client, tools });
      }

      for (const tool of tools) {
        const riskLevel = classifyMcpToolRisk(tool);
        let namespacedName = buildMcpToolName(server.id, tool.name);
        if (usedNames.has(namespacedName)) {
          namespacedName = buildMcpToolName(server.id, tool.name, {
            forceHash: true,
          });
        }
        usedNames.add(namespacedName);

        registry.registerTool({
          definition: {
            name: namespacedName,
            description: `[MCP: ${server.name}] ${tool.description ?? tool.name}`,
            parameters:
              tool.inputSchema && typeof tool.inputSchema === 'object'
                ? tool.inputSchema
                : { type: 'object', properties: {} },
          },
          riskLevel,
          requiresApproval: riskLevel !== 'read',
          async execute(args, context) {
            let callResult;
            try {
              callResult = await client.callTool(
                tool.name,
                args,
                context.signal,
              );
            } catch (error) {
              if (!isMcpSessionExpiredError(error)) {
                throw error;
              }
              sessionDiscoveryCache.delete(server.id);
              const freshClient = new McpClient(server);
              await freshClient.initialize(context.signal);
              sessionDiscoveryCache.set(server.id, {
                key: cacheKey,
                client: freshClient,
                tools,
              });
              client = freshClient;
              callResult = await client.callTool(
                tool.name,
                args,
                context.signal,
              );
            }
            return {
              ok: !callResult.isError,
              content:
                callResult.text ||
                (callResult.isError ? 'MCP tool returned an error.' : '(empty output)'),
              data: callResult,
            };
          },
        });
      }

      if (!usedCache) {
        await updateMcpServer(server.id, {
          lastConnectedAt: Date.now(),
          lastError: null,
          lastToolCount: tools.length,
        });
      }

      const discovery: McpDiscoveryResult = {
        serverId: server.id,
        serverName: server.name,
        ok: true,
        tools,
      };
      results.push(discovery);
      callbacks?.onServerDiscovered?.(discovery);
    } catch (error) {
      sessionDiscoveryCache.delete(server.id);
      const message =
        error instanceof Error ? error.message : 'MCP discovery failed.';
      await updateMcpServer(server.id, { lastError: message });
      const discovery: McpDiscoveryResult = {
        serverId: server.id,
        serverName: server.name,
        ok: false,
        tools: [],
        error: message,
      };
      results.push(discovery);
      callbacks?.onServerDiscovered?.(discovery);
    }
  }

  return results;
}
