import type { SQLiteDatabase } from 'expo-sqlite';
import { safeAsyncStorage } from '@/utils/safeAsyncStorage';
import {
  AES_256_KEY_BYTES,
  GCM_IV_BYTES,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  formatRecoveryKey,
  hexToBytes,
  isEncryptedBackupEnvelope,
  openBackupBytes,
  parseRecoveryKey,
  sealBackupBytes,
} from '@/utils/aesGcm';

export const BACKUP_FOLDER_NAME = 'backups';
export const SNAPSHOT_PREFIX = 'ipovault_backup_';
export const PRE_RESTORE_PREFIX = 'ipovault_pre_restore_';
export const SNAPSHOT_EXT = '.ipovaultbak';
export const LEGACY_SNAPSHOT_EXT = '.db';
export const ACTIVE_DB_NAME = 'ipo_tracker.db';
export const MAX_LOCAL_SNAPSHOTS = 5;
export const MUTATION_SNAPSHOT_DEBOUNCE_MS = 5000;
export const STARTUP_SNAPSHOT_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const LAST_LOCAL_SNAPSHOT_TS_KEY = 'ipovault_last_local_snapshot_ts';
export const BACKUP_MASTER_KEY_SECURE_STORE_KEY = 'ipovault_backup_master_key_v1';
export const SAF_BACKUP_DIR_URI_KEY = 'ipovault_saf_backup_dir_uri';

// "SQLite format 3\0" in base64 (first 16 bytes of every valid SQLite3 file)
const SQLITE_HEADER_BASE64_PREFIX = 'U1FMaXRlIGZvcm1hdCAzAA';
// "IPOVBAK1" in base64 (first 7.5 bytes -> "SVBPVkJBSz", invariant across any IV[0])
const ENCRYPTED_HEADER_BASE64_PREFIX = 'SVBPVkJBSz';

const isDev = typeof __DEV__ !== 'undefined' ? Boolean(__DEV__) : process.env.NODE_ENV !== 'production';

export type SnapshotReason = 'mutation' | 'startup' | 'manual';

export interface LocalSnapshotInfo {
  fileName: string;
  fileUri: string;
  timestamp: number;
  sizeBytes: number;
  isPreRestore: boolean;
  isEncrypted: boolean;
}

export interface CreateSnapshotResult {
  success: boolean;
  fileName?: string;
  fileUri?: string;
  sizeBytes?: number;
  timestamp?: number;
  reason?: SnapshotReason;
  encrypted?: boolean;
  safMirrored?: boolean;
  safError?: string;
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
  safDirectoryUri: string | null;
}

export interface BackupFsAdapter {
  documentDirectory: string | null;
  getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number; isDirectory?: boolean; modificationTime?: number }>;
  makeDirectoryAsync: (uri: string, options?: { intermediates?: boolean }) => Promise<void>;
  readDirectoryAsync: (uri: string) => Promise<string[]>;
  copyAsync: (options: { from: string; to: string }) => Promise<void>;
  deleteAsync: (uri: string, options?: { idempotent?: boolean }) => Promise<void>;
  readAsStringAsync?: (uri: string, options?: { encoding?: any; length?: number; position?: number }) => Promise<string>;
  writeAsStringAsync?: (uri: string, contents: string, options?: { encoding?: any }) => Promise<void>;
}

export interface BackupStorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem?: (key: string) => Promise<void>;
}

export interface BackupSecureStoreAdapter {
  getItemAsync: (key: string, options?: { requireAuthentication?: boolean }) => Promise<string | null>;
  setItemAsync: (key: string, value: string, options?: { requireAuthentication?: boolean }) => Promise<void>;
}

export interface BackupSafAdapter {
  requestDirectoryPermissionsAsync: () => Promise<{ granted: boolean; directoryUri?: string }>;
  readDirectoryAsync: (dirUri: string) => Promise<string[]>;
  createFileAsync: (parentUri: string, fileName: string, mimeType: string) => Promise<string>;
  writeAsStringAsync: (fileUri: string, contents: string, options?: { encoding?: any }) => Promise<void>;
  readAsStringAsync: (fileUri: string, options?: { encoding?: any }) => Promise<string>;
  deleteAsync: (fileUri: string, options?: { idempotent?: boolean }) => Promise<void>;
}

