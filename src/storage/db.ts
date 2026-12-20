import { Platform } from 'react-native';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { DB_NAME, MIGRATIONS } from './schema';

export type TransactionExecutor = Pick<SQLiteDatabase, 'execAsync' | 'runAsync'>;

/**
 * Runs a write transaction using `withExclusiveTransactionAsync` on native
 * platforms and `withTransactionAsync` on web (where exclusive transactions
 * are unsupported by expo-sqlite).
 */
export async function runTransaction(
  db: SQLiteDatabase,
  task: (txn: TransactionExecutor) => Promise<void>,
): Promise<void> {
  if (Platform.OS === 'web') {
    await db.withTransactionAsync(async () => {
      await task(db);
    });
    return;
  }
  await db.withExclusiveTransactionAsync(async (txn) => {
    await task(txn);
  });
}

let dbInstance: SQLiteDatabase | null = null;
let initPromise: Promise<SQLiteDatabase> | null = null;

interface UserVersionRow {
  user_version: number;
}

/** Generates a compact, collision-resistant local identifier. */
export function createLocalId(prefix: string): string {
  const time = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${time}_${rand}`;
}

async function runMigrations(db: SQLiteDatabase): Promise<void> {
  if (Platform.OS !== 'web') {
    await db.execAsync('PRAGMA journal_mode = WAL;');
  }
  await db.execAsync('PRAGMA foreign_keys = ON;');

  const row = await db.getFirstAsync<UserVersionRow>('PRAGMA user_version;');
  let currentVersion = row?.user_version ?? 0;

  for (const migration of MIGRATIONS) {
    if (migration.version <= currentVersion) {
      continue;
    }
    await runTransaction(db, async (txn) => {
      await txn.execAsync(migration.sql);
      await txn.execAsync(`PRAGMA user_version = ${migration.version};`);
    });
    currentVersion = migration.version;
  }
}

/**
 * Opens the local SQLite database, enables WAL + foreign keys, and applies
 * pending idempotent migrations. Deduplicates concurrent initialization calls.
 */
export async function initDatabase(): Promise<SQLiteDatabase> {
  if (dbInstance) {
    return dbInstance;
  }
  if (!initPromise) {
    initPromise = (async () => {
      try {
        const db = await openDatabaseAsync(DB_NAME);
        await runMigrations(db);
        dbInstance = db;
        return db;
      } catch (error) {
        initPromise = null;
        throw error;
      }
    })();
  }
  return initPromise;
}

/** Returns the initialized database handle, initializing lazily if needed. */
export async function getDatabase(): Promise<SQLiteDatabase> {
  return initDatabase();
}

/** Closes the database connection and resets the singleton handle. */
export async function closeDatabase(): Promise<void> {
  if (dbInstance) {
    const db = dbInstance;
    dbInstance = null;
    initPromise = null;
    await db.closeAsync();
  }
}
