import type { ToolExecutor } from '@/agent';
import type { ToolRiskLevel } from '@/storage';

import { McpClient } from './client';
import { updateMcpServer } from './storage';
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

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_');
}

/**
 * Generates a collision-free tool ID (`mcp_<serverId>_<toolName>`).
 */
export function buildMcpToolName(serverId: string, toolName: string): string {
  return `mcp_${sanitizeSegment(serverId)}_${sanitizeSegment(toolName)}`;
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

/**
 * Discovers tools from all enabled MCP servers and registers them with Step 4's
 * `ToolExecutor` registry under namespaced IDs with conservative risk gating.
 */
export async function registerMcpTools(
  registry: ToolExecutor,
  servers: readonly McpServerConfig[],
  callbacks?: RegisterMcpToolsCallbacks,
): Promise<McpDiscoveryResult[]> {
  const enabledServers = servers.filter((server) => server.enabled);
  const results: McpDiscoveryResult[] = [];

  for (const server of enabledServers) {
    const client = new McpClient(server);
    try {
      await client.initialize(callbacks?.signal);
      const tools = await client.listTools(callbacks?.signal);

      for (const tool of tools) {
        const riskLevel = classifyMcpToolRisk(tool);
        const namespacedName = buildMcpToolName(server.id, tool.name);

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
            const callResult = await client.callTool(
              tool.name,
              args,
              context.signal,
            );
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

      await updateMcpServer(server.id, {
        lastConnectedAt: Date.now(),
        lastError: null,
        lastToolCount: tools.length,
      });

      const discovery: McpDiscoveryResult = {
        serverId: server.id,
        serverName: server.name,
        ok: true,
        tools,
      };
      results.push(discovery);
      callbacks?.onServerDiscovered?.(discovery);
    } catch (error) {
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
