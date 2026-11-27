import type { SQLiteDatabase } from 'expo-sqlite';
import { safeAsyncStorage } from '@/utils/safeAsyncStorage';

export const BACKUP_FOLDER_NAME = 'backups';
export const SNAPSHOT_PREFIX = 'ipovault_backup_';
export const PRE_RESTORE_PREFIX = 'ipovault_pre_restore_';
export const SNAPSHOT_EXT = '.db';
export const ACTIVE_DB_NAME = 'ipo_tracker.db';
export const MAX_LOCAL_SNAPSHOTS = 5;
export const MUTATION_SNAPSHOT_DEBOUNCE_MS = 5000;
export const STARTUP_SNAPSHOT_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const LAST_LOCAL_SNAPSHOT_TS_KEY = 'ipovault_last_local_snapshot_ts';

// "SQLite format 3\0" in base64 (first 16 bytes of every valid SQLite3 file)
const SQLITE_HEADER_BASE64_PREFIX = 'U1FMaXRlIGZvcm1hdCAzAA';

const isDev = typeof __DEV__ !== 'undefined' ? Boolean(__DEV__) : process.env.NODE_ENV !== 'production';

export type SnapshotReason = 'mutation' | 'startup' | 'manual';

export interface LocalSnapshotInfo {
  fileName: string;
  fileUri: string;
  timestamp: number;
  sizeBytes: number;
  isPreRestore: boolean;
}

export interface CreateSnapshotResult {
  success: boolean;
  fileName?: string;
  fileUri?: string;
  sizeBytes?: number;
  timestamp?: number;
  reason?: SnapshotReason;
  error?: string;
}

export interface RestoreSnapshotResult {
  success: boolean;
  preRestoreUri?: string;
  restoredFromUri?: string;
  error?: string;
}

export interface LocalBackupSummary {
  lastSnapshotAt: number | null;
  snapshotCount: number;
  maxSnapshots: number;
  snapshots: LocalSnapshotInfo[];
}

export interface BackupFsAdapter {
  documentDirectory: string | null;
  getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number; isDirectory?: boolean; modificationTime?: number }>;
  makeDirectoryAsync: (uri: string, options?: { intermediates?: boolean }) => Promise<void>;
  readDirectoryAsync: (uri: string) => Promise<string[]>;
  copyAsync: (options: { from: string; to: string }) => Promise<void>;
  deleteAsync: (uri: string, options?: { idempotent?: boolean }) => Promise<void>;
  readAsStringAsync?: (uri: string, options?: { encoding?: any; length?: number; position?: number }) => Promise<string>;
}

export interface BackupStorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
}

export interface BackupServiceOptions {
  fs?: BackupFsAdapter;
  storage?: BackupStorageAdapter;
  isPreRestore?: boolean;
  maxSnapshots?: number;
  skipHeaderCheck?: boolean;
}

function getDefaultFs(): BackupFsAdapter {
  const FS = require('expo-file-system/legacy');
  return {
    documentDirectory: FS.documentDirectory ?? null,
    getInfoAsync: FS.getInfoAsync,
    makeDirectoryAsync: FS.makeDirectoryAsync,
    readDirectoryAsync: FS.readDirectoryAsync,
    copyAsync: FS.copyAsync,
    deleteAsync: FS.deleteAsync,
    readAsStringAsync: FS.readAsStringAsync,
  };
}

function getDefaultStorage(): BackupStorageAdapter {
  return safeAsyncStorage;
}

function getBackupsDir(fs: BackupFsAdapter): string {
  const base = fs.documentDirectory || '';
  const normalized = base.endsWith('/') ? base : `${base}/`;
  return `${normalized}${BACKUP_FOLDER_NAME}/`;
}

function getActiveDbPath(fs: BackupFsAdapter): string {
  const base = fs.documentDirectory || '';
  const normalized = base.endsWith('/') ? base : `${base}/`;
  return `${normalized}SQLite/${ACTIVE_DB_NAME}`;
}