export interface BackupServiceOptions {
  fs?: BackupFsAdapter;
  storage?: BackupStorageAdapter;
  secureStore?: BackupSecureStoreAdapter;
  saf?: BackupSafAdapter;
  randomBytes?: (count: number) => Promise<Uint8Array>;
  isPreRestore?: boolean;
  maxSnapshots?: number;
  skipHeaderCheck?: boolean;
  encrypt?: boolean;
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
    writeAsStringAsync: FS.writeAsStringAsync,
  };
}

function getDefaultStorage(): BackupStorageAdapter {
  return safeAsyncStorage;
}

function getDefaultSecureStore(): BackupSecureStoreAdapter {
  const SecureStore = require('expo-secure-store');
  return {
    getItemAsync: SecureStore.getItemAsync,
    setItemAsync: SecureStore.setItemAsync,
  };
}

function getDefaultSaf(): BackupSafAdapter | null {
  try {
    const FS = require('expo-file-system/legacy');
    if (!FS?.StorageAccessFramework) return null;
    return {
      requestDirectoryPermissionsAsync: FS.StorageAccessFramework.requestDirectoryPermissionsAsync,
      readDirectoryAsync: FS.StorageAccessFramework.readDirectoryAsync,
      createFileAsync: FS.StorageAccessFramework.createFileAsync,
      writeAsStringAsync: (uri: string, contents: string, options?: any) =>
        FS.writeAsStringAsync(uri, contents, options),
      readAsStringAsync: (uri: string, options?: any) =>
        FS.readAsStringAsync(uri, options),
      deleteAsync: (uri: string, options?: any) =>
        FS.StorageAccessFramework.deleteAsync
          ? FS.StorageAccessFramework.deleteAsync(uri, options)
          : FS.deleteAsync(uri, options),
    };
  } catch {
    return null;
  }
}

async function defaultRandomBytes(count: number): Promise<Uint8Array> {
  try {
    const Crypto = require('expo-crypto');
    if (typeof Crypto.getRandomBytesAsync === 'function') {
      return await Crypto.getRandomBytesAsync(count);
    }
    if (typeof Crypto.getRandomBytes === 'function') {
      return Crypto.getRandomBytes(count);
    }
  } catch {}
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint8Array(count);
    globalThis.crypto.getRandomValues(buf);
    return buf;
  }
  // Last-resort non-Node fallback for stripped test environments
  const fallback = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    fallback[i] = Math.floor(Math.random() * 256);
  }
  return fallback;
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

export function isSnapshotFilename(name: string): boolean {
  const isPrefix = name.startsWith(SNAPSHOT_PREFIX) || name.startsWith(PRE_RESTORE_PREFIX);
  const isExt = name.endsWith(SNAPSHOT_EXT) || name.endsWith(LEGACY_SNAPSHOT_EXT);
  return isPrefix && isExt;
}

export function isRegularSnapshotFilename(name: string): boolean {
  return name.startsWith(SNAPSHOT_PREFIX) && (name.endsWith(SNAPSHOT_EXT) || name.endsWith(LEGACY_SNAPSHOT_EXT));
}

