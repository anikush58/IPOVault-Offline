import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useDB, CloudSyncStatus } from '@/context/DBContext';
import {
  syncUserDataToFirestore,
  fetchUserDataFromFirestore,
  getCloudSyncMetadata,
  CloudSyncMetadata,
  LAST_FIRESTORE_SYNC_KEY,
  IPOVaultExportData,
} from '@/services/cloud/firestoreSyncService';
import {
  CloudSyncPreferences,
  SelectableSyncCategory,
  getCloudSyncPreferences,
  setMasterCloudSyncEnabled,
  setCategorySyncEnabled,
  subscribeCloudSyncPreferences,
} from '@/services/cloud/cloudSyncPreferences';
import { safeAsyncStorage } from '@/utils/safeAsyncStorage';

export interface UseFirestoreSyncReturn {
  isAuthenticated: boolean;
  userEmail: string | null;
  userId: string | null;
  isSyncing: boolean;
  isRestoring: boolean;
  cloudSyncStatus: CloudSyncStatus;
  cloudSyncError: string | null;
  retryCloudSync: () => Promise<boolean>;
  lastSyncTime: string | null;
  latestMetadata: CloudSyncMetadata | null;
  syncPrefs: CloudSyncPreferences;
  toggleCloudSync: (enabled: boolean) => Promise<{ success: boolean; syncedCount?: number; error?: string }>;
  toggleSyncCategory: (
    category: SelectableSyncCategory,
    enabled: boolean
  ) => Promise<{ success: boolean; syncedCount?: number; error?: string }>;
  syncNow: () => Promise<{ success: boolean; error?: string }>;
  restoreNow: () => Promise<{
    success: boolean;
    userCount?: number;
    ipoCount?: number;
    applicationCount?: number;
    bankCount?: number;
    allotmentCount?: number;
    error?: string;
  }>;
  refreshMetadata: () => Promise<void>;
}