export function parseSnapshotTimestamp(fileName: string): number {
  const match = fileName.match(/(?:ipovault_backup_|ipovault_pre_restore_)(\d+)(?:_\d+)?\.db$/);
  if (match && match[1]) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

async function ensureBackupsDir(fs: BackupFsAdapter): Promise<string> {
  const dir = getBackupsDir(fs);
  const info = await fs.getInfoAsync(dir);
  if (!info.exists) {
    await fs.makeDirectoryAsync(dir, { intermediates: true });
  }
  return dir;
}

export async function isValidSnapshotFile(
  fileUri: string,
  fs: BackupFsAdapter,
  skipHeaderCheck = false
): Promise<{ valid: boolean; sizeBytes: number }> {
  try {
    const info = await fs.getInfoAsync(fileUri);
    if (!info.exists || (info.size ?? 0) <= 0) {
      return { valid: false, sizeBytes: 0 };
    }
    const sizeBytes = info.size ?? 0;
    if (!skipHeaderCheck && fs.readAsStringAsync) {
      try {
        const headerBase64 = await fs.readAsStringAsync(fileUri, {
          encoding: 'base64',
          position: 0,
          length: 16,
        });
        if (headerBase64 && !headerBase64.startsWith(SQLITE_HEADER_BASE64_PREFIX)) {
          return { valid: false, sizeBytes };
        }
      } catch {
        // Some test mocks or legacy platforms may not support partial base64 reads; fall back to size check
      }
    }
    return { valid: true, sizeBytes };
  } catch {
    return { valid: false, sizeBytes: 0 };
  }
}

/**
 * Enforces rolling retention policy: keeps the latest `maxSnapshots` valid snapshots
 * (never pruning older backups unless the newest snapshots pass integrity checks).
 */
export async function enforceRollingRetention(
  fs: BackupFsAdapter,
  maxSnapshots: number = MAX_LOCAL_SNAPSHOTS,
  skipHeaderCheck = false
): Promise<{ kept: LocalSnapshotInfo[]; deleted: string[] }> {
  const dir = getBackupsDir(fs);
  const dirInfo = await fs.getInfoAsync(dir);
  if (!dirInfo.exists) return { kept: [], deleted: [] };

  const entries = await fs.readDirectoryAsync(dir);
  const snapshotFiles = entries
    .filter((name) => name.startsWith(SNAPSHOT_PREFIX) && name.endsWith(SNAPSHOT_EXT))
    .sort((a, b) => {
      const tsDiff = parseSnapshotTimestamp(b) - parseSnapshotTimestamp(a);
      if (tsDiff !== 0) return tsDiff;
      return b.localeCompare(a);
    });

  const validSnapshots: LocalSnapshotInfo[] = [];
  const invalidFiles: string[] = [];

  for (const fileName of snapshotFiles) {
    const fileUri = `${dir}${fileName}`;
    const check = await isValidSnapshotFile(fileUri, fs, skipHeaderCheck);
    if (check.valid) {
      validSnapshots.push({
        fileName,
        fileUri,
        timestamp: parseSnapshotTimestamp(fileName),
        sizeBytes: check.sizeBytes,
        isPreRestore: false,
      });
    } else {
      invalidFiles.push(fileUri);
    }
  }

  // Delete corrupt/empty snapshots first
  const deleted: string[] = [];
  for (const corruptUri of invalidFiles) {
    try {
      await fs.deleteAsync(corruptUri, { idempotent: true });
      deleted.push(corruptUri);
    } catch {}
  }

  // Only prune older valid snapshots beyond `maxSnapshots`
  const kept = validSnapshots.slice(0, maxSnapshots);
  const toPrune = validSnapshots.slice(maxSnapshots);

  for (const oldSnap of toPrune) {
    try {
      await fs.deleteAsync(oldSnap.fileUri, { idempotent: true });
      deleted.push(oldSnap.fileUri);
    } catch (err) {
      if (isDev) console.warn('[localBackupService] Failed to prune old snapshot:', oldSnap.fileName, err);
    }
  }

  return { kept, deleted };
}

// ── Live Listeners & Debounce State ──────────────────────────────────────────

type BackupListener = (summary: LocalBackupSummary) => void;
const listeners = new Set<BackupListener>();
let mutationDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let isSnapshotInProgress = false;

export function subscribeLocalBackupStatus(listener: BackupListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function notifyListeners(options?: BackupServiceOptions): Promise<void> {
  if (listeners.size === 0) return;
  try {
    const summary = await getLocalBackupSummary(options);
    for (const listener of listeners) {
      listener(summary);
    }
  } catch {}
}

/**
 * Creates an atomic binary SQLite snapshot via `VACUUM INTO` (with WAL checkpoint + binary copy fallback).
 */
export async function createLocalSnapshot(
  db: SQLiteDatabase | null | undefined,
  reason: SnapshotReason = 'manual',
  options?: BackupServiceOptions
): Promise<CreateSnapshotResult> {
  if (!db) {
    return { success: false, error: 'Database handle is not ready.' };
  }

  if (isSnapshotInProgress && !options?.isPreRestore) {
    return { success: false, error: 'A local snapshot is already in progress.' };
  }

  const fs = options?.fs ?? getDefaultFs();
  const storage = options?.storage ?? getDefaultStorage();
  const maxSnapshots = options?.maxSnapshots ?? MAX_LOCAL_SNAPSHOTS;
  const skipHeaderCheck = options?.skipHeaderCheck ?? false;

  if (!fs.documentDirectory) {
    return { success: false, error: 'Document directory is unavailable.' };
  }

  isSnapshotInProgress = true;
  try {
    const dir = await ensureBackupsDir(fs);
    const nowTs = Date.now();
    const prefix = options?.isPreRestore ? PRE_RESTORE_PREFIX : SNAPSHOT_PREFIX;
    let fileName = `${prefix}${nowTs}${SNAPSHOT_EXT}`;
    let fileUri = `${dir}${fileName}`;

    // Ensure unique filename if called multiple times within the same millisecond
    let suffix = 1;
    while ((await fs.getInfoAsync(fileUri)).exists) {
      fileName = `${prefix}${nowTs}_${suffix}${SNAPSHOT_EXT}`;
      fileUri = `${dir}${fileName}`;
      suffix++;
    }

    const rawPath = fileUri.replace(/^file:\/\//, '');
    const escapedPath = rawPath.replace(/'/g, "''");

    let createdViaVacuum = false;
    try {
      await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Non-fatal if WAL checkpoint is not supported in test mock
    }

    try {
      await db.execAsync(`VACUUM INTO '${escapedPath}';`);
      createdViaVacuum = true;
    } catch (vacuumErr) {
      if (isDev) console.warn('[localBackupService] VACUUM INTO failed, attempting binary copy fallback:', vacuumErr);
    }

    if (!createdViaVacuum) {
      const activeDbPath = getActiveDbPath(fs);
      const activeInfo = await fs.getInfoAsync(activeDbPath);
      if (!activeInfo.exists) {
        return { success: false, error: 'Active SQLite database file not found for copy fallback.' };
      }
      await fs.copyAsync({ from: activeDbPath, to: fileUri });
    }

    const validation = await isValidSnapshotFile(fileUri, fs, skipHeaderCheck);
    if (!validation.valid) {
      await fs.deleteAsync(fileUri, { idempotent: true });
      return { success: false, error: 'Generated snapshot failed integrity validation.' };
    }

    if (!options?.isPreRestore) {
      await enforceRollingRetention(fs, maxSnapshots, skipHeaderCheck);
      await storage.setItem(LAST_LOCAL_SNAPSHOT_TS_KEY, String(nowTs));
    }

    await notifyListeners(options);

    if (isDev) {
      console.log(`[localBackupService] Created ${reason} snapshot: ${fileName} (${validation.sizeBytes} bytes)`);
    }

    return {
      success: true,
      fileName,
      fileUri,
      sizeBytes: validation.sizeBytes,
      timestamp: nowTs,
      reason,
    };
  } catch (err: any) {
    if (isDev) console.error('[localBackupService] createLocalSnapshot failed:', err);
    return {
      success: false,
      error: err?.message || 'Failed to create local SQLite snapshot.',
    };
  } finally {
    isSnapshotInProgress = false;
  }
}

/**
 * 5-second debounced snapshot trigger hooked into local write mutations.
 */
export function scheduleDebouncedLocalSnapshot(
  db: SQLiteDatabase | null | undefined,
  reason: SnapshotReason = 'mutation',
  delayMs: number = MUTATION_SNAPSHOT_DEBOUNCE_MS,
  options?: BackupServiceOptions
): void {
  if (!db) return;
  if (mutationDebounceTimer) {
    clearTimeout(mutationDebounceTimer);
  }
  mutationDebounceTimer = setTimeout(() => {
    mutationDebounceTimer = null;
    createLocalSnapshot(db, reason, options).catch((err) => {
      if (isDev) console.warn('[localBackupService] Debounced snapshot error:', err);
    });
  }, delayMs);
}

export function cancelDebouncedLocalSnapshot(): void {
  if (mutationDebounceTimer) {
    clearTimeout(mutationDebounceTimer);
    mutationDebounceTimer = null;
  }
}

/**
 * Checks on startup / foreground if >24 hours have passed since the last snapshot.
 */
export async function checkAndRunStartupSnapshot(
  db: SQLiteDatabase | null | undefined,
  options?: BackupServiceOptions
): Promise<CreateSnapshotResult | null> {
  if (!db) return null;
  const storage = options?.storage ?? getDefaultStorage();
  try {
    const rawTs = await storage.getItem(LAST_LOCAL_SNAPSHOT_TS_KEY);
    const lastTs = rawTs ? Number(rawTs) : 0;
    const now = Date.now();
    if (!lastTs || !Number.isFinite(lastTs) || now - lastTs >= STARTUP_SNAPSHOT_INTERVAL_MS) {
      return await createLocalSnapshot(db, 'startup', options);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Lists all valid local binary snapshots sorted newest first.
 */
export async function listLocalSnapshots(options?: BackupServiceOptions): Promise<LocalSnapshotInfo[]> {
  const fs = options?.fs ?? getDefaultFs();
  if (!fs.documentDirectory) return [];

  const dir = getBackupsDir(fs);
  const dirInfo = await fs.getInfoAsync(dir);
  if (!dirInfo.exists) return [];

  const entries = await fs.readDirectoryAsync(dir);
  const dbFiles = entries.filter(
    (name) => (name.startsWith(SNAPSHOT_PREFIX) || name.startsWith(PRE_RESTORE_PREFIX)) && name.endsWith(SNAPSHOT_EXT)
  );

  const results: LocalSnapshotInfo[] = [];
  for (const fileName of dbFiles) {
    const fileUri = `${dir}${fileName}`;
    const info = await fs.getInfoAsync(fileUri);
    if (!info.exists || (info.size ?? 0) <= 0) continue;
    const parsedTs = parseSnapshotTimestamp(fileName);
    results.push({
      fileName,
      fileUri,
      timestamp: parsedTs || (info.modificationTime ? Math.round(info.modificationTime * 1000) : 0),
      sizeBytes: info.size ?? 0,
      isPreRestore: fileName.startsWith(PRE_RESTORE_PREFIX),
    });
  }

  return results.sort((a, b) => b.timestamp - a.timestamp);
}

export async function getLocalBackupSummary(options?: BackupServiceOptions): Promise<LocalBackupSummary> {
  const storage = options?.storage ?? getDefaultStorage();
  const maxSnapshots = options?.maxSnapshots ?? MAX_LOCAL_SNAPSHOTS;
  const allSnapshots = await listLocalSnapshots(options);
  const regularSnapshots = allSnapshots.filter((s) => !s.isPreRestore);
  const rawTs = await storage.getItem(LAST_LOCAL_SNAPSHOT_TS_KEY);
  const storedTs = rawTs ? Number(rawTs) : 0;
  const lastSnapshotAt =
    regularSnapshots.length > 0
      ? Math.max(regularSnapshots[0].timestamp, Number.isFinite(storedTs) ? storedTs : 0)
      : Number.isFinite(storedTs) && storedTs > 0
      ? storedTs
      : null;

  return {
    lastSnapshotAt,
    snapshotCount: regularSnapshots.length,
    maxSnapshots,
    snapshots: allSnapshots,
  };
}

/**
 * Restores the active SQLite database from a binary `.db` snapshot.
 * 1. Validates target snapshot integrity.
 * 2. Creates a pre-restore safety snapshot first.
 * 3. Closes the active DB, removes WAL/SHM sidecars, copies the snapshot into place, and triggers DB reload.
 */
export async function restoreFromLocalSnapshot(
  db: SQLiteDatabase | null | undefined,
  fileUri: string,
  options?: BackupServiceOptions & { reloadDatabase?: () => void }
): Promise<RestoreSnapshotResult> {
  if (!db) {
    return { success: false, error: 'Database handle is not ready.' };
  }
  if (!fileUri) {
    return { success: false, error: 'No snapshot file selected.' };
  }

  const fs = options?.fs ?? getDefaultFs();
  const skipHeaderCheck = options?.skipHeaderCheck ?? false;

  const check = await isValidSnapshotFile(fileUri, fs, skipHeaderCheck);
  if (!check.valid) {
    return { success: false, error: 'Selected snapshot file is missing or corrupted.' };
  }

  // 1. Create a pre-restore safety snapshot
  const preRestore = await createLocalSnapshot(db, 'manual', {
    ...options,
    isPreRestore: true,
  });
  if (!preRestore.success) {
    return {
      success: false,
      error: preRestore.error || 'Could not create pre-restore safety snapshot.',
    };
  }

  // 2. Checkpoint, close, replace DB file, and reload provider
  cancelDebouncedLocalSnapshot();
  const activeDbPath = getActiveDbPath(fs);

  try {
    try {
      await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {}
    try {
      await db.closeAsync();
    } catch {}

    await fs.deleteAsync(`${activeDbPath}-wal`, { idempotent: true });
    await fs.deleteAsync(`${activeDbPath}-shm`, { idempotent: true });
    await fs.deleteAsync(activeDbPath, { idempotent: true });
    await fs.copyAsync({ from: fileUri, to: activeDbPath });

    options?.reloadDatabase?.();

    return {
      success: true,
      preRestoreUri: preRestore.fileUri,
      restoredFromUri: fileUri,
    };
  } catch (err: any) {
    if (isDev) console.error('[localBackupService] restoreFromLocalSnapshot failed:', err);
    return {
      success: false,
      preRestoreUri: preRestore.fileUri,
      error: err?.message || 'Failed to restore SQLite database from snapshot.',
    };
  }
}