export function parseSnapshotTimestamp(fileName: string): number {
  const decoded = (() => {
    try {
      return decodeURIComponent(fileName);
    } catch {
      return fileName;
    }
  })();
  const match = decoded.match(/(?:ipovault_backup_|ipovault_pre_restore_)(\d+)(?:_\d+)?\.(?:ipovaultbak|db)$/);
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

// ── Keystore-Backed Master Key & Recovery Key Management ─────────────────────

export async function getOrCreateBackupMasterKey(
  options?: Pick<BackupServiceOptions, 'secureStore' | 'randomBytes'>
): Promise<Uint8Array> {
  const secureStore = options?.secureStore ?? getDefaultSecureStore();
  const existingHex = await secureStore.getItemAsync(BACKUP_MASTER_KEY_SECURE_STORE_KEY, {
    requireAuthentication: false,
  });

  if (existingHex && /^[0-9a-fA-F]{64}$/.test(existingHex.trim())) {
    return hexToBytes(existingHex.trim());
  }

  const rng = options?.randomBytes ?? defaultRandomBytes;
  const newKey = await rng(AES_256_KEY_BYTES);
  await secureStore.setItemAsync(BACKUP_MASTER_KEY_SECURE_STORE_KEY, bytesToHex(newKey), {
    requireAuthentication: false,
  });
  return newKey;
}

export async function exportBackupRecoveryKey(
  options?: Pick<BackupServiceOptions, 'secureStore' | 'randomBytes'>
): Promise<string> {
  const key = await getOrCreateBackupMasterKey(options);
  return formatRecoveryKey(key);
}

export async function importBackupRecoveryKey(
  recoveryKeyInput: string,
  options?: Pick<BackupServiceOptions, 'secureStore'>
): Promise<Uint8Array> {
  const keyBytes = parseRecoveryKey(recoveryKeyInput);
  const secureStore = options?.secureStore ?? getDefaultSecureStore();
  await secureStore.setItemAsync(BACKUP_MASTER_KEY_SECURE_STORE_KEY, bytesToHex(keyBytes), {
    requireAuthentication: false,
  });
  return keyBytes;
}

// ── SAF External Directory Helpers ───────────────────────────────────────────

export async function getSafBackupDirectoryUri(
  storage: BackupStorageAdapter = getDefaultStorage()
): Promise<string | null> {
  try {
    const uri = await storage.getItem(SAF_BACKUP_DIR_URI_KEY);
    return uri && uri.trim().length > 0 ? uri.trim() : null;
  } catch {
    return null;
  }
}

export async function setSafBackupDirectoryUri(
  uri: string | null,
  storage: BackupStorageAdapter = getDefaultStorage()
): Promise<void> {
  if (!uri) {
    if (storage.removeItem) {
      await storage.removeItem(SAF_BACKUP_DIR_URI_KEY);
    } else {
      await storage.setItem(SAF_BACKUP_DIR_URI_KEY, '');
    }
    return;
  }
  await storage.setItem(SAF_BACKUP_DIR_URI_KEY, uri);
}

export async function requestAndSaveSafBackupDirectory(
  options?: Pick<BackupServiceOptions, 'saf' | 'storage'>
): Promise<{ granted: boolean; directoryUri?: string }> {
  const saf = options?.saf ?? getDefaultSaf();
  const storage = options?.storage ?? getDefaultStorage();
  if (!saf) return { granted: false };

  const perm = await saf.requestDirectoryPermissionsAsync();
  if (perm.granted && perm.directoryUri) {
    await setSafBackupDirectoryUri(perm.directoryUri, storage);
    return { granted: true, directoryUri: perm.directoryUri };
  }
  return { granted: false };
}

export async function mirrorSnapshotToSaf(
  fileName: string,
  base64Payload: string,
  safDirUri: string,
  options?: Pick<BackupServiceOptions, 'saf' | 'maxSnapshots'>
): Promise<{ mirrored: boolean; deletedFromSaf: string[]; error?: string }> {
  const saf = options?.saf ?? getDefaultSaf();
  const maxSnapshots = options?.maxSnapshots ?? MAX_LOCAL_SNAPSHOTS;
  if (!saf) {
    return { mirrored: false, deletedFromSaf: [], error: 'StorageAccessFramework unavailable.' };
  }

  try {
    const createdUri = await saf.createFileAsync(safDirUri, fileName, 'application/octet-stream');
    await saf.writeAsStringAsync(createdUri, base64Payload, { encoding: 'base64' });

    // Enforce rolling cap in SAF folder
    const deletedFromSaf: string[] = [];
    try {
      const entries = await saf.readDirectoryAsync(safDirUri);
      const regularEntries = entries
        .filter((uri) => {
          const ts = parseSnapshotTimestamp(uri);
          return ts > 0 && !decodeURIComponent(uri).includes(PRE_RESTORE_PREFIX);
        })
        .sort((a, b) => parseSnapshotTimestamp(b) - parseSnapshotTimestamp(a));

      const toPrune = regularEntries.slice(maxSnapshots);
      for (const oldUri of toPrune) {
        try {
          await saf.deleteAsync(oldUri, { idempotent: true });
          deletedFromSaf.push(oldUri);
        } catch {}
      }
    } catch {}

    return { mirrored: true, deletedFromSaf };
  } catch (err: any) {
    return {
      mirrored: false,
      deletedFromSaf: [],
      error: err?.message || 'Failed to mirror snapshot to external folder.',
    };
  }
}

// ── Snapshot Validation & Retention ──────────────────────────────────────────

export function isValidSqliteBytes(bytes: Uint8Array): boolean {
  const magic = 'SQLite format 3\0';
  if (bytes.length < magic.length) return false;
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic.charCodeAt(i)) return false;
  }
  return true;
}

