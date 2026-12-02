import { safeAsyncStorage } from '@/utils/safeAsyncStorage';

export type SelectableSyncCategory = 'profiles' | 'applications' | 'bankAccounts';

export type FirestoreCollectionKey =
  | 'profiles'
  | 'user_profiles'
  | 'ipos'
  | 'applications'
  | 'bankAccounts'
  | 'banks'
  | 'allotments';

export interface CloudSyncPreferences {
  cloudSyncEnabled: boolean;
  categories: Record<SelectableSyncCategory, boolean>;
  masterDisabledAt: string | null;
  categoryDisabledAt: Record<SelectableSyncCategory, string | null>;
  pendingSyncSince: Record<SelectableSyncCategory, string | null>;
}

export interface SyncCategoryOptionMeta {
  key: SelectableSyncCategory;
  title: string;
  subtitle: string;
  icon: string;
}

export const SYNC_CATEGORY_OPTIONS: SyncCategoryOptionMeta[] = [
  {
    key: 'profiles',
    title: 'Accounts & Profiles',
    subtitle: 'Names, PAN & Demat details',
    icon: 'users',
  },
  {
    key: 'applications',
    title: 'IPO Applications & Allotments',
    subtitle: 'Bids, holdings, sold & results',
    icon: 'file-text',
  },
  {
    key: 'bankAccounts',
    title: 'Bank Accounts',
    subtitle: 'Linked banks & balances',
    icon: 'credit-card',
  },
];

export const ALL_SYNC_CATEGORIES: SelectableSyncCategory[] = [
  'profiles',
  'applications',
  'bankAccounts',
];

const PREFS_STORAGE_KEY_PREFIX = '@ipovault_cloud_sync_prefs_v1_';

function createDefaultPreferences(): CloudSyncPreferences {
  return {
    cloudSyncEnabled: true,
    categories: {
      profiles: true,
      applications: true,
      bankAccounts: true,
    },
    masterDisabledAt: null,
    categoryDisabledAt: {
      profiles: null,
      applications: null,
      bankAccounts: null,
    },
    pendingSyncSince: {
      profiles: null,
      applications: null,
      bankAccounts: null,
    },
  };
}

function clonePreferences(prefs: CloudSyncPreferences): CloudSyncPreferences {
  return {
    cloudSyncEnabled: prefs.cloudSyncEnabled,
    categories: { ...prefs.categories },
    masterDisabledAt: prefs.masterDisabledAt,
    categoryDisabledAt: { ...prefs.categoryDisabledAt },
    pendingSyncSince: { ...prefs.pendingSyncSince },
  };
}

function earlierIso(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b || null;
  if (!b) return a || null;
  return a <= b ? a : b;
}

function normalizePreferences(raw: any): CloudSyncPreferences {
  const def = createDefaultPreferences();
  if (!raw || typeof raw !== 'object') return def;

  const categories = { ...def.categories };
  const categoryDisabledAt = { ...def.categoryDisabledAt };
  const pendingSyncSince = { ...def.pendingSyncSince };

  for (const key of ALL_SYNC_CATEGORIES) {
    if (typeof raw.categories?.[key] === 'boolean') {
      categories[key] = raw.categories[key];
    }
    if (typeof raw.categoryDisabledAt?.[key] === 'string') {
      categoryDisabledAt[key] = raw.categoryDisabledAt[key];
    }
    if (typeof raw.pendingSyncSince?.[key] === 'string') {
      pendingSyncSince[key] = raw.pendingSyncSince[key];
    }
  }

  return {
    cloudSyncEnabled: typeof raw.cloudSyncEnabled === 'boolean' ? raw.cloudSyncEnabled : true,
    categories,
    masterDisabledAt: typeof raw.masterDisabledAt === 'string' ? raw.masterDisabledAt : null,
    categoryDisabledAt,
    pendingSyncSince,
  };
}

const prefsMemoryCache = new Map<string, CloudSyncPreferences>();
const listenersByUid = new Map<string, Set<(prefs: CloudSyncPreferences) => void>>();

function notifyListeners(uid: string, prefs: CloudSyncPreferences) {
  const snapshot = clonePreferences(prefs);
  const subs = listenersByUid.get(uid);
  if (!subs) return;
  for (const cb of subs) {
    try {
      cb(clonePreferences(snapshot));
    } catch {}
  }
}

async function savePreferences(uid: string, prefs: CloudSyncPreferences): Promise<CloudSyncPreferences> {
  const normalized = normalizePreferences(prefs);
  prefsMemoryCache.set(uid, clonePreferences(normalized));
  await safeAsyncStorage.setItem(`${PREFS_STORAGE_KEY_PREFIX}${uid}`, JSON.stringify(normalized));
  notifyListeners(uid, normalized);
  return clonePreferences(normalized);
}

/**
 * Shadow `ipos` listing records exist to satisfy the SQLite foreign key on `ipo_applications.ipo_id`,
 * so `ipos` stays automatically tied to the `applications` sync category.
 */
export function mapCollectionToSyncCategory(
  collectionName: FirestoreCollectionKey | string
): SelectableSyncCategory | null {
  switch (collectionName) {
    case 'profiles':
    case 'user_profiles':
      return 'profiles';
    case 'applications':
    case 'allotments':
    case 'ipos':
      return 'applications';
    case 'bankAccounts':
    case 'banks':
      return 'bankAccounts';
    default:
      return null;
  }
}

