import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Icon } from '@/components/ui/Icon';
import * as Haptics from 'expo-haptics';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { useDialog } from '@/context/DialogContext';
import { useDB } from '@/context/DBContext';
import { useFirestoreSync } from '@/hooks/useFirestoreSync';
import { useAuth } from '@/context/AuthContext';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { useProGate } from '@/hooks/useProGate';
import { ProGateSheet } from '@/components/gates/ProGateSheet';
import {
  exportBackupRecoveryKey,
  getLocalBackupSummary,
  importBackupRecoveryKey,
  requestAndSaveSafBackupDirectory,
  setSafBackupDirectoryUri,
  subscribeLocalBackupStatus,
  type LocalBackupSummary,
  type LocalSnapshotInfo,
} from '@/services/cloud/localBackupService';
import {
  DEFAULT_SYNC_PREFERENCES,
  loadSyncPreferences,
  saveSyncPreferences,
  scheduleSelectiveBackgroundSync,
  subscribeSelectiveSyncState,
  type SelectiveSyncRuntimeState,
  type SyncPreferences,
} from '@/services/cloud/selectiveSyncService';

async function shareFile(
  content: string,
  filename: string,
  mimeType: string,
  onSuccess?: (title: string, message: string) => void
): Promise<boolean> {
  if (Platform.OS === 'web') {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    if (onSuccess) {
      onSuccess('Backup Downloaded', `Downloaded ${filename} successfully.`);
    }
    return true;
  }

  if (Platform.OS === 'android') {
    const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!permission.granted) return false;

    const fileUri = await FileSystem.StorageAccessFramework.createFileAsync(
      permission.directoryUri,
      filename,
      mimeType
    );
    await FileSystem.writeAsStringAsync(fileUri, content, { encoding: FileSystem.EncodingType.UTF8 });
    if (onSuccess) {
      onSuccess('Backup Saved', `Saved ${filename} to the folder you selected.`);
    }
    return true;
  }

  const path = `${FileSystem.cacheDirectory}${filename}`;
  await FileSystem.writeAsStringAsync(path, content, { encoding: FileSystem.EncodingType.UTF8 });
  const available = await Sharing.isAvailableAsync();
  if (available) {
    await Sharing.shareAsync(path, { mimeType, dialogTitle: 'Export IPO Data' });
  } else {
    if (onSuccess) {
      onSuccess('Saved', `File saved to:\n${path}`);
    }
  }
  return true;
}

