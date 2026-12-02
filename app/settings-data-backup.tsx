import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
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
import { ScoopedBottomSheet } from '@/components/ui/ScoopedBottomSheet';
import { IOSToggle } from '@/components/ui/IOSToggle';
import { useProGate } from '@/hooks/useProGate';
import { ProGateSheet } from '@/components/gates/ProGateSheet';
import {
  SYNC_CATEGORY_OPTIONS,
  type SelectableSyncCategory,
} from '@/services/cloud/cloudSyncPreferences';
import { XLSX_MIME } from '@/utils/exportUtils';

async function shareFile(
  content: string,
  filename: string,
  mimeType: string,
  onSuccess?: (title: string, message: string) => void,
  encoding: 'utf8' | 'base64' = 'utf8'
): Promise<boolean> {
  if (Platform.OS === 'web') {
    let blobPart: BlobPart = content;
    if (encoding === 'base64') {
      const binary = atob(content);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      blobPart = bytes;
    }
    const blob = new Blob([blobPart], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    if (onSuccess) {
      onSuccess('File Saved', `Downloaded ${filename} successfully.`);
    }
    return true;
  }

  const fsEncoding =
    encoding === 'base64'
      ? FileSystem.EncodingType.Base64
      : FileSystem.EncodingType.UTF8;

  if (Platform.OS === 'android') {
    const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!permission.granted) return false;

    const fileUri = await FileSystem.StorageAccessFramework.createFileAsync(
      permission.directoryUri,
      filename,
      mimeType
    );
    await FileSystem.writeAsStringAsync(fileUri, content, { encoding: fsEncoding });
    if (onSuccess) {
      onSuccess('File Saved', `Saved ${filename} to the folder you selected.`);
    }
    return true;
  }

  const path = `${FileSystem.cacheDirectory}${filename}`;
  await FileSystem.writeAsStringAsync(path, content, { encoding: fsEncoding });
  const available = await Sharing.isAvailableAsync();
  if (available) {
    await Sharing.shareAsync(path, { mimeType, dialogTitle: 'Save Portfolio File' });
  } else if (onSuccess) {
    onSuccess('Saved', `File saved to:\n${path}`);
  }
  return true;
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
    applications,
    bankAccounts,
    exportJSON,
    exportXLSX,
    importJSON,
    importCSV,
    clearAllData,
  } = useDB();
  const { showSuccess, showError } = useDialog();
  const { user: authUser } = useAuth();
  const { isGateVisible, gatedFeature, closeGate, onRewardedSuccess, requireExportAccess } = useProGate();

  const {
    isAuthenticated: isCloudAuth,
    isSyncing,
    isRestoring,
    lastSyncTime,
    syncPrefs,
    toggleCloudSync,
    toggleSyncCategory,
    syncNow,
  } = useFirestoreSync();

  const [busy, setBusy] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showClearDataModal, setShowClearDataModal] = useState(false);

  const topPad = Platform.OS === 'web' ? 24 : insets.top;

  const isCloudSyncOn = isCloudAuth && syncPrefs.cloudSyncEnabled;
  const selectedCategoryCount = SYNC_CATEGORY_OPTIONS.filter(
    (opt) => syncPrefs.categories[opt.key]
  ).length;

  const getCategoryCountLabel = (cat: SelectableSyncCategory): string => {
    switch (cat) {
      case 'profiles':
        return `${users.length} saved`;
      case 'applications':
        return `${applications.length} saved`;
      case 'bankAccounts':
        return `${bankAccounts.length} saved`;
    }
  };

  const handleToggleMasterCloudSync = async (enabled: boolean) => {
    try {
      Haptics.selectionAsync();
    } catch {}

    if (!isCloudAuth) {
      router.push('/auth');
      return;
    }

    const res = await toggleCloudSync(enabled);
    if (!res.success && res.error) {
      showError('Cloud Sync Notice', res.error);
    }
  };

  const handleToggleCategory = async (category: SelectableSyncCategory, enabled: boolean) => {
    try {
      Haptics.selectionAsync();
    } catch {}

    if (!isCloudAuth) {
      router.push('/auth');
      return;
    }

    const res = await toggleSyncCategory(category, enabled);
    if (!res.success && res.error) {
      showError('Sync Notice', res.error);
    }
  };

  const handleOpenExport = () => {
    try {
      Haptics.selectionAsync();
    } catch {}
    setShowExportModal(true);
  };

  const handleExportBackupFile = async () => {
    setShowExportModal(false);
    setBusy(true);
    try {
      const jsonStr = await exportJSON();
      const dateStr = new Date().toISOString().slice(0, 10);
      await shareFile(jsonStr, `ipovault_backup_${dateStr}.json`, 'application/json', (title, msg) => {
        showSuccess(title, msg);
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      showError('Export Failed', e?.message ?? 'Could not save backup file.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportSpreadsheet = () => {
    setShowExportModal(false);
    requireExportAccess(async () => {
      setBusy(true);
      try {
        const workbookBase64 = await exportXLSX();
        const dateStr = new Date().toISOString().slice(0, 10);
        await shareFile(
          workbookBase64,
          `ipovault_records_${dateStr}.xlsx`,
          XLSX_MIME,
          (title, msg) => {
            showSuccess(title, msg);
          },
          'base64'
        );
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (e: any) {
        showError('Export Failed', e?.message ?? 'Could not save Excel workbook.');
      } finally {
        setBusy(false);
      }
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

      const pickedName = result.assets[0].name?.toLowerCase() || '';
      if (pickedName.endsWith('.xlsx') || pickedName.endsWith('.xls') || pickedName.endsWith('.pdf')) {
        showError(
          'Use JSON Backup to Restore',
          'Excel (.xlsx) and PDF files are for viewing and reporting. Please pick an IPOVault .json backup file to restore data.'
        );
        return;
      }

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

      const isJSON = pickedName.endsWith('.json') || text.trimStart().startsWith('{');
      const stats = isJSON ? await importJSON(text) : await importCSV(text);

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showSuccess(
        'Import Complete',
        `Loaded from file:\n• ${stats.users} account(s)\n• ${stats.ipos} IPO(s)\n• ${stats.applications} application(s)`
      );
    } catch (e: any) {
      showError(
        'Import Failed',
        e?.message ?? 'Could not read that file. Please choose a backup or spreadsheet exported from IPOVault.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCloudSyncNow = async () => {
    try {
      Haptics.selectionAsync();
    } catch {}

    if (!isCloudAuth) {
      router.push('/auth');
      return;
    }

    if (selectedCategoryCount === 0) {
      showError('No Data Selected', 'Select at least one category above to sync to the cloud.');
      return;
    }

    setBusy(true);
    try {
      const res = await syncNow();
      if (res.success) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showSuccess('Backup Up to Date', 'Your selected data is safely backed up to your account.');
      } else {
        showError('Backup Failed', res.error || 'Could not reach cloud backup. Your local data is still safe.');
      }
    } catch (e: any) {
      showError('Backup Failed', e?.message || 'Could not reach cloud backup right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmClearData = async () => {
    setShowClearDataModal(false);
    setBusy(true);
    try {
      await clearAllData();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showSuccess(
        'Device Data Cleared',
        isCloudAuth
          ? 'Saved records have been removed from this device. Your cloud backup remains untouched.'
          : 'All saved accounts, IPOs, and application records on this device have been removed.'
      );
    } catch (e: any) {
      showError('Error', e?.message || 'Failed to clear device data.');
    } finally {
      setBusy(false);
    }
  };

  const formattedLastSync = lastSyncTime
    ? new Date(lastSyncTime).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  const cloudStatusText = !isCloudAuth
    ? 'Sign in to automatically back up your data across devices.'
    : !syncPrefs.cloudSyncEnabled
    ? 'Paused — data already synced stays safe in your account.'
    : isSyncing || isRestoring
    ? 'Backing up your latest changes…'
    : selectedCategoryCount === 0
    ? 'Select which data you want to sync below.'
    : formattedLastSync
    ? `Auto-sync active • Last updated ${formattedLastSync}`
    : `Auto-sync active for ${authUser?.email || 'your account'}`;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Data & Backup"
        centerTitle
        showBack
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: topPad + 60 + 12,
          paddingBottom: insets.bottom + 48,
        }}
      >
        {/* ── SECTION 1: CLOUD SYNC & SELECTIVE CATEGORIES ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>CLOUD BACKUP</Text>
        <View style={[styles.heroCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.heroHeaderRow}>
            <View
              style={[
                styles.heroIconWrap,
                {
                  backgroundColor: isCloudSyncOn
                    ? isDark
                      ? 'rgba(16, 185, 129, 0.16)'
                      : '#ECFDF5'
                    : settingIconBg,
                },
              ]}
            >
              <Icon
                name={isCloudSyncOn ? 'cloud' : 'cloud-off'}
                size={19}
                color={isCloudSyncOn ? '#10B981' : settingIconColor}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.heroTitle, { color: colors.foreground }]}>Allow Cloud Sync</Text>
              <Text style={[styles.heroSub, { color: colors.mutedForeground }]}>
                {cloudStatusText}
              </Text>
            </View>
            <IOSToggle
              value={isCloudSyncOn}
              onValueChange={handleToggleMasterCloudSync}
              disabled={busy}
            />
          </View>

          {/* Summary Counts */}
          <View style={styles.statChipsRow}>
            <View style={[styles.statChip, { backgroundColor: settingIconBg, borderColor: colors.border }]}>
              <Icon name="users" size={13} color={settingIconColor} />
              <Text style={[styles.statChipVal, { color: colors.foreground }]}>{users.length}</Text>
              <Text style={[styles.statChipLabel, { color: colors.mutedForeground }]}>Accounts</Text>
            </View>

            <View style={[styles.statChip, { backgroundColor: settingIconBg, borderColor: colors.border }]}>
              <Icon name="file-text" size={13} color={settingIconColor} />
              <Text style={[styles.statChipVal, { color: colors.foreground }]}>{applications.length}</Text>
              <Text style={[styles.statChipLabel, { color: colors.mutedForeground }]}>Bids</Text>
            </View>

            <View style={[styles.statChip, { backgroundColor: settingIconBg, borderColor: colors.border }]}>
              <Icon name="credit-card" size={13} color={settingIconColor} />
              <Text style={[styles.statChipVal, { color: colors.foreground }]}>{bankAccounts.length}</Text>
              <Text style={[styles.statChipLabel, { color: colors.mutedForeground }]}>Banks</Text>
            </View>
          </View>

          {/* Selective Sync Checklist (shown when Allow Cloud Sync is enabled) */}
          {isCloudSyncOn && (
            <View style={[styles.selectiveSection, { borderTopColor: colors.border }]}>
              <View style={styles.selectiveHeaderRow}>
                <Text style={[styles.selectiveHeading, { color: colors.mutedForeground }]}>
                  WHAT TO SYNC TO CLOUD
                </Text>
                <Text style={[styles.selectiveCount, { color: colors.mutedForeground }]}>
                  {selectedCategoryCount} of {SYNC_CATEGORY_OPTIONS.length} active
                </Text>
              </View>

              <View>
                {SYNC_CATEGORY_OPTIONS.map((option, idx) => {
                  const isEnabled = syncPrefs.categories[option.key];
                  const isLast = idx === SYNC_CATEGORY_OPTIONS.length - 1;
                  return (
                    <View key={option.key}>
                      <View style={styles.selectiveRow}>
                        <View style={[styles.selectiveIconWrap, { backgroundColor: settingIconBg }]}>
                          <Icon name={option.icon as any} size={15} color={settingIconColor} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.selectiveTitle, { color: colors.foreground }]}>
                            {option.title}
                          </Text>
                          <Text style={[styles.selectiveSub, { color: colors.mutedForeground }]}>
                            {option.subtitle} • {getCategoryCountLabel(option.key)}
                          </Text>
                        </View>
                        <IOSToggle
                          value={isEnabled}
                          onValueChange={(val) => handleToggleCategory(option.key, val)}
                          disabled={busy}
                        />
                      </View>
                      {!isLast && (
                        <View style={[styles.selectiveDivider, { backgroundColor: colors.border }]} />
                      )}
                    </View>
                  );
                })}
              </View>
            </View>
          )}

          <View style={[styles.cardFooterRow, { borderTopColor: colors.border }]}>
            <Text style={[styles.cardFooterHint, { color: colors.mutedForeground }]}>
              {!isCloudAuth
                ? 'Currently saved only on this phone'
                : !syncPrefs.cloudSyncEnabled
                ? 'Existing cloud data stays untouched while paused'
                : 'New changes since turn-off auto-sync when enabled'}
            </Text>
            {(!isCloudAuth || syncPrefs.cloudSyncEnabled) && (
              <TouchableOpacity
                style={[
                  styles.pillPrimaryBtn,
                  { backgroundColor: colors.primary },
                  (busy || isSyncing || (isCloudAuth && selectedCategoryCount === 0)) && { opacity: 0.6 },
                ]}
                activeOpacity={0.8}
                onPress={handleCloudSyncNow}
                disabled={busy || isSyncing || (isCloudAuth && selectedCategoryCount === 0)}
              >
                {isSyncing ? (
                  <ActivityIndicator size="small" color={colors.primaryForeground} />
                ) : (
                  <>
                    <Icon
                      name={isCloudAuth ? 'refresh-cw' : 'log-in'}
                      size={12.5}
                      color={colors.primaryForeground}
                    />
                    <Text style={[styles.pillPrimaryText, { color: colors.primaryForeground }]}>
                      {isCloudAuth ? 'Sync Now' : 'Sign In'}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* ── SECTION 2: FILES & PORTABLE BACKUPS ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground, marginTop: 22 }]}>
          FILES & BACKUPS
        </Text>
        <View style={[styles.groupCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.actionRow}>
            <View style={[styles.actionIconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="download" size={17} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <Text style={[styles.actionTitle, { color: colors.foreground }]}>Export Data</Text>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]}>
                Save an Excel workbook (.xlsx) or JSON backup
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.pillSecondaryBtn,
                {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1F5F9',
                  borderColor: colors.border,
                },
                busy && { opacity: 0.65 },
              ]}
              activeOpacity={0.8}
              onPress={handleOpenExport}
              disabled={busy}
            >
              {busy ? (
                <ActivityIndicator size="small" color={colors.foreground} />
              ) : (
                <>
                  <Icon name="download" size={12.5} color={colors.foreground} />
                  <Text style={[styles.pillSecondaryText, { color: colors.foreground }]}>Export</Text>
                </>
              )}
            </TouchableOpacity>
          </View>

          <View style={[styles.rowDivider, { backgroundColor: colors.border }]} />

          <View style={styles.actionRow}>
            <View style={[styles.actionIconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="upload" size={17} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <Text style={[styles.actionTitle, { color: colors.foreground }]}>Import from File</Text>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]}>
                Restore records from an IPOVault JSON backup
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.pillSecondaryBtn,
                {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1F5F9',
                  borderColor: colors.border,
                },
                busy && { opacity: 0.65 },
              ]}
              activeOpacity={0.8}
              onPress={handleImport}
              disabled={busy}
            >
              <Icon name="upload" size={12.5} color={colors.foreground} />
              <Text style={[styles.pillSecondaryText, { color: colors.foreground }]}>Import</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── SECTION 3: DEVICE STORAGE RESET ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground, marginTop: 22 }]}>
          DEVICE STORAGE
        </Text>
        <View style={[styles.groupCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.actionRow}>
            <View
              style={[
                styles.actionIconWrap,
                { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2' },
              ]}
            >
              <Icon name="trash-2" size={17} color="#EF4444" />
            </View>
            <View style={styles.actionTextWrap}>
              <Text style={[styles.actionTitle, { color: '#EF4444' }]}>Clear Data on This Phone</Text>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]}>
                {isCloudAuth
                  ? 'Clears this device only; cloud backup stays safe'
                  : 'Permanently removes saved accounts, IPOs & bids'}
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.pillDangerBtn,
                {
                  backgroundColor: '#EF4444',
                  borderColor: '#EF4444',
                },
                busy && { opacity: 0.65 },
              ]}
              activeOpacity={0.8}
              onPress={() => setShowClearDataModal(true)}
              disabled={busy}
            >
              <Text style={styles.pillDangerText}>Clear</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

      {/* Export Format Bottom Sheet */}
      <ScoopedBottomSheet
        visible={showExportModal}
        onClose={() => setShowExportModal(false)}
        autoHeight
      >
        <View style={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}>
          <View style={styles.exportSheetHeader}>
            <Text style={[styles.exportSheetTitle, { color: colors.foreground }]}>
              Export Data
            </Text>
            <Text style={[styles.exportSheetSub, { color: colors.mutedForeground }]}>
              Select a format to save or share
            </Text>
          </View>

          <View
            style={[
              styles.exportSheetGroup,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <TouchableOpacity
              style={styles.exportSheetRow}
              activeOpacity={0.7}
              onPress={handleExportSpreadsheet}
            >
              <View
                style={[
                  styles.exportSheetIconWrap,
                  {
                    backgroundColor: isDark
                      ? 'rgba(33, 115, 70, 0.22)'
                      : 'rgba(33, 115, 70, 0.12)',
                  },
                ]}
              >
                <Icon
                  name="file-text"
                  size={17}
                  color={isDark ? '#34D399' : '#217346'}
                />
              </View>
              <View style={styles.exportSheetTextWrap}>
                <Text style={[styles.exportOptionTitle, { color: colors.foreground }]}>
                  Excel Workbook
                </Text>
                <Text style={[styles.exportOptionSub, { color: colors.mutedForeground }]}>
                  Applications, accounts &amp; banks
                </Text>
              </View>
              <View
                style={[
                  styles.extTag,
                  {
                    backgroundColor: '#217346',
                  },
                ]}
              >
                <Text style={styles.extTagText}>.XLSX</Text>
              </View>
              <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
            </TouchableOpacity>

            <View style={[styles.exportSheetDivider, { backgroundColor: colors.border }]} />

            <TouchableOpacity
              style={styles.exportSheetRow}
              activeOpacity={0.7}
              onPress={handleExportBackupFile}
            >
              <View
                style={[
                  styles.exportSheetIconWrap,
                  {
                    backgroundColor: isDark
                      ? 'rgba(99, 102, 241, 0.22)'
                      : '#EEF2FF',
                  },
                ]}
              >
                <Icon
                  name="hard-drive"
                  size={17}
                  color={isDark ? '#818CF8' : '#4F46E5'}
                />
              </View>
              <View style={styles.exportSheetTextWrap}>
                <Text style={[styles.exportOptionTitle, { color: colors.foreground }]}>
                  App Backup
                </Text>
                <Text style={[styles.exportOptionSub, { color: colors.mutedForeground }]}>
                  Full data snapshot to restore in IPOVault
                </Text>
              </View>
              <View
                style={[
                  styles.extTag,
                  {
                    backgroundColor: '#4F46E5',
                  },
                ]}
              >
                <Text style={styles.extTagText}>.JSON</Text>
              </View>
              <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
            </TouchableOpacity>
          </View>
        </View>
      </ScoopedBottomSheet>

      {/* Clear Device Data Modal */}
      <Modal visible={showClearDataModal} transparent animationType="fade" onRequestClose={() => setShowClearDataModal(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setShowClearDataModal(false)}>
          <Pressable style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]} onPress={() => {}}>
            <View style={{ alignItems: 'center', gap: 10, paddingVertical: 6 }}>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Clear Data on This Phone?</Text>
              <Text style={[styles.deleteModalDesc, { color: colors.mutedForeground }]}>
                {isCloudAuth
                  ? 'This removes saved accounts, IPOs, bids, and bank balances stored on this phone. Your cloud backup will stay safe.'
                  : 'This removes all saved accounts, IPOs, bids, and bank balances from this phone.'}
              </Text>

              {!isCloudAuth && (
                <Text style={[styles.dangerWarningText, { color: '#EF4444' }]}>
                  You are not signed in — this cannot be undone.
                </Text>
              )}
            </View>

            <View style={{ gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={[styles.deleteActionBtn, { backgroundColor: '#EF4444' }]}
                activeOpacity={0.85}
                onPress={handleConfirmClearData}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.deleteActionBtnText}>Clear Device Data</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.modalCancelBtn,
                  { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9', borderColor: colors.border },
                ]}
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
  sectionLabel: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 0.9,
    marginBottom: 8,
    paddingHorizontal: 4,
    textTransform: 'uppercase',
  },

  // ── Hero Cloud Backup Card ──
  heroCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  heroHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  heroIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.2,
  },
  heroSub: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 16.5,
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
    borderRadius: 10,
    borderWidth: 1,
    gap: 5,
  },
  statChipVal: { fontSize: 13, fontFamily: 'GoogleSansFlex_700Bold' },
  statChipLabel: { fontSize: 11, fontFamily: 'GoogleSansFlex_500Medium' },

  // ── Selective Sync Checklist ──
  selectiveSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
    gap: 8,
  },
  selectiveHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  selectiveHeading: {
    fontSize: 10.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 0.8,
  },
  selectiveCount: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  selectiveListCard: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
  selectiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 10,
  },
  selectiveIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectiveTitle: {
    fontSize: 13.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  selectiveSub: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 1,
  },
  selectiveDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 54,
  },

  cardFooterRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  cardFooterHint: {
    flex: 1,
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
  },

  // ── Grouped Rows ──
  groupCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingVertical: 14,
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
  actionTitle: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.1,
  },
  actionSub: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 15.5,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 65,
  },

  // ── Pill CTAs ──
  pillPrimaryBtn: {
    height: 34,
    paddingHorizontal: 14,
    minWidth: 92,
    borderRadius: 9999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pillPrimaryText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.1,
  },
  pillSecondaryBtn: {
    height: 34,
    width: 88,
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
    width: 88,
    borderRadius: 9999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillDangerText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    color: '#FFFFFF',
  },

  // ── Reassurance Footer ──
  reassuranceFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 22,
    paddingHorizontal: 12,
  },
  reassuranceText: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 16,
    textAlign: 'center',
  },

  // ── Modals ──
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
  modalSub: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 2,
  },
  exportSheetHeader: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 14,
  },
  exportSheetTitle: {
    fontSize: 18,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.3,
  },
  exportSheetSub: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 2,
  },
  exportSheetGroup: {
    marginHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  exportSheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  exportSheetIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportSheetTextWrap: {
    flex: 1,
    gap: 1,
  },
  exportSheetDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 64,
  },
  extTag: {
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 6,
  },
  extTagText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.4,
  },
  exportOptionTitle: {
    fontSize: 14.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  exportOptionSub: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 1,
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
});
