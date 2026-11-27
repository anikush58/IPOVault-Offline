import { safeAsyncStorage } from '@/utils/safeAsyncStorage';
import type { IPOVaultExportData } from './firestoreSyncService';

export const SYNC_PREFERENCES_STORAGE_KEY_PREFIX = 'ipovault_sync_preferences_';
export const PENDING_SELECTIVE_SYNC_KEY_PREFIX = 'ipovault_pending_selective_sync_';
export const SELECTIVE_SYNC_DEBOUNCE_MS = 3000;

const isDev = typeof __DEV__ !== 'undefined' ? Boolean(__DEV__) : process.env.NODE_ENV !== 'production';

export interface SyncPreferences {
  syncPreferences: boolean;
  syncTrackedIpos: boolean;
  syncAccountLabelsOnly: boolean;
  syncConfidentialPii: boolean;
  updatedAt: number; // epoch ms
}

export const DEFAULT_SYNC_PREFERENCES: SyncPreferences = {
  syncPreferences: true,
  syncTrackedIpos: true,
  syncAccountLabelsOnly: false,
  syncConfidentialPii: false,
  updatedAt: 0,
};

export type SelectiveSyncStateStatus = 'idle' | 'syncing' | 'synced' | 'offline_queued' | 'error';

export interface SelectiveSyncRuntimeState {
  status: SelectiveSyncStateStatus;
  lastSyncedAt: number | null;
  pendingOffline: boolean;
  error: string | null;
}

export interface SyncStorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
}

/**
 * Confidential PII keys that MUST NEVER leave the device when `syncConfidentialPii === false`.
 */
export const CONFIDENTIAL_PII_FIELDS = [
  'pan_number',
  'pan',
  'panNumber',
  'client_id',
  'clientId',
  'demat_id',
  'dematId',
  'dp_id',
  'dpId',
  'upi_id',
  'upiId',
  'tpin',
  'upi_app',
  'upiApp',
  'bank_name',
  'bankName',
  'broker_account_id',
  'brokerAccountId',
  'default_amount_blocked',
  'defaultAmountBlocked',
  'private_notes',
  'privateNotes',
] as const;

export type RecordClassification = 'confidential_local' | 'syncable_cloud';

export const DATA_CLASSIFICATION_MAP: Record<string, RecordClassification> = {
  'users_table.pan_number': 'confidential_local',
  'users_table.client_id': 'confidential_local',
  'users_table.upi_id': 'confidential_local',
  'users_table.tpin': 'confidential_local',
  'users_table.upi_app': 'confidential_local',
  'users_table.bank_name': 'confidential_local',
  'users_table.default_amount_blocked': 'confidential_local',
  'users_table.name': 'syncable_cloud',
  'users_table.broker': 'syncable_cloud',
  'users_table.avatar_url': 'syncable_cloud',
  'bank_accounts.*': 'confidential_local',
  'ipo_applications.bank_name': 'confidential_local',
  'ipo_applications.upi_app': 'confidential_local',
  'ipo_applications.broker_account_id': 'confidential_local',
  'ipo_applications.status': 'syncable_cloud',
  'ipo_applications.category': 'syncable_cloud',
  'ipo_listings.*': 'syncable_cloud',
  'ipo_allotments.*': 'syncable_cloud',
  'app_preferences.*': 'syncable_cloud',
};

// ── Timestamp & Tombstone Conflict Resolution ────────────────────────────────

export interface SyncTimestampedRecord {
  id: string;
  updatedAt?: number | null;
  updated_at?: string | number | null;
  deletedAt?: number | null;
  deleted_at?: string | number | null;
  [key: string]: any;
}