function formatRelativeTime(ts: number | null): string {
  if (!ts) return 'Never';
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export default function SettingsDataBackupScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';

  const settingIconColor = isDark ? '#FFFFFF' : '#111827';
  const settingIconBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)';

  const {
    users,
    ipos,
    applications,
    exportJSON,
    exportCSV,
    importJSON,
    importCSV,
    clearAllData,
    createSnapshotNow,
    restoreSnapshot,
  } = useDB();
  const { showConfirm, showSuccess, showError } = useDialog();
  const { user: authUser } = useAuth();
  const { isGateVisible, gatedFeature, closeGate, onRewardedSuccess, requireExportAccess } = useProGate();

  const {
    isAuthenticated: isCloudAuth,
    isRestoring,
    lastSyncTime,
    latestMetadata,
    restoreNow,
  } = useFirestoreSync();

  const [busy, setBusy] = useState(false);
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [showClearDataModal, setShowClearDataModal] = useState(false);
  const [showSnapshotPicker, setShowSnapshotPicker] = useState(false);
  const [showRecoveryKeyModal, setShowRecoveryKeyModal] = useState(false);
  const [recoveryKeyValue, setRecoveryKeyValue] = useState<string>('');
  const [importRecoveryKeyInput, setImportRecoveryKeyInput] = useState<string>('');
  const [externalRecoveryKeyInput, setExternalRecoveryKeyInput] = useState<string>('');
  const [backupSummary, setBackupSummary] = useState<LocalBackupSummary>({
    lastSnapshotAt: null,
    snapshotCount: 0,
    maxSnapshots: 5,
    snapshots: [],
    safDirectoryUri: null,
  });
  const [syncPrefs, setSyncPrefs] = useState<SyncPreferences>(DEFAULT_SYNC_PREFERENCES);
  const [syncRuntime, setSyncRuntime] = useState<SelectiveSyncRuntimeState>({
    status: 'idle',
    lastSyncedAt: null,
    pendingOffline: false,
    error: null,
  });

  const refreshLocalBackupSummary = useCallback(async () => {
    const summary = await getLocalBackupSummary();
    setBackupSummary(summary);
  }, []);

  useEffect(() => {
    refreshLocalBackupSummary();
    const unsubBackup = subscribeLocalBackupStatus((summary) => {
      setBackupSummary(summary);
    });
    const unsubSync = subscribeSelectiveSyncState((state) => {
      setSyncRuntime(state);
    });
    return () => {
      unsubBackup();
      unsubSync();
    };
  }, [refreshLocalBackupSummary]);

  useEffect(() => {
    const uid = authUser?.uid;
    loadSyncPreferences(uid).then(setSyncPrefs).catch(() => {});
  }, [authUser?.uid]);

  const topPad = Platform.OS === 'web' ? 24 : insets.top;

  const handleExport = () => {
    try {
      Haptics.selectionAsync();
    } catch {}

    showConfirm({
      title: 'Export Local Backup',
      message: 'Choose a format to save all app data (users, IPOs, applications, broker accounts).',
      confirmText: 'JSON Backup',
      cancelText: 'CSV Files',
      onConfirm: async () => {
        setBusy(true);
        try {
          const jsonStr = await exportJSON();
          const dateStr = new Date().toISOString().slice(0, 10);
          await shareFile(jsonStr, `ipovault_backup_${dateStr}.json`, 'application/json', (title, msg) => {
            showSuccess(title, msg);
          });
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } catch (e: any) {
          showError('Export Failed', e?.message ?? 'Could not generate backup file.');
        } finally {
          setBusy(false);
        }
      },
      onCancel: () => {
        requireExportAccess(async () => {
          setBusy(true);
          try {
            const csvMap = await exportCSV();
            const dateStr = new Date().toISOString().slice(0, 10);
            for (const [tbl, csvStr] of Object.entries(csvMap)) {
              await shareFile(csvStr, `ipovault_${tbl}_${dateStr}.csv`, 'text/csv', (title, msg) => {
                showSuccess(title, msg);
              });
            }
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          } catch (e: any) {
            showError('Export Failed', e?.message ?? 'Could not export CSV files.');
          } finally {
            setBusy(false);
          }
        });
      },
    });
  };

  const handleImport = async () => {
    try {
      Haptics.selectionAsync();
    } catch {}

    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/csv', 'text/comma-separated-values', '*/*'],
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets?.[0]) return;

      setBusy(true);
      let text: string;
      if (Platform.OS === 'web') {
        const response = await fetch(result.assets[0].uri);
        text = await response.text();
      } else {
        text = await FileSystem.readAsStringAsync(result.assets[0].uri, {
          encoding: FileSystem.EncodingType.UTF8,
        });
      }

      const isJSON = result.assets[0].name?.endsWith('.json') || text.trimStart().startsWith('{');
      const stats = isJSON ? await importJSON(text) : await importCSV(text);

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showSuccess(
        'Import Complete',
        `Successfully imported:\n• ${stats.users} user(s)\n• ${stats.ipos} IPO(s)\n• ${stats.applications} application(s)\n\nData has been saved locally.`
      );
    } catch (e: any) {
      showError('Import Failed', e?.message ?? 'Could not read or parse the file. Make sure it was exported from this app.');
    } finally {
      setBusy(false);
    }
  };

  const handleSnapshotNow = async () => {
    try {
      Haptics.selectionAsync();
    } catch {}
    setSnapshotBusy(true);
    try {
      const res = await createSnapshotNow();
      if (res.success) {
        await refreshLocalBackupSummary();
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showSuccess(
          'Device Snapshot Created',
          `Saved atomic SQLite backup (${formatBytes(res.sizeBytes || 0)}).`
        );
      } else {
        showError('Snapshot Failed', res.error || 'Could not create local snapshot.');
      }
    } catch (e: any) {
      showError('Snapshot Failed', e?.message || 'Unexpected error creating snapshot.');
    } finally {
      setSnapshotBusy(false);
    }
  };

  const handleConfigureSafFolder = async () => {
    try {
      Haptics.selectionAsync();
    } catch {}

    if (backupSummary.safDirectoryUri) {
      showConfirm({
        title: 'External Folder Mirroring',
        message: 'Encrypted backups are currently mirrored to your selected external folder. Do you want to change the folder or disable mirroring?',
        confirmText: 'Change Folder',
        cancelText: 'Disable Mirroring',
        onConfirm: async () => {
          const res = await requestAndSaveSafBackupDirectory();
          if (res.granted) {
            await refreshLocalBackupSummary();
            showSuccess('Folder Updated', 'Future encrypted snapshots will mirror to the new external folder.');
          }
        },
        onCancel: async () => {
          await setSafBackupDirectoryUri(null);
          await refreshLocalBackupSummary();
        },
      });
      return;
    }

    const res = await requestAndSaveSafBackupDirectory();
    if (res.granted) {
      await refreshLocalBackupSummary();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showSuccess('External Mirror Enabled', 'Encrypted .ipovaultbak snapshots will automatically mirror to your selected folder.');
    }
  };

  const handleOpenRecoveryKey = async () => {
    try {
      const keyStr = await exportBackupRecoveryKey();
      setRecoveryKeyValue(keyStr);
      setImportRecoveryKeyInput('');
      setShowRecoveryKeyModal(true);
    } catch (e: any) {
      showError('Keystore Error', e?.message || 'Could not access device Keystore.');
    }
  };

  const handleShareRecoveryKey = async () => {
    if (!recoveryKeyValue) return;
    await shareFile(
      `IPOVault Encrypted Backup Recovery Key\nIMPORTANT: Store this key SEPARATELY from your .ipovaultbak backup folder (e.g., in a password manager or printed note). Never save it in the same folder as your backups.\n\n${recoveryKeyValue}\n`,
      'ipovault_recovery_key.txt',
      'text/plain',
      (title, msg) =>
        showSuccess(
          title,
          `${msg}\n\nReminder: Keep this recovery key stored separately from your .ipovaultbak backup folder.`
        )
    );
  };

  const handleSaveImportedRecoveryKey = async () => {
    if (!importRecoveryKeyInput.trim()) return;
    try {
      await importBackupRecoveryKey(importRecoveryKeyInput.trim());
      const updated = await exportBackupRecoveryKey();
      setRecoveryKeyValue(updated);
      setImportRecoveryKeyInput('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showSuccess('Recovery Key Imported', 'Device Keystore updated with your recovery key.');
    } catch (e: any) {
      showError('Invalid Key', e?.message || 'Check the recovery key format and try again.');
    }
  };

  const handlePickExternalSnapshot = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/octet-stream', '*/*'],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      setShowSnapshotPicker(false);
      setBusy(true);
      try {
        const keyOverride = externalRecoveryKeyInput.trim() || undefined;
        const res = await restoreSnapshot(asset.uri, keyOverride);
        if (res.success) {
          setExternalRecoveryKeyInput('');
          await refreshLocalBackupSummary();
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showSuccess('External Backup Restored', `Restored database from ${asset.name || 'selected snapshot'}.`);
        } else {
          showError('Restore Failed', res.error || 'Could not decrypt or restore selected file.');
        }
      } finally {
        setBusy(false);
      }
    } catch (e: any) {
      showError('Picker Error', e?.message || 'Could not open file picker.');
    }
  };

  const handleRestoreLocalSnapshot = (snap: LocalSnapshotInfo) => {
    setShowSnapshotPicker(false);
    showConfirm({
      title: 'Restore Device Snapshot',
      message: `Restore from snapshot taken ${new Date(snap.timestamp).toLocaleString()} (${formatBytes(snap.sizeBytes)})?\n\nA pre-restore safety snapshot of your current data will be created automatically first.`,
      confirmText: 'Restore Now',
      cancelText: 'Cancel',
      onConfirm: async () => {
        setBusy(true);
        try {
          const res = await restoreSnapshot(snap.fileUri);
          if (res.success) {
            await refreshLocalBackupSummary();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            showSuccess('Device Restored', 'Your local SQLite database has been restored from the selected snapshot.');
          } else {
            showError('Restore Failed', res.error || 'Could not restore from snapshot.');
          }
        } catch (e: any) {
          showError('Restore Failed', e?.message || 'Unexpected restore error.');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleToggleSyncPref = async (key: keyof Omit<SyncPreferences, 'updatedAt'>, value: boolean) => {
    const uid = authUser?.uid;
    if (!uid) return;
    try {
      Haptics.selectionAsync();
    } catch {}

    const applyUpdate = async () => {
      const updated = await saveSyncPreferences(uid, { [key]: value });
      setSyncPrefs(updated);
      scheduleSelectiveBackgroundSync(uid, exportJSON, 1000);
    };

    if (key === 'syncConfidentialPii' && value) {
      showConfirm({
        title: 'Sync Confidential PII?',
        message:
          'Enabling this will include family PAN numbers, demat/DP client IDs, and bank/UPI details in your encrypted Firestore sync for multi-device restore. Keep this off if you want sensitive PII strictly on-device.',
        confirmText: 'Enable PII Sync',
        cancelText: 'Keep Local Only',
        onConfirm: applyUpdate,
      });
      return;
    }

    await applyUpdate();
  };

  const handleCloudRestoreNow = async () => {
    try {
      Haptics.selectionAsync();
    } catch {}

    if (!isCloudAuth) {
      router.push('/auth');
      return;
    }

    const metaStr = latestMetadata
      ? `Last Synced: ${new Date(latestMetadata.last_synced_at).toLocaleString()}\nCloud Records: ${latestMetadata.userCount ?? 0} user(s), ${latestMetadata.ipoCount ?? 0} IPO(s), ${latestMetadata.applicationCount ?? 0} application(s)`
      : 'Restoring will download your data from Cloud Firestore into your local database.';

    showConfirm({
      title: 'Restore from Cloud Firestore',
      message: `${metaStr}\n\nDo you want to restore your cloud data into this device? This will update your local database.`,
      confirmText: 'Restore Now',
      cancelText: 'Cancel',
      onConfirm: async () => {
        setBusy(true);
        try {
          const res = await restoreNow();
          if (res.success) {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            showSuccess(
              'Restore Complete',
              `Successfully restored from Cloud Firestore:\n• ${res.userCount ?? 0} user(s)\n• ${res.ipoCount ?? 0} IPO(s)\n• ${res.applicationCount ?? 0} application(s)`
            );
          } else {
            showError('Restore Failed', res.error || 'Failed to restore data from Cloud Firestore.');
          }
        } catch (e: any) {
          showError('Restore Failed', e?.message || 'Unexpected cloud restore error.');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleConfirmClearData = async () => {
    setShowClearDataModal(false);
    setBusy(true);
    try {
      await clearAllData();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showSuccess('Data Cleared', 'All local users, IPOs, applications, and broker data have been removed.');
    } catch (e: any) {
      showError('Error', e?.message || 'Failed to clear local data.');
    } finally {
      setBusy(false);
    }
  };

  const syncStatusLabel = (() => {
    if (!isCloudAuth) return 'Sign in to enable selective sync';
    if (syncRuntime.status === 'syncing') return 'Syncing to cloud...';
    if (syncRuntime.status === 'offline_queued' || syncRuntime.pendingOffline) return 'Offline — queued';
    if (syncRuntime.status === 'error') return syncRuntime.error || 'Sync paused';
    if (syncRuntime.status === 'synced' || syncRuntime.lastSyncedAt) {
      return `Synced ${formatRelativeTime(syncRuntime.lastSyncedAt).toLowerCase()}`;
    }
    if (lastSyncTime) {
      return `Synced ${formatRelativeTime(Date.parse(lastSyncTime)).toLowerCase()}`;
    }
    return authUser?.email || 'Auto-sync active (3s debounce)';
  })();

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        eyebrow="SETTINGS"
        title="Data & Backup"
        centerTitle
        showBack
        transparent
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: topPad + 60 + 12,
          paddingBottom: insets.bottom + 48,
        }}
      >
        <Text style={[styles.screenSubtitle, { color: colors.mutedForeground }]}>
          Manage your offline IPOVault database and cloud backups
        </Text>

        {/* ── SECTION 1: LOCAL DATA OVERVIEW ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>LOCAL STORAGE</Text>
        <View style={[styles.overviewCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.overviewHeader}>
            <View style={[styles.overviewIconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="hard-drive" size={18} color={settingIconColor} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.overviewTitle, { color: colors.foreground }]}>Stored on this Device</Text>
              <Text style={[styles.overviewSub, { color: colors.mutedForeground }]}>
                Encrypted offline SQLite database with instant access.
              </Text>
            </View>
          </View>

          {/* Stats Chips Row */}
          <View style={styles.statChipsRow}>
            <View style={[styles.statChip, { backgroundColor: settingIconBg, borderColor: colors.border }]}>
              <Icon name="users" size={13} color={settingIconColor} />
              <Text style={[styles.statChipVal, { color: colors.foreground }]}>{users.length}</Text>
              <Text style={[styles.statChipLabel, { color: colors.mutedForeground }]}>Users</Text>
            </View>

            <View style={[styles.statChip, { backgroundColor: settingIconBg, borderColor: colors.border }]}>
              <Icon name="trending-up" size={13} color={settingIconColor} />
              <Text style={[styles.statChipVal, { color: colors.foreground }]}>{ipos.length}</Text>
              <Text style={[styles.statChipLabel, { color: colors.mutedForeground }]}>IPOs</Text>
            </View>

            <View style={[styles.statChip, { backgroundColor: settingIconBg, borderColor: colors.border }]}>
              <Icon name="file-text" size={13} color={settingIconColor} />
              <Text style={[styles.statChipVal, { color: colors.foreground }]}>{applications.length}</Text>
              <Text style={[styles.statChipLabel, { color: colors.mutedForeground }]}>Bids</Text>
            </View>
          </View>
        </View>

        {/* ── SECTION 2: AUTOMATIC DEVICE BACKUPS ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground, marginTop: 20 }]}>AUTOMATIC DEVICE BACKUPS</Text>
        <View style={[styles.slickGroupCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.slickActionRow}>
            <View style={[styles.actionIconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="database" size={17} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <View style={styles.actionTitleRow}>
                <Text style={[styles.actionTitle, { color: colors.foreground }]}>SQLite Snapshots</Text>
                <View style={[styles.metaBadge, { backgroundColor: '#10B981' }]}>
                  <Text style={[styles.metaBadgeText, { color: '#FFFFFF' }]}>AUTO</Text>
                </View>
              </View>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]} numberOfLines={2}>
                Last local snapshot: {formatRelativeTime(backupSummary.lastSnapshotAt)} • {backupSummary.snapshotCount}/{backupSummary.maxSnapshots} snapshots retained
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.pillPrimaryBtn,
                { backgroundColor: colors.primary, width: 104 },
                (busy || snapshotBusy) && { opacity: 0.65 },
              ]}
              activeOpacity={0.8}
              onPress={handleSnapshotNow}
              disabled={busy || snapshotBusy}
            >
              {snapshotBusy ? (
                <ActivityIndicator size="small" color={colors.primaryForeground} />
              ) : (
                <>
                  <Icon name="save" size={12.5} color={colors.primaryForeground} />
                  <Text style={[styles.pillPrimaryText, { color: colors.primaryForeground }]}>Back Up Now</Text>
                </>
              )}
            </TouchableOpacity>
          </View>

          <View style={[styles.rowDivider, { backgroundColor: colors.border }]} />

          <View style={styles.slickActionRow}>
            <View style={[styles.actionIconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="rotate-ccw" size={17} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <Text style={[styles.actionTitle, { color: colors.foreground }]}>Restore from Device Snapshot</Text>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                {backupSummary.snapshots.length > 0
                  ? `${backupSummary.snapshots.length} local .db snapshot(s) available`
                  : 'Create a snapshot first to enable recovery'}
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.pillSecondaryBtn,
                {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1F5F9',
                  borderColor: colors.border,
                },
                busy && { opacity: 0.5 },
              ]}
              activeOpacity={0.8}
              onPress={() => setShowSnapshotPicker(true)}
              disabled={busy}
            >
              <Icon name="folder" size={12.5} color={colors.foreground} />
              <Text style={[styles.pillSecondaryText, { color: colors.foreground }]}>Choose</Text>
            </TouchableOpacity>
          </View>

          {Platform.OS === 'android' && (
            <>
              <View style={[styles.rowDivider, { backgroundColor: colors.border }]} />
              <View style={styles.slickActionRow}>
                <View style={[styles.actionIconWrap, { backgroundColor: settingIconBg }]}>
                  <Icon name="hard-drive" size={17} color={settingIconColor} />
                </View>
                <View style={styles.actionTextWrap}>
                  <View style={styles.actionTitleRow}>
                    <Text style={[styles.actionTitle, { color: colors.foreground }]}>External Folder Mirror</Text>
                    <View
                      style={[
                        styles.metaBadge,
                        { backgroundColor: backupSummary.safDirectoryUri ? '#10B981' : isDark ? 'rgba(255,255,255,0.12)' : '#E2E8F0' },
                      ]}
                    >
                      <Text
                        style={[
                          styles.metaBadgeText,
                          { color: backupSummary.safDirectoryUri ? '#FFFFFF' : colors.mutedForeground },
                        ]}
                      >
                        {backupSummary.safDirectoryUri ? 'ACTIVE' : 'OPTIONAL'}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.actionSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                    {backupSummary.safDirectoryUri
                      ? 'Mirrors rolling 5 .ipovaultbak files to external storage'
                      : 'Keep encrypted backups outside app uninstall scope'}
                  </Text>
                </View>
                <TouchableOpacity
                  style={[
                    styles.pillSecondaryBtn,
                    {
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1F5F9',
                      borderColor: colors.border,
                    },
                  ]}
                  activeOpacity={0.8}
                  onPress={handleConfigureSafFolder}
                >
                  <Icon name="folder-plus" size={12.5} color={colors.foreground} />
                  <Text style={[styles.pillSecondaryText, { color: colors.foreground }]}>
                    {backupSummary.safDirectoryUri ? 'Manage' : 'Select'}
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          )}

          <View style={[styles.rowDivider, { backgroundColor: colors.border }]} />

          <View style={styles.slickActionRow}>
            <View style={[styles.actionIconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="key" size={17} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <View style={styles.actionTitleRow}>
                <Text style={[styles.actionTitle, { color: colors.foreground }]}>Backup Recovery Key</Text>
                <View style={[styles.metaBadge, { backgroundColor: '#6366F1' }]}>
                  <Text style={[styles.metaBadgeText, { color: '#FFFFFF' }]}>AES-256</Text>
                </View>
              </View>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                Export Keystore key to decrypt backups on a new phone
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.pillSecondaryBtn,
                {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1F5F9',
                  borderColor: colors.border,
                },
              ]}
              activeOpacity={0.8}
              onPress={handleOpenRecoveryKey}
            >
              <Icon name="shield" size={12.5} color={colors.foreground} />
              <Text style={[styles.pillSecondaryText, { color: colors.foreground }]}>Key</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── SECTION 3: SELECTIVE CLOUD SYNC ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground, marginTop: 20 }]}>CLOUD SYNC PREFERENCES</Text>
        <View style={[styles.slickGroupCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.slickActionRow}>
            <View style={[styles.actionIconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="cloud" size={17} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <View style={styles.actionTitleRow}>
                <Text style={[styles.actionTitle, { color: colors.foreground }]}>Selective Firestore Sync</Text>
                <View
                  style={[
                    styles.metaBadge,
                    {
                      backgroundColor: !isCloudAuth
                        ? '#F59E0B'
                        : syncRuntime.status === 'offline_queued'
                        ? '#F59E0B'
                        : '#10B981',
                    },
                  ]}
                >
                  <View style={[styles.metaBadgeDot, { backgroundColor: '#FFFFFF' }]} />
                  <Text style={[styles.metaBadgeText, { color: '#FFFFFF' }]}>
                    {!isCloudAuth ? 'OFFLINE' : syncRuntime.status === 'offline_queued' ? 'QUEUED' : 'AUTO'}
                  </Text>
                </View>
              </View>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                {syncStatusLabel}
              </Text>
            </View>
            {!isCloudAuth && (
              <TouchableOpacity
                style={[styles.pillPrimaryBtn, { backgroundColor: colors.primary }]}
                activeOpacity={0.8}
                onPress={() => router.push('/auth')}
              >
                <Icon name="log-in" size={12.5} color={colors.primaryForeground} />
                <Text style={[styles.pillPrimaryText, { color: colors.primaryForeground }]}>Sign In</Text>
              </TouchableOpacity>
            )}
          </View>

          {isCloudAuth && (
            <>
              <View style={[styles.rowDivider, { backgroundColor: colors.border }]} />
              {[
                {
                  key: 'syncPreferences' as const,
                  title: 'App Preferences',
                  sub: 'Theme, layout & notification settings',
                  value: syncPrefs.syncPreferences,
                },
                {
                  key: 'syncTrackedIpos' as const,
                  title: 'Tracked IPOs & Watchlist',
                  sub: 'Watchlists & non-PII application status',
                  value: syncPrefs.syncTrackedIpos,
                },
                {
                  key: 'syncAccountLabelsOnly' as const,
                  title: 'Account Labels Only',
                  sub: 'Display names only (strips PAN & demat IDs)',
                  value: syncPrefs.syncAccountLabelsOnly,
                },
                {
                  key: 'syncConfidentialPii' as const,
                  title: 'Confidential PII (Opt-In)',
                  sub: 'PAN numbers, demat IDs & bank/UPI details',
                  value: syncPrefs.syncConfidentialPii,
                },
              ].map((item, idx) => (
                <React.Fragment key={item.key}>
                  {idx > 0 && <View style={[styles.rowDivider, { backgroundColor: colors.border, marginLeft: 16 }]} />}
                  <View style={styles.syncToggleRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={styles.actionTitleRow}>
                        <Text style={[styles.syncToggleTitle, { color: colors.foreground }]}>{item.title}</Text>
                        <View
                          style={[
                            styles.metaBadge,
                            { backgroundColor: item.value ? '#0EA5E9' : isDark ? 'rgba(255,255,255,0.12)' : '#E2E8F0' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.metaBadgeText,
                              { color: item.value ? '#FFFFFF' : colors.mutedForeground },
                            ]}
                          >
                            {item.value ? 'SYNCED TO CLOUD' : 'LOCAL ONLY'}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.actionSub, { color: colors.mutedForeground }]}>{item.sub}</Text>
                    </View>
                    <Switch
                      value={item.value}
                      onValueChange={(val) => handleToggleSyncPref(item.key, val)}
                      trackColor={{ false: isDark ? '#334155' : '#CBD5E1', true: '#10B98180' }}
                      thumbColor={item.value ? '#10B981' : '#FFFFFF'}
                    />
                  </View>
                </React.Fragment>
              ))}
            </>
          )}
        </View>

        {/* ── SECTION 4: MANUAL EXPORT & CLOUD RESTORE ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground, marginTop: 20 }]}>MANUAL EXPORT & RECOVERY</Text>
        <View style={[styles.slickGroupCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {/* Row 1: Manual JSON / CSV Export */}
          <View style={styles.slickActionRow}>
            <View style={[styles.actionIconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="download" size={17} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <View style={styles.actionTitleRow}>
                <Text style={[styles.actionTitle, { color: colors.foreground }]}>Manual Export</Text>
                <View style={[styles.metaBadge, { backgroundColor: '#3B82F6' }]}>
                  <Text style={[styles.metaBadgeText, { color: '#FFFFFF' }]}>JSON / CSV</Text>
                </View>
              </View>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                Optional power-user portable file export
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.pillPrimaryBtn,
                { backgroundColor: colors.primary },
                busy && { opacity: 0.65 },
              ]}
              activeOpacity={0.8}
              onPress={handleExport}
              disabled={busy}
            >
              {busy ? (
                <ActivityIndicator size="small" color={colors.primaryForeground} />
              ) : (
                <>
                  <Icon name="download" size={12.5} color={colors.primaryForeground} />
                  <Text style={[styles.pillPrimaryText, { color: colors.primaryForeground }]}>Export</Text>
                </>
              )}
            </TouchableOpacity>
          </View>

          <View style={[styles.rowDivider, { backgroundColor: colors.border }]} />

          {/* Row 2: Import Local Backup */}
          <View style={styles.slickActionRow}>
            <View style={[styles.actionIconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="upload" size={17} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <View style={styles.actionTitleRow}>
                <Text style={[styles.actionTitle, { color: colors.foreground }]}>Import Backup File</Text>
                <View style={[styles.metaBadge, { backgroundColor: '#8B5CF6' }]}>
                  <Text style={[styles.metaBadgeText, { color: '#FFFFFF' }]}>JSON / CSV</Text>
                </View>
              </View>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                Load & restore records from file
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.pillPrimaryBtn,
                { backgroundColor: colors.primary },
                busy && { opacity: 0.65 },
              ]}
              activeOpacity={0.8}
              onPress={handleImport}
              disabled={busy}
            >
              {busy ? (
                <ActivityIndicator size="small" color={colors.primaryForeground} />
              ) : (
                <>
                  <Icon name="upload" size={12.5} color={colors.primaryForeground} />
                  <Text style={[styles.pillPrimaryText, { color: colors.primaryForeground }]}>Import</Text>
                </>
              )}
            </TouchableOpacity>
          </View>

          <View style={[styles.rowDivider, { backgroundColor: colors.border }]} />

          {/* Row 3: Restore from Cloud */}
          <View style={styles.slickActionRow}>
            <View style={[styles.actionIconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="refresh-cw" size={17} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <View style={styles.actionTitleRow}>
                <Text style={[styles.actionTitle, { color: colors.foreground }]}>Restore from Cloud</Text>
                {latestMetadata ? (
                  <View style={[styles.metaBadge, { backgroundColor: '#0EA5E9' }]}>
                    <Text style={[styles.metaBadgeText, { color: '#FFFFFF' }]}>
                      {latestMetadata.applicationCount ?? 0} BIDS
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                {isCloudAuth ? 'Download synced categories from Firestore' : 'Sign in to access cloud'}
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.pillSecondaryBtn,
                {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1F5F9',
                  borderColor: colors.border,
                },
                (busy || isRestoring) && { opacity: 0.65 },
              ]}
              activeOpacity={0.8}
              onPress={handleCloudRestoreNow}
              disabled={busy || isRestoring}
            >
              {isRestoring ? (
                <ActivityIndicator size="small" color={colors.foreground} />
              ) : (
                <>
                  <Icon name="refresh-cw" size={12.5} color={colors.foreground} />
                  <Text style={[styles.pillSecondaryText, { color: colors.foreground }]}>
                    {isCloudAuth ? 'Restore' : 'Sign In'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* ── SECTION 4: DATA MANAGEMENT (SLICK DANGER CARD) ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground, marginTop: 20 }]}>DATA MANAGEMENT</Text>
        <View style={[styles.slickGroupCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.slickActionRow}>
            <View style={[styles.actionIconWrap, { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2' }]}>
              <Icon name="trash-2" size={17} color="#EF4444" />
            </View>
            <View style={styles.actionTextWrap}>
              <View style={styles.actionTitleRow}>
                <Text style={[styles.actionTitle, { color: '#EF4444' }]}>Clear All Data</Text>
                <View style={[styles.metaBadge, { backgroundColor: '#EF4444' }]}>
                  <Text style={[styles.metaBadgeText, { color: '#FFFFFF' }]}>PERMANENT</Text>
                </View>
              </View>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                Purge users, bids and local database
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.pillDangerBtn,
                {
                  backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FEF2F2',
                  borderColor: isDark ? 'rgba(239, 68, 68, 0.25)' : '#FECACA',
                },
              ]}
              activeOpacity={0.8}
              onPress={() => setShowClearDataModal(true)}
            >
              <Text style={styles.pillDangerText}>Clear</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── SECTION 5: SLICK PRIVACY BANNER ── */}
        <View
          style={[
            styles.privacyCard,
            {
              backgroundColor: colors.card,
              borderColor: isDark ? 'rgba(16, 185, 129, 0.25)' : 'rgba(16, 185, 129, 0.35)',
            },
          ]}
        >
          {/* Header Row */}
          <View style={styles.privacyHeaderRow}>
            <View
              style={[
                styles.privacyShieldWrap,
                { backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5' },
              ]}
            >
              <Icon name="shield" size={17} color="#10B981" />
            </View>
            <View style={{ flex: 1 }}>
              <View style={styles.privacyTitleRow}>
                <Text style={[styles.privacyTitle, { color: colors.foreground }]}>
                  Bank-Grade Privacy
                </Text>
                <View style={[styles.metaBadge, { backgroundColor: '#10B981' }]}>
                  <Text style={[styles.metaBadgeText, { color: '#FFFFFF' }]}>OFFLINE FIRST</Text>
                </View>
              </View>
              <Text style={[styles.privacySub, { color: colors.mutedForeground }]}>
                Your financial footprint remains strictly under your control.
              </Text>
            </View>
          </View>

          <View style={[styles.privacyDivider, { backgroundColor: colors.border }]} />

          <View style={styles.privacyPillarsList}>
            <View style={styles.pillarItem}>
              <View style={[styles.pillarIconBadge, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9' }]}>
                <Icon name="lock" size={11} color="#10B981" />
              </View>
              <Text style={[styles.pillarText, { color: colors.mutedForeground }]}>
                <Text style={[styles.pillarBold, { color: colors.foreground }]}>Local SQLite: </Text>
                Applications, PANs, and accounts never leave your device.
              </Text>
            </View>

            <View style={styles.pillarItem}>
              <View style={[styles.pillarIconBadge, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9' }]}>
                <Icon name="cloud" size={11} color="#3B82F6" />
              </View>
              <Text style={[styles.pillarText, { color: colors.mutedForeground }]}>
                <Text style={[styles.pillarBold, { color: colors.foreground }]}>Zero Tracking: </Text>
                Cloud sync is opt-in, encrypted, and isolated to your account.
              </Text>
            </View>

            <View style={styles.pillarItem}>
              <View style={[styles.pillarIconBadge, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9' }]}>
                <Icon name="check-circle" size={11} color="#8B5CF6" />
              </View>
              <Text style={[styles.pillarText, { color: colors.mutedForeground }]}>
                <Text style={[styles.pillarBold, { color: colors.foreground }]}>Zero Lock-In: </Text>
                Export raw files or wipe your database whenever you wish.
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Local Snapshot Picker Modal */}
      <Modal visible={showSnapshotPicker} transparent animationType="fade" onRequestClose={() => setShowSnapshotPicker(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setShowSnapshotPicker(false)}>
          <Pressable style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]} onPress={() => {}}>
            <Text style={[styles.modalTitle, { color: colors.foreground, marginBottom: 4 }]}>Device Snapshots</Text>
            <Text style={[styles.actionSub, { color: colors.mutedForeground, marginBottom: 12 }]}>
              Select a local SQLite snapshot to restore. A safety snapshot will be saved first.
            </Text>
            <ScrollView style={{ maxHeight: 220 }} showsVerticalScrollIndicator={false}>
              {backupSummary.snapshots.length === 0 ? (
                <Text style={[styles.actionSub, { color: colors.mutedForeground, textAlign: 'center', paddingVertical: 16 }]}>
                  No app-private snapshots yet. You can still restore an external .ipovaultbak file below.
                </Text>
              ) : (
                backupSummary.snapshots.map((snap) => (
                  <TouchableOpacity
                    key={snap.fileName}
                    style={[
                      styles.snapshotRow,
                      {
                        borderColor: colors.border,
                        backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC',
                      },
                    ]}
                    activeOpacity={0.75}
                    onPress={() => handleRestoreLocalSnapshot(snap)}
                  >
                    <View style={{ flex: 1 }}>
                      <View style={styles.actionTitleRow}>
                        <Text style={[styles.syncToggleTitle, { color: colors.foreground }]}>
                          {new Date(snap.timestamp).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </Text>
                        {snap.isEncrypted && (
                          <View style={[styles.metaBadge, { backgroundColor: '#6366F1' }]}>
                            <Text style={[styles.metaBadgeText, { color: '#FFFFFF' }]}>AES</Text>
                          </View>
                        )}
                        {snap.isPreRestore && (
                          <View style={[styles.metaBadge, { backgroundColor: '#F59E0B' }]}>
                            <Text style={[styles.metaBadgeText, { color: '#FFFFFF' }]}>PRE-RESTORE</Text>
                          </View>
                        )}
                      </View>
                      <Text style={[styles.actionSub, { color: colors.mutedForeground }]}>
                        {formatBytes(snap.sizeBytes)} • {snap.fileName}
                      </Text>
                    </View>
                    <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>

            <View style={{ marginTop: 10, gap: 8 }}>
              <TextInput
                value={externalRecoveryKeyInput}
                onChangeText={setExternalRecoveryKeyInput}
                placeholder="Optional recovery key (for new-device restore)"
                placeholderTextColor={colors.mutedForeground}
                autoCapitalize="characters"
                autoCorrect={false}
                style={[
                  styles.recoveryInput,
                  {
                    color: colors.foreground,
                    borderColor: colors.border,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC',
                  },
                ]}
              />
              <TouchableOpacity
                style={[styles.deleteActionBtn, { backgroundColor: colors.primary }]}
                activeOpacity={0.85}
                onPress={handlePickExternalSnapshot}
              >
                <Text style={[styles.deleteActionBtnText, { color: colors.primaryForeground }]}>
                  Pick External .ipovaultbak File
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[
                styles.modalCancelBtn,
                { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9', borderColor: colors.border, marginTop: 10 },
              ]}
              activeOpacity={0.8}
              onPress={() => setShowSnapshotPicker(false)}
            >
              <Text style={[styles.modalCancelBtnText, { color: colors.foreground }]}>Close</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Recovery Key Export / Import Modal */}
      <Modal visible={showRecoveryKeyModal} transparent animationType="fade" onRequestClose={() => setShowRecoveryKeyModal(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setShowRecoveryKeyModal(false)}>
          <Pressable style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]} onPress={() => {}}>
            <Text style={[styles.modalTitle, { color: colors.foreground, marginBottom: 4 }]}>Backup Recovery Key</Text>
            <Text style={[styles.actionSub, { color: colors.mutedForeground, marginBottom: 12 }]}>
              Stored in Android Keystore. Export this key if you mirror backups externally, and always store it separately from your .ipovaultbak backup folder (never in the same directory).
            </Text>
            <View
              style={[
                styles.recoveryKeyBox,
                {
                  borderColor: colors.border,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC',
                },
              ]}
            >
              <Text selectable style={[styles.recoveryKeyText, { color: colors.foreground }]}>
                {recoveryKeyValue}
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.deleteActionBtn, { backgroundColor: colors.primary, marginTop: 10 }]}
              activeOpacity={0.85}
              onPress={handleShareRecoveryKey}
            >
              <Text style={[styles.deleteActionBtnText, { color: colors.primaryForeground }]}>Export Recovery Key File</Text>
            </TouchableOpacity>

            <Text style={[styles.sectionLabel, { color: colors.mutedForeground, marginTop: 16 }]}>IMPORT EXISTING KEY</Text>
            <TextInput
              value={importRecoveryKeyInput}
              onChangeText={setImportRecoveryKeyInput}
              placeholder="Paste IPOV-XXXX-... key"
              placeholderTextColor={colors.mutedForeground}
              autoCapitalize="characters"
              autoCorrect={false}
              style={[
                styles.recoveryInput,
                {
                  color: colors.foreground,
                  borderColor: colors.border,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC',
                },
              ]}
            />
            <TouchableOpacity
              style={[
                styles.modalCancelBtn,
                { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9', borderColor: colors.border, marginTop: 8 },
              ]}
              activeOpacity={0.8}
              onPress={handleSaveImportedRecoveryKey}
            >
              <Text style={[styles.modalCancelBtnText, { color: colors.foreground }]}>Save Imported Key to Keystore</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.modalCancelBtn,
                { backgroundColor: 'transparent', borderColor: 'transparent', marginTop: 6 },
              ]}
              activeOpacity={0.8}
              onPress={() => setShowRecoveryKeyModal(false)}
            >
              <Text style={[styles.modalCancelBtnText, { color: colors.mutedForeground }]}>Close</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Clear All Data Modal */}
      <Modal visible={showClearDataModal} transparent animationType="fade" onRequestClose={() => setShowClearDataModal(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setShowClearDataModal(false)}>
          <Pressable style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]} onPress={() => {}}>
            <View style={{ alignItems: 'center', gap: 12, paddingVertical: 8 }}>
              <View style={[styles.deleteIconWrap, { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#FEF2F2' }]}>
                <Icon name="trash-2" size={26} color="#EF4444" />
              </View>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Clear All Data</Text>
              <Text style={[styles.deleteModalDesc, { color: colors.mutedForeground }]}>
                This will permanently delete all your local data including users, IPOs, applications, broker accounts and settings.
              </Text>

              <View style={[styles.dangerWarningBox, { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FEF2F2', borderColor: isDark ? 'rgba(239, 68, 68, 0.3)' : '#FECACA' }]}>
                <Icon name="alert-triangle" size={15} color="#EF4444" />
                <Text style={[styles.dangerWarningText, { color: '#EF4444' }]}>
                  This action cannot be undone.
                </Text>
              </View>
            </View>

            <View style={{ gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={[styles.deleteActionBtn, { backgroundColor: '#EF4444' }]}
                activeOpacity={0.85}
                onPress={handleConfirmClearData}
                disabled={busy}
              >
                <Text style={styles.deleteActionBtnText}>Delete All Data</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalCancelBtn, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9', borderColor: colors.border }]}
                activeOpacity={0.8}
                onPress={() => setShowClearDataModal(false)}
              >
                <Text style={[styles.modalCancelBtnText, { color: colors.foreground }]}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <ProGateSheet
        visible={isGateVisible}
        feature={gatedFeature}
        onClose={closeGate}
        onRewardedSuccess={onRewardedSuccess}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  screenSubtitle: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  sectionLabel: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 0.9,
    marginBottom: 8,
    paddingHorizontal: 4,
    textTransform: 'uppercase',
  },

  // ── Overview Card ──
  overviewCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  overviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  overviewIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overviewTitle: {
    fontSize: 14.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.2,
  },
  overviewSub: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 2,
  },
  statChipsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  statChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 12,
    borderWidth: 1,
    gap: 5,
  },
  statChipVal: { fontSize: 13, fontFamily: 'GoogleSansFlex_700Bold' },
  statChipLabel: { fontSize: 11, fontFamily: 'GoogleSansFlex_500Medium' },

  // ── Slick Grouped Card & Rows ──
  slickGroupCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  slickActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 12,
  },
  actionIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTextWrap: {
    flex: 1,
    gap: 2,
  },
  actionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actionTitle: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.1,
  },
  actionSub: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 15,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 65,
  },
  metaBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  metaBadgeDot: {
    width: 4.5,
    height: 4.5,
    borderRadius: 2.25,
  },
  metaBadgeText: {
    fontSize: 9.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.3,
  },

  // ── Slick Pill CTAs ──
  pillPrimaryBtn: {
    height: 34,
    width: 86,
    borderRadius: 9999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5.5,
  },
  pillPrimaryText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.1,
  },
  pillSecondaryBtn: {
    height: 34,
    width: 86,
    borderRadius: 9999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5.5,
  },
  pillSecondaryText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.1,
  },
  pillDangerBtn: {
    height: 34,
    width: 86,
    borderRadius: 9999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5.5,
  },
  pillDangerText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    color: '#EF4444',
  },

  // ── Privacy Card (Slick) ──
  privacyCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    marginTop: 20,
    gap: 12,
  },
  privacyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  privacyShieldWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  privacyTitle: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.2,
  },
  privacySub: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 1,
  },
  privacyDivider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  privacyPillarsList: {
    gap: 9,
  },
  pillarItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  pillarIconBadge: {
    width: 20,
    height: 20,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillarText: {
    flex: 1,
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 15,
  },
  pillarBold: {
    fontFamily: 'GoogleSansFlex_700Bold',
  },

  // ── Clear Modal ──
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '94%',
    maxWidth: 400,
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    overflow: 'hidden',
  },
  modalTitle: {
    fontSize: 17,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.3,
  },
  deleteIconWrap: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteModalDesc: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    textAlign: 'center',
    lineHeight: 18,
  },
  dangerWarningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  dangerWarningText: { fontSize: 12, fontFamily: 'GoogleSansFlex_700Bold' },
  deleteActionBtn: {
    height: 44,
    borderRadius: 9999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteActionBtnText: { color: '#FFFFFF', fontSize: 13.5, fontFamily: 'GoogleSansFlex_700Bold' },
  modalCancelBtn: {
    height: 44,
    borderRadius: 9999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelBtnText: { fontSize: 13.5, fontFamily: 'GoogleSansFlex_700Bold' },
  syncToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingVertical: 11,
    gap: 10,
  },
  syncToggleTitle: {
    fontSize: 13.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.1,
  },
  snapshotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 8,
    gap: 8,
  },
  recoveryInput: {
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 12.5,
    fontFamily: 'SpaceMono_400Regular',
  },
  recoveryKeyBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  recoveryKeyText: {
    fontSize: 11.5,
    fontFamily: 'SpaceMono_400Regular',
    lineHeight: 17,
  },
});