const DEFAULT_SYNC_PREFS: CloudSyncPreferences = {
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

export function useFirestoreSync(): UseFirestoreSyncReturn {
  const { user } = useAuth();
  const {
    exportJSON,
    importJSON,
    refresh,
    syncPendingSelectiveChanges,
    cloudSyncStatus,
    cloudSyncError,
    retryCloudSync,
    isRestoring: dbRestoring,
  } = useDB();

  const [isSyncing, setIsSyncing] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [latestMetadata, setLatestMetadata] = useState<CloudSyncMetadata | null>(null);
  const [syncPrefs, setSyncPrefs] = useState<CloudSyncPreferences>(DEFAULT_SYNC_PREFS);

  const uid = user?.uid || null;

  useEffect(() => {
    let active = true;
    if (!uid) {
      setSyncPrefs(DEFAULT_SYNC_PREFS);
      return;
    }
    getCloudSyncPreferences(uid).then((prefs) => {
      if (active) setSyncPrefs(prefs);
    });
    const unsub = subscribeCloudSyncPreferences(uid, (prefs) => {
      if (active) setSyncPrefs(prefs);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [uid]);

  const refreshMetadata = useCallback(async () => {
    if (!uid) {
      setLastSyncTime(null);
      setLatestMetadata(null);
      return;
    }

    try {
      const storedTs = await safeAsyncStorage.getItem(LAST_FIRESTORE_SYNC_KEY);
      if (storedTs) {
        setLastSyncTime(storedTs);
      }

      const meta = await getCloudSyncMetadata(uid);
      if (meta) {
        setLatestMetadata(meta);
        if (meta.last_synced_at) {
          setLastSyncTime(meta.last_synced_at);
        }
      }
    } catch (err) {
      console.warn('[useFirestoreSync] refreshMetadata error:', err);
    }
  }, [uid]);

  useEffect(() => {
    refreshMetadata();
  }, [refreshMetadata]);

  const runCatchUpIfNeeded = useCallback(async (): Promise<{ success: boolean; syncedCount?: number; error?: string }> => {
    if (!uid) return { success: false, error: 'Please sign in to sync with cloud.' };
    setIsSyncing(true);
    try {
      const catchUp = await syncPendingSelectiveChanges(uid);
      if (catchUp.syncedAt) {
        setLastSyncTime(catchUp.syncedAt);
      }
      if (catchUp.syncedCount > 0) {
        await refreshMetadata();
      }
      return { success: catchUp.success, syncedCount: catchUp.syncedCount, error: catchUp.error };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Could not auto-sync recent changes.' };
    } finally {
      setIsSyncing(false);
    }
  }, [uid, syncPendingSelectiveChanges, refreshMetadata]);

  const toggleCloudSync = useCallback(
    async (enabled: boolean) => {
      if (!uid) {
        return { success: false, error: 'Please sign in to enable cloud sync.' };
      }
      const { prefs, categoriesToCatchUp } = await setMasterCloudSyncEnabled(uid, enabled);
      setSyncPrefs(prefs);
      if (enabled && categoriesToCatchUp.length > 0) {
        return runCatchUpIfNeeded();
      }
      return { success: true, syncedCount: 0 };
    },
    [uid, runCatchUpIfNeeded]
  );

  const toggleSyncCategory = useCallback(
    async (category: SelectableSyncCategory, enabled: boolean) => {
      if (!uid) {
        return { success: false, error: 'Please sign in to configure cloud sync.' };
      }
      const { prefs, categoriesToCatchUp } = await setCategorySyncEnabled(uid, category, enabled);
      setSyncPrefs(prefs);
      if (enabled && categoriesToCatchUp.length > 0) {
        return runCatchUpIfNeeded();
      }
      return { success: true, syncedCount: 0 };
    },
    [uid, runCatchUpIfNeeded]
  );

  const syncNow = useCallback(async () => {
    if (!uid) {
      return { success: false, error: 'Please sign in to sync with cloud.' };
    }

    const currentPrefs = await getCloudSyncPreferences(uid);
    if (!currentPrefs.cloudSyncEnabled) {
      return { success: false, error: 'Turn on Cloud Sync first to back up your data.' };
    }

    setIsSyncing(true);
    try {
      await syncPendingSelectiveChanges(uid).catch(() => {});
      const jsonStr = await exportJSON();
      const exportData = JSON.parse(jsonStr) as IPOVaultExportData;
      const res = await syncUserDataToFirestore(uid, exportData);

      if (res.success) {
        if (res.syncedAt) setLastSyncTime(res.syncedAt);
        await refreshMetadata();
        return { success: true };
      }
      return { success: false, error: res.error };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Sync failed.' };
    } finally {
      setIsSyncing(false);
    }
  }, [uid, exportJSON, refreshMetadata, syncPendingSelectiveChanges]);

  const restoreNow = useCallback(async () => {
    if (!uid) {
      return { success: false, error: 'Please sign in to restore cloud data.' };
    }

    setIsRestoring(true);
    try {
      const res = await fetchUserDataFromFirestore(uid);
      if (!res.success || !res.data) {
        return {
          success: false,
          error: res.error || 'No cloud backup found for this account.',
        };
      }

      const importRes = await importJSON(JSON.stringify(res.data), {
        suppressLegacySync: true,
      });

      await refresh();
      await refreshMetadata();

      return {
        success: true,
        userCount: importRes.users,
        ipoCount: importRes.ipos,
        applicationCount: importRes.applications,
        bankCount: importRes.banks,
        allotmentCount: importRes.allotments,
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Restore failed.' };
    } finally {
      setIsRestoring(false);
    }
  }, [uid, importJSON, refresh, refreshMetadata]);

  return {
    isAuthenticated: !!uid,
    userEmail: user?.email || null,
    userId: uid,
    isSyncing,
    isRestoring: isRestoring || dbRestoring || cloudSyncStatus === 'syncing' || cloudSyncStatus === 'restoring',
    cloudSyncStatus,
    cloudSyncError,
    retryCloudSync,
    lastSyncTime,
    latestMetadata,
    syncPrefs,
    toggleCloudSync,
    toggleSyncCategory,
    syncNow,
    restoreNow,
    refreshMetadata,
  };
}