export function toEpochMs(value?: string | number | null): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  const numeric = Number(value);
  if (Number.isFinite(numeric) && /^\d+$/.test(String(value).trim())) {
    return numeric;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function getEffectiveUpdatedAt(record: Partial<SyncTimestampedRecord>): number {
  return Math.max(toEpochMs(record.updatedAt), toEpochMs(record.updated_at));
}

export function getEffectiveDeletedAt(record: Partial<SyncTimestampedRecord>): number {
  return Math.max(toEpochMs(record.deletedAt), toEpochMs(record.deleted_at));
}

export function isRecordDeleted(record: Partial<SyncTimestampedRecord> | null | undefined): boolean {
  if (!record) return false;
  return getEffectiveDeletedAt(record) > 0;
}

export function attachSyncTimestamps<T extends Record<string, any>>(
  record: T,
  nowMs: number = Date.now(),
  isDeleted = false
): T & { updatedAt: number; deletedAt: number | null; updated_at: string; deleted_at: string | null } {
  const existingUpdated = getEffectiveUpdatedAt(record);
  const existingDeleted = getEffectiveDeletedAt(record);
  const updatedAt = existingUpdated > 0 ? existingUpdated : nowMs;
  const deletedAt = isDeleted ? (existingDeleted > 0 ? existingDeleted : nowMs) : (existingDeleted > 0 ? existingDeleted : null);
  const updatedIso = typeof record.updated_at === 'string' && record.updated_at ? record.updated_at : new Date(updatedAt).toISOString();
  const deletedIso = deletedAt ? (typeof record.deleted_at === 'string' && record.deleted_at ? record.deleted_at : new Date(deletedAt).toISOString()) : null;

  return {
    ...record,
    updatedAt,
    deletedAt,
    updated_at: updatedIso,
    deleted_at: deletedIso,
  };
}

/**
 * Resolves a conflict between a local record and a remote Firestore record.
 * Enforces tombstone (`deletedAt`) precedence so deleted rows are never resurrected
 * by stale non-deleted copies.
 */
export function resolveRecordConflict<T extends SyncTimestampedRecord>(
  localRecord: T | null | undefined,
  remoteRecord: T | null | undefined
): { winner: T | null; source: 'local' | 'remote' | 'none'; isDeleted: boolean } {
  if (!localRecord && !remoteRecord) {
    return { winner: null, source: 'none', isDeleted: false };
  }
  if (!localRecord && remoteRecord) {
    return { winner: remoteRecord, source: 'remote', isDeleted: isRecordDeleted(remoteRecord) };
  }
  if (localRecord && !remoteRecord) {
    return { winner: localRecord, source: 'local', isDeleted: isRecordDeleted(localRecord) };
  }

  const local = localRecord!;
  const remote = remoteRecord!;

  const localDeletedAt = getEffectiveDeletedAt(local);
  const remoteDeletedAt = getEffectiveDeletedAt(remote);
  const localUpdatedAt = Math.max(getEffectiveUpdatedAt(local), localDeletedAt);
  const remoteUpdatedAt = Math.max(getEffectiveUpdatedAt(remote), remoteDeletedAt);

  // If remote is a tombstone and is at least as recent as local, tombstone wins (no resurrection)
  if (remoteDeletedAt > 0 && remoteUpdatedAt >= localUpdatedAt) {
    return { winner: remote, source: 'remote', isDeleted: true };
  }

  // If local is a tombstone and is at least as recent as remote, local tombstone wins (no resurrection)
  if (localDeletedAt > 0 && localUpdatedAt >= remoteUpdatedAt) {
    return { winner: local, source: 'local', isDeleted: true };
  }

  // Neither won via tombstone precedence; pick newer updatedAt
  if (localUpdatedAt > remoteUpdatedAt) {
    return { winner: local, source: 'local', isDeleted: localDeletedAt > 0 };
  }
  if (remoteUpdatedAt > localUpdatedAt) {
    return { winner: remote, source: 'remote', isDeleted: remoteDeletedAt > 0 };
  }

  // Tie-breaker: if either has a tombstone, prefer tombstone to prevent resurrection
  if (localDeletedAt > 0) {
    return { winner: local, source: 'local', isDeleted: true };
  }
  if (remoteDeletedAt > 0) {
    return { winner: remote, source: 'remote', isDeleted: true };
  }

  return { winner: remote, source: 'remote', isDeleted: false };
}

/**
 * Merges local and remote collections using `updatedAt` and `deletedAt` tombstone precedence.
 */
export function mergeSyncCollections<T extends SyncTimestampedRecord>(
  localRecords: T[],
  remoteRecords: T[]
): { active: T[]; tombstones: T[] } {
  const byId = new Map<string, { local?: T; remote?: T }>();

  for (const l of localRecords) {
    if (!l?.id) continue;
    byId.set(l.id, { local: l });
  }
  for (const r of remoteRecords) {
    if (!r?.id) continue;
    const entry = byId.get(r.id) || {};
    entry.remote = r;
    byId.set(r.id, entry);
  }

  const active: T[] = [];
  const tombstones: T[] = [];

  for (const { local, remote } of byId.values()) {
    const resolved = resolveRecordConflict(local, remote);
    if (!resolved.winner) continue;
    if (resolved.isDeleted) {
      tombstones.push(resolved.winner);
    } else {
      active.push(resolved.winner);
    }
  }

  return { active, tombstones };
}

// ── Strict Payload Sanitizer Boundary ────────────────────────────────────────

function stripConfidentialFields<T extends Record<string, any>>(record: T): Partial<T> {
  const cleaned: Record<string, any> = {};
  const forbiddenSet = new Set<string>(CONFIDENTIAL_PII_FIELDS as readonly string[]);
  for (const [key, value] of Object.entries(record)) {
    if (!forbiddenSet.has(key)) {
      cleaned[key] = value;
    }
  }
  return cleaned as Partial<T>;
}

/**
 * Sanitizes a family profile record before writing to Firestore.
 * Returns `null` if neither `syncAccountLabelsOnly` nor `syncConfidentialPii` is enabled.
 * Strips all PAN, demat/DP client ID, UPI, TPIN, and bank fields unless `syncConfidentialPii === true`.
 */
export function sanitizeUserProfileForCloud(
  user: Record<string, any>,
  prefs: SyncPreferences
): Record<string, any> | null {
  if (!user || !user.id) return null;
  if (!prefs.syncAccountLabelsOnly && !prefs.syncConfidentialPii) {
    return null;
  }

  const timestamped = attachSyncTimestamps(user);

  if (prefs.syncConfidentialPii) {
    return timestamped;
  }

  // syncAccountLabelsOnly === true && syncConfidentialPii === false
  return {
    id: timestamped.id,
    owner_id: timestamped.owner_id ?? null,
    name: timestamped.name ?? '',
    broker: timestamped.broker ?? '',
    avatar_url: timestamped.avatar_url ?? '',
    archived: timestamped.archived ?? 0,
    created_at: timestamped.created_at ?? '',
    updated_at: timestamped.updated_at,
    deleted_at: timestamped.deleted_at,
    updatedAt: timestamped.updatedAt,
    deletedAt: timestamped.deletedAt,
  };
}

/**
 * Sanitizes an IPO listing / watchlist record before writing to Firestore.
 */
export function sanitizeIpoForCloud(
  ipo: Record<string, any>,
  prefs: SyncPreferences
): Record<string, any> | null {
  if (!ipo || !ipo.id) return null;
  if (!prefs.syncTrackedIpos && !prefs.syncConfidentialPii) {
    return null;
  }
  const timestamped = attachSyncTimestamps(ipo);
  return prefs.syncConfidentialPii ? timestamped : stripConfidentialFields(timestamped);
}

/**
 * Sanitizes an IPO application record before writing to Firestore.
 * Strips bank_name, upi_app, broker_account_id, and any PAN/demat fields when `syncConfidentialPii === false`.
 */
export function sanitizeApplicationForCloud(
  application: Record<string, any>,
  prefs: SyncPreferences
): Record<string, any> | null {
  if (!application || !application.id) return null;
  if (!prefs.syncTrackedIpos && !prefs.syncConfidentialPii) {
    return null;
  }
  const timestamped = attachSyncTimestamps(application);
  if (prefs.syncConfidentialPii) {
    return timestamped;
  }
  return stripConfidentialFields(timestamped);
}

/**
 * Bank accounts are strictly confidential_local unless `syncConfidentialPii === true`.
 */
export function sanitizeBankForCloud(
  bank: Record<string, any>,
  prefs: SyncPreferences
): Record<string, any> | null {
  if (!bank || !bank.id) return null;
  if (!prefs.syncConfidentialPii) {
    return null;
  }
  return attachSyncTimestamps(bank);
}

/**
 * Sanitizes an allotment record before writing to Firestore.
 */
export function sanitizeAllotmentForCloud(
  allotment: Record<string, any>,
  prefs: SyncPreferences
): Record<string, any> | null {
  if (!allotment || !allotment.id) return null;
  if (!prefs.syncTrackedIpos && !prefs.syncConfidentialPii) {
    return null;
  }
  const timestamped = attachSyncTimestamps(allotment);
  return prefs.syncConfidentialPii ? timestamped : stripConfidentialFields(timestamped);
}

/**
 * Master serializer boundary for all outbound Firestore payloads.
 * Guarantees confidential PII never leaves the device unless `syncConfidentialPii === true`.
 */
export function sanitizeExportPayloadForCloud(
  exportData: IPOVaultExportData,
  prefs: SyncPreferences
): IPOVaultExportData {
  const users = (exportData.users || [])
    .map((u) => sanitizeUserProfileForCloud(u, prefs))
    .filter((u): u is Record<string, any> => u !== null);

  const ipos = (exportData.ipos || [])
    .map((i) => sanitizeIpoForCloud(i, prefs))
    .filter((i): i is Record<string, any> => i !== null);

  const applications = (exportData.applications || [])
    .map((a) => sanitizeApplicationForCloud(a, prefs))
    .filter((a): a is Record<string, any> => a !== null);

  const banks = (exportData.banks || [])
    .map((b) => sanitizeBankForCloud(b, prefs))
    .filter((b): b is Record<string, any> => b !== null);

  const deleted_banks = prefs.syncConfidentialPii
    ? (exportData.deleted_banks || []).map((b) => attachSyncTimestamps(b, Date.now(), true))
    : [];

  const allotments = (exportData.allotments || [])
    .map((alt) => sanitizeAllotmentForCloud(alt, prefs))
    .filter((alt): alt is Record<string, any> => alt !== null);

  return {
    version: exportData.version ?? 1,
    exported_at: exportData.exported_at ?? new Date().toISOString(),
    users,
    ipos,
    applications,
    banks,
    deleted_banks,
    allotments,
    master_ipos: prefs.syncTrackedIpos || prefs.syncConfidentialPii ? exportData.master_ipos : [],
  };
}

// ── Preferences Persistence ──────────────────────────────────────────────────

export async function loadSyncPreferences(
  uid: string | null | undefined,
  storage: SyncStorageAdapter = safeAsyncStorage
): Promise<SyncPreferences> {
  if (!uid) {
    return { ...DEFAULT_SYNC_PREFERENCES };
  }
  try {
    const raw = await storage.getItem(`${SYNC_PREFERENCES_STORAGE_KEY_PREFIX}${uid}`);
    if (!raw) {
      return { ...DEFAULT_SYNC_PREFERENCES };
    }
    const parsed = JSON.parse(raw);
    return {
      syncPreferences: typeof parsed.syncPreferences === 'boolean' ? parsed.syncPreferences : true,
      syncTrackedIpos: typeof parsed.syncTrackedIpos === 'boolean' ? parsed.syncTrackedIpos : true,
      syncAccountLabelsOnly: typeof parsed.syncAccountLabelsOnly === 'boolean' ? parsed.syncAccountLabelsOnly : false,
      syncConfidentialPii: typeof parsed.syncConfidentialPii === 'boolean' ? parsed.syncConfidentialPii : false,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return { ...DEFAULT_SYNC_PREFERENCES };
  }
}

export async function saveSyncPreferences(
  uid: string,
  prefs: Partial<SyncPreferences>,
  options?: { storage?: SyncStorageAdapter; syncToFirestore?: boolean }
): Promise<SyncPreferences> {
  const storage = options?.storage ?? safeAsyncStorage;
  const current = await loadSyncPreferences(uid, storage);
  const next: SyncPreferences = {
    ...current,
    ...prefs,
    updatedAt: Date.now(),
  };

  // If user enables full confidential PII, account labels are implicitly covered
  if (prefs.syncConfidentialPii === true) {
    next.syncAccountLabelsOnly = true;
  }

  await storage.setItem(`${SYNC_PREFERENCES_STORAGE_KEY_PREFIX}${uid}`, JSON.stringify(next));

  if (options?.syncToFirestore !== false) {
    syncSyncPreferencesToFirestore(uid, next).catch((err) => {
      if (isDev) console.warn('[selectiveSyncService] Failed to persist sync_preferences to Firestore:', err);
    });
  }

  return next;
}

export async function syncSyncPreferencesToFirestore(uid: string, prefs: SyncPreferences): Promise<void> {
  if (!uid) return;
  try {
    const { doc, setDoc } = require('firebase/firestore');
    const { firestore } = require('../auth/firebaseConfig');
    const prefRef = doc(firestore, `users/${uid}/sync_preferences/config`);
    await setDoc(
      prefRef,
      {
        ...prefs,
        owner_id: uid,
      },
      { merge: true }
    );
  } catch (err) {
    if (isDev) console.warn('[selectiveSyncService] syncSyncPreferencesToFirestore error:', err);
  }
}

export async function fetchSyncPreferencesFromFirestore(uid: string): Promise<SyncPreferences | null> {
  if (!uid) return null;
  try {
    const { doc, getDoc } = require('firebase/firestore');
    const { firestore } = require('../auth/firebaseConfig');
    const prefRef = doc(firestore, `users/${uid}/sync_preferences/config`);
    const snap = await getDoc(prefRef);
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      syncPreferences: typeof data.syncPreferences === 'boolean' ? data.syncPreferences : true,
      syncTrackedIpos: typeof data.syncTrackedIpos === 'boolean' ? data.syncTrackedIpos : true,
      syncAccountLabelsOnly: typeof data.syncAccountLabelsOnly === 'boolean' ? data.syncAccountLabelsOnly : false,
      syncConfidentialPii: typeof data.syncConfidentialPii === 'boolean' ? data.syncConfidentialPii : false,
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

// ── Debounced Background Sync State & Scheduler (3-second debounce) ───────────

let selectiveSyncTimer: ReturnType<typeof setTimeout> | null = null;
let runtimeState: SelectiveSyncRuntimeState = {
  status: 'idle',
  lastSyncedAt: null,
  pendingOffline: false,
  error: null,
};
const stateListeners = new Set<(state: SelectiveSyncRuntimeState) => void>();

export function getSelectiveSyncRuntimeState(): SelectiveSyncRuntimeState {
  return { ...runtimeState };
}

export function subscribeSelectiveSyncState(
  listener: (state: SelectiveSyncRuntimeState) => void
): () => void {
  stateListeners.add(listener);
  listener(getSelectiveSyncRuntimeState());
  return () => {
    stateListeners.delete(listener);
  };
}

function updateRuntimeState(partial: Partial<SelectiveSyncRuntimeState>) {
  runtimeState = { ...runtimeState, ...partial };
  const snapshot = getSelectiveSyncRuntimeState();
  for (const listener of stateListeners) {
    listener(snapshot);
  }
}

async function checkIsOnline(): Promise<boolean> {
  try {
    const NetInfo = require('@react-native-community/netinfo').default;
    const state = await NetInfo.fetch();
    return Boolean(state?.isConnected !== false && state?.isInternetReachable !== false);
  } catch {
    return true;
  }
}

export function cancelSelectiveBackgroundSync(): void {
  if (selectiveSyncTimer) {
    clearTimeout(selectiveSyncTimer);
    selectiveSyncTimer = null;
  }
}

/**
 * Schedules a 3-second debounced background sync to Firestore using sanitized selective categories.
 * If offline, marks state as `offline_queued` and saves a pending flag.
 */
export function scheduleSelectiveBackgroundSync(
  uid: string | null | undefined,
  exportJSONFn: () => Promise<string>,
  delayMs: number = SELECTIVE_SYNC_DEBOUNCE_MS
): void {
  if (!uid) return;
  if (selectiveSyncTimer) {
    clearTimeout(selectiveSyncTimer);
  }

  selectiveSyncTimer = setTimeout(async () => {
    selectiveSyncTimer = null;
    await runSelectiveBackgroundSyncNow(uid, exportJSONFn);
  }, delayMs);
}

export async function runSelectiveBackgroundSyncNow(
  uid: string | null | undefined,
  exportJSONFn: () => Promise<string>
): Promise<{ success: boolean; offlineQueued?: boolean; error?: string }> {
  if (!uid) {
    return { success: false, error: 'User is not authenticated.' };
  }

  const online = await checkIsOnline();
  if (!online) {
    await safeAsyncStorage.setItem(`${PENDING_SELECTIVE_SYNC_KEY_PREFIX}${uid}`, 'true');
    updateRuntimeState({ status: 'offline_queued', pendingOffline: true, error: null });
    return { success: false, offlineQueued: true };
  }

  updateRuntimeState({ status: 'syncing', error: null });

  try {
    const prefs = await loadSyncPreferences(uid);
    const anyCategoryEnabled =
      prefs.syncPreferences ||
      prefs.syncTrackedIpos ||
      prefs.syncAccountLabelsOnly ||
      prefs.syncConfidentialPii;

    if (!anyCategoryEnabled) {
      updateRuntimeState({ status: 'idle', pendingOffline: false, error: null });
      return { success: true };
    }

    if (prefs.syncPreferences) {
      await syncSyncPreferencesToFirestore(uid, prefs);
    }

    const { syncUserDataToFirestore, isCloudSyncBusy, isSuppressingCloudSync } = require('./firestoreSyncService');
    if (isSuppressingCloudSync() || isCloudSyncBusy()) {
      return { success: false, error: 'Sync busy or suppressed.' };
    }

    const rawJson = await exportJSONFn();
    const rawData = JSON.parse(rawJson) as IPOVaultExportData;
    const sanitizedData = sanitizeExportPayloadForCloud(rawData, prefs);

    const res = await syncUserDataToFirestore(uid, sanitizedData);
    if (res.success) {
      await safeAsyncStorage.removeItem(`${PENDING_SELECTIVE_SYNC_KEY_PREFIX}${uid}`);
      updateRuntimeState({
        status: 'synced',
        lastSyncedAt: Date.now(),
        pendingOffline: false,
        error: null,
      });
      return { success: true };
    }

    updateRuntimeState({ status: 'error', error: res.error || 'Sync failed.' });
    return { success: false, error: res.error };
  } catch (err: any) {
    const msg = err?.message || 'Unexpected selective sync error.';
    updateRuntimeState({ status: 'error', error: msg });
    return { success: false, error: msg };
  }
}