export async function getCloudSyncPreferences(uid: string | null | undefined): Promise<CloudSyncPreferences> {
  if (!uid) return createDefaultPreferences();

  const cached = prefsMemoryCache.get(uid);
  if (cached) {
    return clonePreferences(cached);
  }

  try {
    const raw = await safeAsyncStorage.getItem(`${PREFS_STORAGE_KEY_PREFIX}${uid}`);
    if (raw) {
      const parsed = normalizePreferences(JSON.parse(raw));
      prefsMemoryCache.set(uid, clonePreferences(parsed));
      return clonePreferences(parsed);
    }
  } catch {}

  const defaults = createDefaultPreferences();
  prefsMemoryCache.set(uid, clonePreferences(defaults));
  return clonePreferences(defaults);
}

export async function isCollectionSyncEnabled(
  uid: string | null | undefined,
  collectionName: FirestoreCollectionKey | string
): Promise<boolean> {
  if (!uid) return false;
  const prefs = await getCloudSyncPreferences(uid);
  if (!prefs.cloudSyncEnabled) return false;
  const category = mapCollectionToSyncCategory(collectionName);
  if (!category) return true;
  return Boolean(prefs.categories[category]);
}

export function getEffectiveDisabledAt(
  prefs: CloudSyncPreferences,
  category: SelectableSyncCategory
): string | null {
  return earlierIso(prefs.masterDisabledAt, prefs.categoryDisabledAt[category]);
}

export async function setMasterCloudSyncEnabled(
  uid: string,
  enabled: boolean,
  timestampIso: string = new Date().toISOString()
): Promise<{ prefs: CloudSyncPreferences; categoriesToCatchUp: SelectableSyncCategory[] }> {
  const current = await getCloudSyncPreferences(uid);

  if (!enabled) {
    const next = clonePreferences(current);
    next.cloudSyncEnabled = false;
    next.masterDisabledAt = current.masterDisabledAt || timestampIso;
    const saved = await savePreferences(uid, next);
    return { prefs: saved, categoriesToCatchUp: [] };
  }

  const next = clonePreferences(current);
  next.cloudSyncEnabled = true;
  const categoriesToCatchUp: SelectableSyncCategory[] = [];

  for (const cat of ALL_SYNC_CATEGORIES) {
    if (next.categories[cat]) {
      const pausedSince = earlierIso(current.masterDisabledAt, current.categoryDisabledAt[cat]);
      if (pausedSince) {
        next.pendingSyncSince[cat] = earlierIso(next.pendingSyncSince[cat], pausedSince);
        categoriesToCatchUp.push(cat);
      } else if (next.pendingSyncSince[cat]) {
        categoriesToCatchUp.push(cat);
      }
      next.categoryDisabledAt[cat] = null;
    }
  }
  next.masterDisabledAt = null;

  const saved = await savePreferences(uid, next);
  return { prefs: saved, categoriesToCatchUp };
}

export async function setCategorySyncEnabled(
  uid: string,
  category: SelectableSyncCategory,
  enabled: boolean,
  timestampIso: string = new Date().toISOString()
): Promise<{ prefs: CloudSyncPreferences; categoriesToCatchUp: SelectableSyncCategory[] }> {
  const current = await getCloudSyncPreferences(uid);
  const next = clonePreferences(current);

  if (!enabled) {
    next.categories[category] = false;
    next.categoryDisabledAt[category] = current.categoryDisabledAt[category] || timestampIso;
    const saved = await savePreferences(uid, next);
    return { prefs: saved, categoriesToCatchUp: [] };
  }

  next.categories[category] = true;
  const pausedSince = earlierIso(current.categoryDisabledAt[category], current.masterDisabledAt);
  if (pausedSince) {
    next.pendingSyncSince[category] = earlierIso(next.pendingSyncSince[category], pausedSince);
  }
  next.categoryDisabledAt[category] = null;

  const saved = await savePreferences(uid, next);
  const shouldCatchUp =
    saved.cloudSyncEnabled && Boolean(saved.pendingSyncSince[category]);
  return {
    prefs: saved,
    categoriesToCatchUp: shouldCatchUp ? [category] : [],
  };
}

export async function markPendingSyncComplete(
  uid: string,
  categories: SelectableSyncCategory[]
): Promise<CloudSyncPreferences> {
  const current = await getCloudSyncPreferences(uid);
  if (categories.length === 0) return current;

  const next = clonePreferences(current);
  for (const cat of categories) {
    next.pendingSyncSince[cat] = null;
  }
  return savePreferences(uid, next);
}

export function subscribeCloudSyncPreferences(
  uid: string | null | undefined,
  listener: (prefs: CloudSyncPreferences) => void
): () => void {
  if (!uid) return () => {};
  let subs = listenersByUid.get(uid);
  if (!subs) {
    subs = new Set();
    listenersByUid.set(uid, subs);
  }
  subs.add(listener);
  return () => {
    const currentSubs = listenersByUid.get(uid);
    if (currentSubs) {
      currentSubs.delete(listener);
      if (currentSubs.size === 0) {
        listenersByUid.delete(uid);
      }
    }
  };
}

export function clearCloudSyncPreferencesCache(uid?: string): void {
  if (uid) {
    prefsMemoryCache.delete(uid);
  } else {
    prefsMemoryCache.clear();
  }
}