export async function isValidSnapshotFile(
  fileUri: string,
  fs: BackupFsAdapter,
  skipHeaderCheck = false
): Promise<{ valid: boolean; sizeBytes: number; isEncrypted: boolean }> {
  const isEncryptedExt = fileUri.endsWith(SNAPSHOT_EXT);
  try {
    const info = await fs.getInfoAsync(fileUri);
    if (!info.exists || (info.size ?? 0) <= 0) {
      return { valid: false, sizeBytes: 0, isEncrypted: isEncryptedExt };
    }
    const sizeBytes = info.size ?? 0;
    if (!skipHeaderCheck && fs.readAsStringAsync) {
      try {
        const headerBase64 = await fs.readAsStringAsync(fileUri, {
          encoding: 'base64',
          position: 0,
          length: 16,
        });
        if (headerBase64) {
          if (headerBase64.startsWith(ENCRYPTED_HEADER_BASE64_PREFIX)) {
            return { valid: true, sizeBytes, isEncrypted: true };
          }
          if (headerBase64.startsWith(SQLITE_HEADER_BASE64_PREFIX)) {
            return { valid: true, sizeBytes, isEncrypted: false };
          }
          return { valid: false, sizeBytes, isEncrypted: isEncryptedExt };
        }
      } catch {
        // Fall back to size check if partial base64 read is unsupported
      }
    }
    return { valid: true, sizeBytes, isEncrypted: isEncryptedExt };
  } catch {
    return { valid: false, sizeBytes: 0, isEncrypted: isEncryptedExt };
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
    .filter(isRegularSnapshotFilename)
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
        isEncrypted: check.isEncrypted,
      });
    } else {
      invalidFiles.push(fileUri);
    }
  }

  const deleted: string[] = [];
  for (const corruptUri of invalidFiles) {
    try {
      await fs.deleteAsync(corruptUri, { idempotent: true });
      deleted.push(corruptUri);
    } catch {}
  }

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
 * Creates an atomic, Keystore-encrypted SQLite snapshot (`.ipovaultbak`) via `VACUUM INTO` + AES-256-GCM.
 * Also mirrors to the user's granted SAF external directory when configured.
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
  const shouldEncrypt = options?.encrypt !== false;

  if (!fs.documentDirectory) {
    return { success: false, error: 'Document directory is unavailable.' };
  }

  isSnapshotInProgress = true;
  let tempDbUri: string | null = null;

  try {
    const dir = await ensureBackupsDir(fs);
    const nowTs = Date.now();
    const prefix = options?.isPreRestore ? PRE_RESTORE_PREFIX : SNAPSHOT_PREFIX;
    const ext = shouldEncrypt ? SNAPSHOT_EXT : LEGACY_SNAPSHOT_EXT;

    let fileName = `${prefix}${nowTs}${ext}`;
    let fileUri = `${dir}${fileName}`;
    let suffix = 1;
    while ((await fs.getInfoAsync(fileUri)).exists) {
      fileName = `${prefix}${nowTs}_${suffix}${ext}`;
      fileUri = `${dir}${fileName}`;
      suffix++;
    }

    tempDbUri = shouldEncrypt ? `${dir}.tmp_${nowTs}_${suffix}.db` : fileUri;
    const rawTempPath = tempDbUri.replace(/^file:\/\//, '');
    const escapedTempPath = rawTempPath.replace(/'/g, "''");

    let createdViaVacuum = false;
    try {
      await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {}

    try {
      await db.execAsync(`VACUUM INTO '${escapedTempPath}';`);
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
      await fs.copyAsync({ from: activeDbPath, to: tempDbUri });
    }

    let finalBase64ForSaf: string | null = null;

    if (shouldEncrypt) {
      if (!fs.readAsStringAsync || !fs.writeAsStringAsync) {
        return { success: false, error: 'FileSystem base64 read/write required for snapshot encryption.' };
      }
      const plainB64 = await fs.readAsStringAsync(tempDbUri, { encoding: 'base64' });
      const plainBytes = base64ToBytes(plainB64);

      if (!skipHeaderCheck && !isValidSqliteBytes(plainBytes)) {
        await fs.deleteAsync(tempDbUri, { idempotent: true });
        return { success: false, error: 'Source SQLite snapshot failed header validation.' };
      }

      const masterKey = await getOrCreateBackupMasterKey(options);
      const rng = options?.randomBytes ?? defaultRandomBytes;
      const iv = await rng(GCM_IV_BYTES);
      const sealedBytes = sealBackupBytes(plainBytes, masterKey, iv);
      finalBase64ForSaf = bytesToBase64(sealedBytes);

      await fs.writeAsStringAsync(fileUri, finalBase64ForSaf, { encoding: 'base64' });
      await fs.deleteAsync(tempDbUri, { idempotent: true });
      tempDbUri = null;
    }

    const validation = await isValidSnapshotFile(fileUri, fs, skipHeaderCheck);
    if (!validation.valid) {
      await fs.deleteAsync(fileUri, { idempotent: true });
      return { success: false, error: 'Generated snapshot failed integrity validation.' };
    }

    let safMirrored = false;
    let safError: string | undefined;

    if (!options?.isPreRestore) {
      await enforceRollingRetention(fs, maxSnapshots, skipHeaderCheck);
      await storage.setItem(LAST_LOCAL_SNAPSHOT_TS_KEY, String(nowTs));

      const safDirUri = await getSafBackupDirectoryUri(storage);
      if (safDirUri && finalBase64ForSaf) {
        const safRes = await mirrorSnapshotToSaf(fileName, finalBase64ForSaf, safDirUri, {
          saf: options?.saf,
          maxSnapshots,
        });
        safMirrored = safRes.mirrored;
        safError = safRes.error;
      }
    }

    await notifyListeners(options);

    if (isDev) {
      console.log(
        `[localBackupService] Created ${reason} snapshot: ${fileName} (${validation.sizeBytes} bytes, encrypted=${shouldEncrypt}, saf=${safMirrored})`
      );
    }

    return {
      success: true,
      fileName,
      fileUri,
      sizeBytes: validation.sizeBytes,
      timestamp: nowTs,
      reason,
      encrypted: shouldEncrypt,
      safMirrored,
      safError,
    };
  } catch (err: any) {
    if (tempDbUri) {
      try {
        await fs.deleteAsync(tempDbUri, { idempotent: true });
      } catch {}
    }
    if (isDev) console.error('[localBackupService] createLocalSnapshot failed:', err);
    return {
      success: false,
      error: err?.message || 'Failed to create local SQLite snapshot.',
    };
  } finally {
    isSnapshotInProgress = false;
  }
}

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

export async function listLocalSnapshots(options?: BackupServiceOptions): Promise<LocalSnapshotInfo[]> {
  const fs = options?.fs ?? getDefaultFs();
  if (!fs.documentDirectory) return [];

  const dir = getBackupsDir(fs);
  const dirInfo = await fs.getInfoAsync(dir);
  if (!dirInfo.exists) return [];

  const entries = await fs.readDirectoryAsync(dir);
  const snapshotFiles = entries.filter(isSnapshotFilename);

  const results: LocalSnapshotInfo[] = [];
  for (const fileName of snapshotFiles) {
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
      isEncrypted: fileName.endsWith(SNAPSHOT_EXT),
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
  const safDirectoryUri = await getSafBackupDirectoryUri(storage);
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
    safDirectoryUri,
  };
}

/**
 * Restores the active SQLite database from an encrypted `.ipovaultbak` (or legacy `.db`) snapshot.
 * 1. Decrypts (using Keystore key or supplied `recoveryKey`) and validates the SQLite header.
 * 2. Creates a pre-restore safety snapshot first.
 * 3. Closes active DB, removes WAL/SHM sidecars, copies decrypted DB into place, and triggers reload.
 */
export async function restoreFromLocalSnapshot(
  db: SQLiteDatabase | null | undefined,
  fileUri: string,
  options?: BackupServiceOptions & { reloadDatabase?: () => void; recoveryKey?: string }
): Promise<RestoreSnapshotResult> {
  if (!db) {
    return { success: false, error: 'Database handle is not ready.' };
  }
  if (!fileUri) {
    return { success: false, error: 'No snapshot file selected.' };
  }

  const fs = options?.fs ?? getDefaultFs();
  const skipHeaderCheck = options?.skipHeaderCheck ?? false;

  let decryptedTempUri: string | null = null;
  let sourceDbUriToCopy = fileUri;

  try {
    // 1. If encrypted (.ipovaultbak or IPOVBAK1 header), decrypt and validate SQLite header BEFORE closing active DB
    if (fs.readAsStringAsync && fs.writeAsStringAsync) {
      const rawB64 = await fs.readAsStringAsync(fileUri, { encoding: 'base64' });
      const rawBytes = base64ToBytes(rawB64);

      if (isEncryptedBackupEnvelope(rawBytes)) {
        let decryptionKey: Uint8Array;
        try {
          decryptionKey = options?.recoveryKey
            ? parseRecoveryKey(options.recoveryKey)
            : await getOrCreateBackupMasterKey(options);
        } catch {
          return {
            success: false,
            error: 'Invalid recovery key format. Please enter the full IPOV-... recovery key you exported earlier.',
          };
        }

        let plainBytes: Uint8Array;
        try {
          plainBytes = openBackupBytes(rawBytes, decryptionKey);
        } catch {
          return {
            success: false,
            error: options?.recoveryKey
              ? 'Incorrect recovery key for this backup file. Please check your key and try again.'
              : 'Could not decrypt this backup with the current device key. If you reinstalled or switched phones, enter your exported Backup Recovery Key.',
          };
        }
        if (!skipHeaderCheck && !isValidSqliteBytes(plainBytes)) {
          return { success: false, error: 'Decrypted payload is not a valid SQLite database.' };
        }

        const dir = await ensureBackupsDir(fs);
        decryptedTempUri = `${dir}.restore_decrypted_${Date.now()}.db`;
        await fs.writeAsStringAsync(decryptedTempUri, bytesToBase64(plainBytes), { encoding: 'base64' });
        sourceDbUriToCopy = decryptedTempUri;
      } else if (!skipHeaderCheck && !isValidSqliteBytes(rawBytes)) {
        return { success: false, error: 'Selected snapshot file is not a valid SQLite database or encrypted backup.' };
      }
    } else {
      const check = await isValidSnapshotFile(fileUri, fs, skipHeaderCheck);
      if (!check.valid) {
        return { success: false, error: 'Selected snapshot file is missing or corrupted.' };
      }
    }

    // 2. Create a pre-restore safety snapshot
    const preRestore = await createLocalSnapshot(db, 'manual', {
      ...options,
      isPreRestore: true,
    });
    if (!preRestore.success) {
      if (decryptedTempUri) await fs.deleteAsync(decryptedTempUri, { idempotent: true });
      return {
        success: false,
        error: preRestore.error || 'Could not create pre-restore safety snapshot.',
      };
    }

    // 3. Checkpoint, close, replace DB file, and reload provider
    cancelDebouncedLocalSnapshot();
    const activeDbPath = getActiveDbPath(fs);

    try {
      await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {}
    try {
      await db.closeAsync();
    } catch {}

    await fs.deleteAsync(`${activeDbPath}-wal`, { idempotent: true });
    await fs.deleteAsync(`${activeDbPath}-shm`, { idempotent: true });
    await fs.deleteAsync(activeDbPath, { idempotent: true });
    await fs.copyAsync({ from: sourceDbUriToCopy, to: activeDbPath });

    if (decryptedTempUri) {
      await fs.deleteAsync(decryptedTempUri, { idempotent: true });
    }

    options?.reloadDatabase?.();

    return {
      success: true,
      preRestoreUri: preRestore.fileUri,
      restoredFromUri: fileUri,
    };
  } catch (err: any) {
    if (decryptedTempUri) {
      try {
        await fs.deleteAsync(decryptedTempUri, { idempotent: true });
      } catch {}
    }
    if (isDev) console.error('[localBackupService] restoreFromLocalSnapshot failed:', err);
    return {
      success: false,
      error: err?.message || 'Failed to restore SQLite database from snapshot.',
    };
  }
}
