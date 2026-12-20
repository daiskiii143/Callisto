import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import {
  SECRET_SLOTS,
  type SecretSlot,
  type VaultSlotStatus,
} from './types';

const KEY_PREFIX = 'callisto.secret.';
const MAX_SECRET_LENGTH = 4096;

/**
 * Ephemeral in-memory fallback used ONLY when running on web, where
 * expo-secure-store is unavailable. Never persists secrets to localStorage.
 */
const webSessionFallback = new Map<SecretSlot, string>();

let secureStoreAvailablePromise: Promise<boolean> | null = null;

function toStorageKey(slot: SecretSlot): string {
  return `${KEY_PREFIX}${slot}`;
}

async function isNativeVaultAvailable(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return false;
  }
  if (!secureStoreAvailablePromise) {
    secureStoreAvailablePromise = SecureStore.isAvailableAsync().catch(() => false);
  }
  return secureStoreAvailablePromise;
}

const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/**
 * Returns a redacted preview of a secret value (e.g. `sk-...9a2f` or `••••`).
 * Never exposes the full secret.
 */
export function getMaskedPreview(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.length <= 10) {
    return '••••';
  }
  const tail = trimmed.slice(-4);
  const hyphenIndex = trimmed.indexOf('-');
  if (hyphenIndex > 0 && hyphenIndex <= 4) {
    return `${trimmed.slice(0, hyphenIndex + 1)}...${tail}`;
  }
  return `${trimmed.slice(0, 3)}...${tail}`;
}

/**
 * Stores a trimmed secret inside the device's encrypted keychain/keystore.
 * Rejects empty values and oversized inputs. Never logs raw values.
 */
export async function saveSecret(slot: SecretSlot, value: string): Promise<void> {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error('Secret value cannot be empty.');
  }
  if (trimmed.length > MAX_SECRET_LENGTH) {
    throw new Error(`Secret value exceeds maximum length of ${MAX_SECRET_LENGTH} characters.`);
  }

  const available = await isNativeVaultAvailable();
  if (!available) {
    if (Platform.OS === 'web') {
      webSessionFallback.set(slot, trimmed);
      return;
    }
    throw new Error('Encrypted device storage is unavailable on this device.');
  }

  try {
    await SecureStore.setItemAsync(toStorageKey(slot), trimmed, SECURE_STORE_OPTIONS);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown storage error';
    throw new Error(`Failed to save secret for "${slot}": ${message}`);
  }
}

/**
 * Internal helper to read a raw secret from the encrypted vault.
 * Callers must never log or persist the returned value outside memory.
 */
export async function getSecret(slot: SecretSlot): Promise<string | null> {
  const available = await isNativeVaultAvailable();
  if (!available) {
    return Platform.OS === 'web' ? (webSessionFallback.get(slot) ?? null) : null;
  }

  try {
    const value = await SecureStore.getItemAsync(toStorageKey(slot), SECURE_STORE_OPTIONS);
    return value && value.trim().length > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * Removes a stored secret from the encrypted vault.
 */
export async function deleteSecret(slot: SecretSlot): Promise<void> {
  const available = await isNativeVaultAvailable();
  if (!available) {
    if (Platform.OS === 'web') {
      webSessionFallback.delete(slot);
    }
    return;
  }

  try {
    await SecureStore.deleteItemAsync(toStorageKey(slot), SECURE_STORE_OPTIONS);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown storage error';
    throw new Error(`Failed to delete secret for "${slot}": ${message}`);
  }
}

/**
 * Lists presence and masked previews for every supported secret slot.
 * Raw secret values are never returned.
 */
export async function listVaultStatus(): Promise<VaultSlotStatus[]> {
  const results = await Promise.all(
    SECRET_SLOTS.map(async (slot): Promise<VaultSlotStatus> => {
      const value = await getSecret(slot);
      if (!value) {
        return {
          slot,
          hasKey: false,
          maskedPreview: null,
        };
      }
      return {
        slot,
        hasKey: true,
        maskedPreview: getMaskedPreview(value),
      };
    }),
  );
  return results;
}
