import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { createLocalId, settingsRepo } from '@/storage';

import type { McpServerConfig, McpTransport } from './types';

const TOKEN_PREFIX = 'callisto.mcp.';
const MAX_TOKEN_LENGTH = 4096;

const webTokenFallback = new Map<string, string>();
let nativeStoreAvailablePromise: Promise<boolean> | null = null;

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

function sanitizeServerId(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function toTokenKey(serverId: string): string {
  return `${TOKEN_PREFIX}${sanitizeServerId(serverId)}`;
}

async function isSecureStoreReady(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return false;
  }
  if (!nativeStoreAvailablePromise) {
    nativeStoreAvailablePromise = SecureStore.isAvailableAsync().catch(() => false);
  }
  return nativeStoreAvailablePromise;
}

function validateServerUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('MCP server URL cannot be empty.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid http:// or https:// MCP server URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('MCP server URL must use http:// or https://.');
  }
  return parsed.toString();
}

function isValidServerRecord(value: unknown): value is McpServerConfig {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const obj = value as Partial<McpServerConfig>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.name === 'string' &&
    typeof obj.url === 'string' &&
    (obj.transport === 'http' || obj.transport === 'sse') &&
    typeof obj.enabled === 'boolean'
  );
}

/**
 * Loads persisted remote MCP server configurations from `app_settings`.
 * Auth tokens are never stored in SQLite; read them via `getMcpServerToken`.
 */
export async function listMcpServers(): Promise<McpServerConfig[]> {
  const raw = await settingsRepo.getSetting('mcpServers');
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isValidServerRecord);
  } catch {
    return [];
  }
}

async function persistServers(servers: readonly McpServerConfig[]): Promise<void> {
  await settingsRepo.setSetting('mcpServers', JSON.stringify(servers));
}

export async function saveMcpServerToken(
  serverId: string,
  token: string,
): Promise<void> {
  const trimmed = token.trim();
  if (!trimmed) {
    throw new Error('MCP auth token cannot be empty.');
  }
  if (trimmed.length > MAX_TOKEN_LENGTH) {
    throw new Error(`Token exceeds ${MAX_TOKEN_LENGTH} characters.`);
  }
  const ready = await isSecureStoreReady();
  if (!ready) {
    if (Platform.OS === 'web') {
      webTokenFallback.set(serverId, trimmed);
      return;
    }
    throw new Error('Secure storage is unavailable on this device.');
  }
  await SecureStore.setItemAsync(toTokenKey(serverId), trimmed, SECURE_OPTIONS);
}

export async function getMcpServerToken(serverId: string): Promise<string | null> {
  const ready = await isSecureStoreReady();
  if (!ready) {
    return Platform.OS === 'web' ? (webTokenFallback.get(serverId) ?? null) : null;
  }
  try {
    const value = await SecureStore.getItemAsync(toTokenKey(serverId), SECURE_OPTIONS);
    return value && value.trim().length > 0 ? value : null;
  } catch {
    return null;
  }
}

export async function deleteMcpServerToken(serverId: string): Promise<void> {
  const ready = await isSecureStoreReady();
  if (!ready) {
    if (Platform.OS === 'web') {
      webTokenFallback.delete(serverId);
    }
    return;
  }
  try {
    await SecureStore.deleteItemAsync(toTokenKey(serverId), SECURE_OPTIONS);
  } catch {
    // Best-effort cleanup when removing a server config.
  }
}

export async function hasMcpServerToken(serverId: string): Promise<boolean> {
  return Boolean(await getMcpServerToken(serverId));
}

export interface AddMcpServerInput {
  name: string;
  url: string;
  transport?: McpTransport;
  authHeaderName?: string;
  authToken?: string;
  enabled?: boolean;
}

/**
 * Validates and persists a new MCP server config, storing any optional auth
 * token strictly in `expo-secure-store`.
 */
export async function addMcpServer(
  input: AddMcpServerInput,
): Promise<McpServerConfig> {
  const name = input.name.trim();
  if (!name) {
    throw new Error('MCP server name cannot be empty.');
  }
  const url = validateServerUrl(input.url);
  const id = createLocalId('mcp');
  const server: McpServerConfig = {
    id,
    name,
    url,
    transport: input.transport ?? 'http',
    authHeaderName: input.authHeaderName?.trim() || undefined,
    enabled: input.enabled ?? true,
    lastError: null,
  };

  if (input.authToken?.trim()) {
    await saveMcpServerToken(id, input.authToken);
  }

  const existing = await listMcpServers();
  await persistServers([server, ...existing]);
  return server;
}

export async function updateMcpServer(
  id: string,
  patch: Partial<
    Pick<
      McpServerConfig,
      | 'name'
      | 'url'
      | 'transport'
      | 'authHeaderName'
      | 'enabled'
      | 'lastConnectedAt'
      | 'lastError'
      | 'lastToolCount'
    >
  >,
): Promise<McpServerConfig | null> {
  const existing = await listMcpServers();
  const idx = existing.findIndex((entry) => entry.id === id);
  if (idx === -1) {
    return null;
  }
  const current = existing[idx];
  if (!current) {
    return null;
  }
  const updated: McpServerConfig = {
    ...current,
    ...patch,
    id: current.id,
    url: patch.url !== undefined ? validateServerUrl(patch.url) : current.url,
    name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
  };
  const next = [...existing];
  next[idx] = updated;
  await persistServers(next);
  return updated;
}

export async function toggleMcpServer(
  id: string,
  enabled: boolean,
): Promise<McpServerConfig | null> {
  return updateMcpServer(id, { enabled });
}

export async function deleteMcpServer(id: string): Promise<void> {
  const existing = await listMcpServers();
  const filtered = existing.filter((entry) => entry.id !== id);
  await persistServers(filtered);
  await deleteMcpServerToken(id);
}
