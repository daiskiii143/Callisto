import { getDatabase, runTransaction } from '../db';
import {
  DEFAULT_MODEL_ROUTING,
  PROVIDER_IDS,
  type AppSettingKey,
  type ModelRoutingConfig,
  type ProviderId,
} from '../types';

interface SettingRow {
  key: string;
  value: string;
  updated_at: number;
}

function isProviderId(value: string | null): value is ProviderId {
  return (
    value !== null &&
    (PROVIDER_IDS as readonly string[]).includes(value)
  );
}

export async function getSetting(key: AppSettingKey): Promise<string | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<SettingRow>(
    'SELECT key, value, updated_at FROM app_settings WHERE key = ?;',
    key,
  );
  return row?.value ?? null;
}

export async function setSetting(key: AppSettingKey, value: string): Promise<void> {
  const db = await getDatabase();
  const now = Date.now();
  await db.runAsync(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at;`,
    key,
    value,
    now,
  );
}

export async function deleteSetting(key: AppSettingKey): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM app_settings WHERE key = ?;', key);
}

export async function getSettingsMap(): Promise<Partial<Record<AppSettingKey, string>>> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<SettingRow>(
    'SELECT key, value, updated_at FROM app_settings LIMIT 100;',
  );
  const map: Partial<Record<AppSettingKey, string>> = {};
  for (const row of rows) {
    map[row.key as AppSettingKey] = row.value;
  }
  return map;
}

export async function getModelRoutingConfig(): Promise<ModelRoutingConfig> {
  const map = await getSettingsMap();
  const activeProviderRaw = map.activeProvider ?? null;
  const fallbackProviderRaw = map.fallbackProvider ?? null;

  return {
    activeProvider: isProviderId(activeProviderRaw)
      ? activeProviderRaw
      : DEFAULT_MODEL_ROUTING.activeProvider,
    activeModel: map.activeModel?.trim() || DEFAULT_MODEL_ROUTING.activeModel,
    fallbackProvider: isProviderId(fallbackProviderRaw) ? fallbackProviderRaw : null,
    fallbackModel: map.fallbackModel?.trim() ?? '',
    customBaseUrl: map.customBaseUrl?.trim() ?? '',
  };
}

export async function saveModelRoutingConfig(
  config: Partial<ModelRoutingConfig>,
): Promise<ModelRoutingConfig> {
  const current = await getModelRoutingConfig();
  const next: ModelRoutingConfig = {
    activeProvider: config.activeProvider ?? current.activeProvider,
    activeModel: (config.activeModel ?? current.activeModel).trim(),
    fallbackProvider:
      config.fallbackProvider === undefined
        ? current.fallbackProvider
        : config.fallbackProvider,
    fallbackModel: (config.fallbackModel ?? current.fallbackModel).trim(),
    customBaseUrl: (config.customBaseUrl ?? current.customBaseUrl).trim(),
  };

  const db = await getDatabase();
  const now = Date.now();
  await runTransaction(db, async (txn) => {
    const entries: [AppSettingKey, string][] = [
      ['activeProvider', next.activeProvider],
      ['activeModel', next.activeModel],
      ['fallbackProvider', next.fallbackProvider ?? ''],
      ['fallbackModel', next.fallbackModel],
      ['customBaseUrl', next.customBaseUrl],
    ];
    for (const [key, value] of entries) {
      await txn.runAsync(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at;`,
        key,
        value,
        now,
      );
    }
  });

  return next;
}

export async function getDefaultAgentRules(): Promise<string> {
  return (await getSetting('defaultAgentRules')) ?? '';
}

export async function saveDefaultAgentRules(rules: string): Promise<void> {
  await setSetting('defaultAgentRules', rules);
}
