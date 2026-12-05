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
import { PrimaryCTAButton } from '@/components/ui/PrimaryCTAButton';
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
            <View style={styles.rowIconSlot}>
              <Icon
                name={isCloudSyncOn ? 'cloud' : 'cloud-off'}
                size={18}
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

          {/* Selective Sync Checklist (shown when Allow Cloud Sync is enabled) */}
          {isCloudSyncOn && (
            <View style={[styles.selectiveSection, { borderTopColor: colors.border }]}>
              <View style={styles.selectiveHeaderRow}>
                <Text style={[styles.selectiveHeading, { color: colors.mutedForeground }]}>
                  SYNCED DATA ({selectedCategoryCount}/{SYNC_CATEGORY_OPTIONS.length})
                </Text>
              </View>

              <View>
                {SYNC_CATEGORY_OPTIONS.map((option, idx) => {
                  const isEnabled = syncPrefs.categories[option.key];
                  const isLast = idx === SYNC_CATEGORY_OPTIONS.length - 1;
                  return (
                    <View key={option.key}>
                      <View style={styles.selectiveRow}>
                        <View style={styles.rowIconSlot}>
                          <Icon name={option.icon as any} size={16} color={colors.mutedForeground} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.selectiveTitle, { color: colors.foreground }]}>
                            {option.title}
                          </Text>
                          <Text style={[styles.selectiveSub, { color: colors.mutedForeground }]}>
                            {getCategoryCountLabel(option.key)}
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

          {(!isCloudAuth || syncPrefs.cloudSyncEnabled) && (
            <View style={[styles.cardFooterRow, { borderTopColor: colors.border }]}>
              <Text style={[styles.cardFooterHint, { color: colors.mutedForeground }]}>
                {!isCloudAuth
                  ? 'Stored locally on this phone'
                  : formattedLastSync
                  ? `Last synced ${formattedLastSync}`
                  : 'Sync latest local changes'}
              </Text>
              <PrimaryCTAButton
                onPress={handleCloudSyncNow}
                loading={isSyncing}
                disabled={busy || isSyncing || (isCloudAuth && selectedCategoryCount === 0)}
                title={isCloudAuth ? 'Sync Now' : 'Sign In'}
                contentStyle={{ minHeight: 34, paddingHorizontal: 14, paddingVertical: 6 }}
                textStyle={{ fontSize: 13 }}
              />
            </View>
          )}
        </View>

        {/* ── SECTION 2: FILES & PORTABLE BACKUPS ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground, marginTop: 22 }]}>
          FILES & BACKUPS
        </Text>
        <View style={[styles.groupCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <TouchableOpacity
            style={styles.actionRow}
            activeOpacity={0.72}
            onPress={handleOpenExport}
            disabled={busy}
          >
            <View style={styles.rowIconSlot}>
              <Icon name="download" size={18} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <Text style={[styles.actionTitle, { color: colors.foreground }]}>Export Data</Text>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]}>
                Excel (.xlsx) or JSON backup
              </Text>
            </View>
            {busy ? (
              <ActivityIndicator size="small" color={colors.mutedForeground} />
            ) : (
              <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
            )}
          </TouchableOpacity>

          <View style={[styles.rowDivider, { backgroundColor: colors.border }]} />

          <TouchableOpacity
            style={styles.actionRow}
            activeOpacity={0.72}
            onPress={handleImport}
            disabled={busy}
          >
            <View style={styles.rowIconSlot}>
              <Icon name="upload" size={18} color={settingIconColor} />
            </View>
            <View style={styles.actionTextWrap}>
              <Text style={[styles.actionTitle, { color: colors.foreground }]}>Import from File</Text>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]}>
                Restore from an IPOVault .json backup
              </Text>
            </View>
            <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
          </TouchableOpacity>
        </View>

        {/* ── SECTION 3: DEVICE STORAGE RESET ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground, marginTop: 22 }]}>
          DEVICE STORAGE
        </Text>
        <View style={[styles.groupCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.actionRow}>
            <View style={styles.rowIconSlot}>
              <Icon name="trash-2" size={18} color="#EF4444" />
            </View>
            <View style={styles.actionTextWrap}>
              <Text style={[styles.actionTitle, { color: '#EF4444' }]}>Clear Data on This Phone</Text>
              <Text style={[styles.actionSub, { color: colors.mutedForeground }]}>
                {isCloudAuth
                  ? 'Device only; cloud backup stays safe'
                  : 'Removes saved accounts, IPOs & bids'}
              </Text>
            </View>
            <PrimaryCTAButton
              variant="destructive"
              title="Clear"
              onPress={() => setShowClearDataModal(true)}
              disabled={busy}
              style={{ width: 88 }}
              contentStyle={{ minHeight: 34, height: 34, paddingHorizontal: 14, paddingVertical: 0 }}
              textStyle={styles.pillDangerText}
            />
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
          </View>

          <View style={styles.exportSheetList}>
            <TouchableOpacity
              style={styles.exportSheetRow}
              activeOpacity={0.7}
              onPress={handleExportSpreadsheet}
            >
              <View style={styles.rowIconSlot}>
                <Icon
                  name="file-text"
                  size={18}
                  color={colors.foreground}
                />
              </View>
              <View style={styles.exportSheetTextWrap}>
                <Text style={[styles.exportOptionTitle, { color: colors.foreground }]}>
                  Excel Workbook (.xlsx)
                </Text>
                <Text style={[styles.exportOptionSub, { color: colors.mutedForeground }]}>
                  Applications, accounts &amp; banks
                </Text>
              </View>
              <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
            </TouchableOpacity>

            <View style={[styles.exportSheetDivider, { backgroundColor: colors.border }]} />

            <TouchableOpacity
              style={styles.exportSheetRow}
              activeOpacity={0.7}
              onPress={handleExportBackupFile}
            >
              <View style={styles.rowIconSlot}>
                <Icon
                  name="hard-drive"
                  size={18}
                  color={colors.foreground}
                />
              </View>
              <View style={styles.exportSheetTextWrap}>
                <Text style={[styles.exportOptionTitle, { color: colors.foreground }]}>
                  App Backup (.json)
                </Text>
                <Text style={[styles.exportOptionSub, { color: colors.mutedForeground }]}>
                  Full snapshot to restore later
                </Text>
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
              <PrimaryCTAButton
                variant="destructive"
                title="Clear Device Data"
                loading={busy}
                loadingTitle="Clearing…"
                disabled={busy}
                onPress={handleConfirmClearData}
              />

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

  // ── Cloud Backup Card ──
  heroCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  heroHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowIconSlot: {
    width: 24,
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

  // ── Selective Sync Checklist ──
  selectiveSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
    gap: 6,
  },
  selectiveHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  selectiveHeading: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 0.7,
  },
  selectiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
  },
  selectiveTitle: {
    fontSize: 14.5,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  selectiveSub: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 1,
  },
  selectiveDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 36,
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
    fontSize: 12,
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
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
    minHeight: 52,
  },
  actionTextWrap: {
    flex: 1,
    gap: 2,
  },
  actionTitle: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_500Medium',
    letterSpacing: -0.1,
  },
  actionSub: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 16,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 52,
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
    paddingTop: 4,
    paddingBottom: 10,
  },
  exportSheetTitle: {
    fontSize: 18,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.3,
  },
  exportSheetList: {
    paddingHorizontal: 20,
  },
  exportSheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 15,
  },
  exportSheetTextWrap: {
    flex: 1,
    gap: 2,
  },
  exportSheetDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 36,
  },
  exportOptionTitle: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  exportOptionSub: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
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
