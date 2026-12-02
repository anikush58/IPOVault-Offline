import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  InteractionManager,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { Feather } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import * as DocumentPicker from 'expo-document-picker';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { safeAsyncStorage } from '@/utils/safeAsyncStorage';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { useDialog } from '@/context/DialogContext';
import { useDB } from '@/context/DBContext';
import { IOSToggle } from '@/components/ui/IOSToggle';
import { AnimatedEntrance } from '@/components/ui/AnimatedEntrance';
import { ScoopedBottomSheet } from '@/components/ui/ScoopedBottomSheet';
import { FeedbackModal } from '@/components/ui/FeedbackModal';
import { useAdContext } from '@/context/AdContext';
import { useAppExperience } from '@/context/AppExperienceContext';
import {
  userEntitlementService,
  UserEntitlementState,
} from '@/services/user/userEntitlementService';
import {
  getNotificationPreferences,
  setNotificationPreference,
} from '@/services/notifications/notificationEngine';
import {
  getCloudSyncPreferences,
  subscribeCloudSyncPreferences,
  type CloudSyncPreferences,
} from '@/services/cloud/cloudSyncPreferences';
import { isCustomAvatarUrl } from '@/utils/avatarUtils';

export interface SettingRowProps {
  icon: string;
  iconColor?: string;
  iconBg?: string;
  title: string;
  subtitle?: string;
  badge?: {
    text: string;
    color?: string;
    bg?: string;
    dotColor?: string;
  };
  rightElement?: React.ReactNode;
  onPress?: () => void;
  danger?: boolean;
  disabled?: boolean;
  isLast?: boolean;
}

export function SettingRow({
  icon,
  iconColor,
  iconBg,
  title,
  subtitle,
  badge,
  rightElement,
  onPress,
  danger = false,
  disabled = false,
  isLast = false,
}: SettingRowProps) {
  const colors = useColors();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';

  const defaultIconColor = isDark ? '#FFFFFF' : '#111827';
  const defaultIconBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)';
  const resolvedIconColor = iconColor || defaultIconColor;
  const resolvedIconBg = iconBg || defaultIconBg;

  return (
    <TouchableOpacity
      activeOpacity={0.72}
      disabled={disabled || !onPress}
      onPress={() => {
        if (onPress) {
          try {
            Haptics.selectionAsync();
          } catch {}
          onPress();
        }
      }}
      style={[
        styles.navItemRow,
        !isLast && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
      ]}
    >
      <View style={[styles.navItemIconWrap, { backgroundColor: resolvedIconBg }]}>
        <Icon name={icon as any} size={17} color={resolvedIconColor} strokeWidth={1.8} />
      </View>

      <View style={styles.navItemTextWrap}>
        <View style={styles.titleRow}>
          <Text
            style={[
              styles.navItemTitle,
              { color: danger ? '#EF4444' : colors.foreground },
            ]}
          >
            {title}
          </Text>
          {badge && (
            <View style={[styles.inlineBadge, { backgroundColor: badge.bg || (isDark ? 'rgba(255,255,255,0.08)' : '#F1F5F9') }]}>
              <Text style={[styles.badgeText, { color: badge.color || colors.primary }]}>{badge.text}</Text>
            </View>
          )}
        </View>
        {subtitle ? (
          <Text style={[styles.navItemSubtitle, { color: colors.mutedForeground }]}>{subtitle}</Text>
        ) : null}
      </View>

      {rightElement || (
        <View style={styles.chevronWrap}>
          <Icon name="chevron-right" size={17} color={colors.mutedForeground} strokeWidth={1.8} />
        </View>
      )}
    </TouchableOpacity>
  );
}

export default function SettingsScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { resolvedScheme, preference, setPreference } = useTheme();
  const isDark = resolvedScheme === 'dark';

  const settingIconColor = isDark ? '#FFFFFF' : '#111827';
  const settingIconBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)';

  const { user: authUser, signOut, resetPassword, updateProfile, deleteAccount } = useAuth();
  const { applications, users, bankAccounts, clearAllData, cloudSyncStatus } = useDB();
  const { showConfirm, showSuccess, showError } = useDialog();

  const [busy, setBusy] = useState(false);
  const [showEditProfileModal, setShowEditProfileModal] = useState(false);

  // Bottom Sheet States
  const [showNotificationsSheet, setShowNotificationsSheet] = useState(false);
  const [showPrivacySheet, setShowPrivacySheet] = useState(false);
  const [showTermsSheet, setShowTermsSheet] = useState(false);
  const [showLicensesSheet, setShowLicensesSheet] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);

  // App Experience & Entitlement
  const { isPro, isNonPro, isLaunchPromo, isLoading: isExperienceLoading } = useAppExperience();
  const { showPrivacyOptions } = useAdContext();
  const [userEntitlement, setUserEntitlement] = useState<UserEntitlementState>(
    userEntitlementService.getCurrentState()
  );

  const isUserPro = Boolean(userEntitlement.isPro || isPro);
  const isEntitlementLoading = Boolean(isExperienceLoading || userEntitlement.status === 'loading');
  const showProCard = Boolean(authUser);
  const proCardSubtitle = isUserPro
    ? (isLaunchPromo ? 'Limited-time launch access • Full Pro unlocked' : 'Your account has full access')
    : isEntitlementLoading
      ? 'Checking access...'
      : 'Unlock the full IPOVault experience';

  useEffect(() => {
    userEntitlementService.getEntitlementState().then(setUserEntitlement);
    const unsub = userEntitlementService.subscribe((state) => {
      setUserEntitlement(state);
    });
    return () => unsub();
  }, []);

  const [cloudSyncPrefs, setCloudSyncPrefs] = useState<CloudSyncPreferences | null>(null);
  useEffect(() => {
    let active = true;
    const uid = authUser?.uid;
    if (!uid) {
      setCloudSyncPrefs(null);
      return;
    }
    getCloudSyncPreferences(uid).then((prefs) => {
      if (active) setCloudSyncPrefs(prefs);
    });
    const unsub = subscribeCloudSyncPreferences(uid, (prefs) => {
      if (active) setCloudSyncPrefs(prefs);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [authUser?.uid]);

  const dataBackupBadge = (() => {
    if (!authUser?.uid) {
      return { text: 'Local Only', color: '#FFFFFF', bg: '#64748B' };
    }
    const anyCategoryOn = cloudSyncPrefs
      ? Object.values(cloudSyncPrefs.categories).some(Boolean)
      : true;
    if ((cloudSyncPrefs && !cloudSyncPrefs.cloudSyncEnabled) || !anyCategoryOn) {
      return { text: 'Sync Off', color: '#FFFFFF', bg: '#64748B' };
    }
    if (cloudSyncStatus === 'error') {
      return { text: 'Sync Error', color: '#FFFFFF', bg: '#EF4444' };
    }
    if (cloudSyncStatus === 'syncing' || cloudSyncStatus === 'restoring') {
      return { text: 'Syncing', color: '#FFFFFF', bg: '#3B82F6' };
    }
    return { text: 'Cloud Sync On', color: '#FFFFFF', bg: '#10B981' };
  })();

  // Notification Toggle States
  const [ipoUpdates, setIpoUpdates] = useState(true);
  const [allotmentResults, setAllotmentResults] = useState(true);
  const [priceAlerts, setPriceAlerts] = useState(true);
  const [appUpdates, setAppUpdates] = useState(true);
  const [notificationSound, setNotificationSound] = useState(true);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const defaultDisplayName =
    (authUser?.displayName && authUser.displayName.trim()) ||
    (authUser?.email && authUser.email.includes('@') ? authUser.email.split('@')[0].trim() : '') ||
    'IPOVault User';

  const [avatarUri, setAvatarUri] = useState<string | null>(authUser?.photoURL || null);
  const [usernameStr, setUsernameStr] = useState(defaultDisplayName);
  const [editNameInput, setEditNameInput] = useState(defaultDisplayName);

  const authUserRef = useRef(authUser);
  authUserRef.current = authUser;
  const defaultDisplayNameRef = useRef(defaultDisplayName);
  defaultDisplayNameRef.current = defaultDisplayName;
  const showEditProfileModalRef = useRef(showEditProfileModal);
  showEditProfileModalRef.current = showEditProfileModal;

  // Reactively synchronize local screen state whenever authUser profile updates (e.g. from cloud sync)
  useEffect(() => {
    if (authUser?.displayName && authUser.displayName.trim()) {
      const name = authUser.displayName.trim();
      setUsernameStr(name);
      if (!showEditProfileModal) {
        setEditNameInput(name);
      }
    }
    if (authUser?.photoURL && isCustomAvatarUrl(authUser.photoURL)) {
      setAvatarUri(authUser.photoURL.trim());
    } else {
      setAvatarUri(null);
    }
  }, [authUser?.displayName, authUser?.photoURL, showEditProfileModal]);

  useFocusEffect(
    useCallback(() => {
      let isMounted = true;
      const interactionTask = InteractionManager.runAfterInteractions(() => {
        if (!isMounted) return;
        safeAsyncStorage.getItem('@ipovault_username').then((stored) => {
          if (!isMounted) return;
          if (stored && stored.trim()) {
            const nextName = stored.trim();
            setUsernameStr((prev) => (prev === nextName ? prev : nextName));
            if (!showEditProfileModalRef.current) {
              setEditNameInput((prev) => (prev === nextName ? prev : nextName));
            }
          } else {
            const fallback =
              (authUserRef.current?.displayName && authUserRef.current.displayName.trim()) ||
              defaultDisplayNameRef.current;
            setUsernameStr((prev) => (prev === fallback ? prev : fallback));
            if (!showEditProfileModalRef.current) {
              setEditNameInput((prev) => (prev === fallback ? prev : fallback));
            }
          }
        });
        safeAsyncStorage.getItem('@ipovault_avatar_uri').then((stored) => {
          if (!isMounted) return;
          const nextAvatar =
            stored && isCustomAvatarUrl(stored)
              ? stored.trim()
              : authUserRef.current?.photoURL && isCustomAvatarUrl(authUserRef.current.photoURL)
              ? authUserRef.current.photoURL.trim()
              : null;
          setAvatarUri((prev) => (prev === nextAvatar ? prev : nextAvatar));
        });
        getNotificationPreferences().then((prefs) => {
          if (!isMounted) return;
          setIpoUpdates((prev) => (prev === prefs.ipoUpdates ? prev : prefs.ipoUpdates));
          setAllotmentResults((prev) => (prev === prefs.allotmentResults ? prev : prefs.allotmentResults));
          setPriceAlerts((prev) => (prev === prefs.priceAlerts ? prev : prefs.priceAlerts));
          setAppUpdates((prev) => (prev === prefs.appUpdates ? prev : prefs.appUpdates));
          setNotificationSound((prev) => (prev === prefs.sound ? prev : prefs.sound));
        });
      });
      return () => {
        isMounted = false;
        interactionTask?.cancel?.();
        setShowNotificationsSheet((prev) => (prev ? false : prev));
        setShowPrivacySheet((prev) => (prev ? false : prev));
        setShowTermsSheet((prev) => (prev ? false : prev));
        setShowLicensesSheet((prev) => (prev ? false : prev));
        setShowFeedbackModal(false);
        setShowEditProfileModal(false);
      };
    }, [])
  );

  const handlePickAvatar = async () => {
    try {
      Haptics.selectionAsync();
    } catch {}

    if (avatarUri) {
      showConfirm({
        title: 'Profile Photo',
        message: 'Choose an action for your profile photo.',
        confirmText: 'Change Photo',
        cancelText: 'Remove Photo',
        onConfirm: async () => {
          await pickImage();
        },
        onCancel: async () => {
          setAvatarUri(null);
          await updateProfile(usernameStr || defaultDisplayName, null);
          showSuccess('Photo Removed', 'Profile photo has been reset.');
        },
      });
    } else {
      await pickImage();
    }
  };

  const pickImage = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/*'],
        copyToCacheDirectory: true,
      });

      if (!result.canceled && result.assets?.[0]?.uri) {
        const uri = result.assets[0].uri;
        setAvatarUri(uri);
        const res = await updateProfile(usernameStr || defaultDisplayName, uri);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (res.error) {
          showSuccess('Photo Updated', 'Saved locally. Cloud sync will update once connected.');
        } else {
          showSuccess('Photo Updated', 'Your profile picture has been saved and synced to the cloud.');
        }
      }
    } catch (e: any) {
      showError('Error', e?.message || 'Could not select photo.');
    }
  };

  const handleSaveProfile = async () => {
    try {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {}
    const targetName = editNameInput.trim() || defaultDisplayName;
    setUsernameStr(targetName);
    const effectiveAvatar = avatarUri || authUser?.photoURL || undefined;
    const res = await updateProfile(targetName, effectiveAvatar);
    if (res.error) {
      showSuccess('Profile Saved', 'Saved locally. Cloud sync will update once connected.');
    } else {
      showSuccess('Profile Saved', 'Username and profile details saved and synced to the cloud.');
    }
    setShowEditProfileModal(false);
  };

  const emailStr = authUser?.email?.trim() || '';
  const initial = (usernameStr.replace(/[^a-zA-Z0-9]/g, '').charAt(0) || usernameStr.charAt(0) || 'U').toUpperCase();

  const navigateTo = (route: string) => {
    try {
      Haptics.selectionAsync();
    } catch {}
    router.push(route as any);
  };

  const handleResetPassword = () => {
    if (!authUser?.email) {
      showError('Error', 'No email address associated with this account.');
      return;
    }
    showConfirm({
      title: 'Reset Password',
      message: `Send a password reset email to\n${authUser.email}?`,
      confirmText: 'Send Email',
      cancelText: 'Cancel',
      onConfirm: async () => {
        setBusy(true);
        try {
          const res = await resetPassword(authUser.email!);
          if (res.error) {
            showError('Password Reset Failed', res.error);
          } else {
            showSuccess(
              'Reset Link Sent',
              `A password reset link has been sent to\n${authUser.email}\n\nPlease check your email inbox to update your password.`
            );
          }
        } catch (e: any) {
          showError('Error', e?.message || 'Failed to send reset email.');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleLogout = () => {
    showConfirm({
      title: 'Log Out',
      message: 'Are you sure you want to sign out?\n\nYour cloud backup is safe. Local session data will be cleared on this device.',
      confirmText: 'Log Out',
      cancelText: 'Cancel',
      isDanger: true,
      onConfirm: async () => {
        setBusy(true);
        try {
          await clearAllData(undefined, { skipRefresh: true });
          await signOut();
          router.replace('/auth');
        } catch (e: any) {
          showError('Sign Out Error', e?.message || 'Failed to sign out. Please try again.');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleDeleteAccount = () => {
    if (!authUser) {
      showError('Authentication Required', 'You must be signed in to delete an account.');
      return;
    }
    showConfirm({
      title: 'Delete Account',
      message:
        'Are you sure you want to permanently delete your IPOVault account?\n\nThis will permanently delete your authentication credentials, cloud sync profile, and all locally stored Demat, PAN, and IPO application records. This action is irreversible.',
      confirmText: 'Delete Account',
      cancelText: 'Cancel',
      isDanger: true,
      onConfirm: async () => {
        setBusy(true);
        const targetUid = authUser?.uid || null;
        try {
          const res = await deleteAccount();
          if (!res.success) {
            showError('Account Deletion Failed', res.error || 'Failed to delete account. Please try again.');
          } else {
            await clearAllData(targetUid || undefined, { skipCloudFlush: true });
            setShowEditProfileModal(false);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            showSuccess(
              'Account Deleted',
              'Your account and associated cloud data have been permanently deleted.'
            );
            router.replace('/auth');
          }
        } catch (e: any) {
          showError('Error', e?.message || 'Failed to delete account.');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const scrollY = useRef(new Animated.Value(0)).current;
  const headerBlurOpacity = scrollY.interpolate({
    inputRange: [0, 24],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Floating Blurred Header Bar */}
      <View
        style={[
          styles.floatingHeaderContainer,
          { paddingTop: topPad },
        ]}
        pointerEvents="box-none"
      >
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: headerBlurOpacity }]}>
          <BlurView
            intensity={Platform.OS === 'ios' ? 90 : 75}
            tint={isDark ? 'dark' : 'light'}
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            colors={
              isDark
                ? ['rgba(9, 10, 15, 0.96)', 'rgba(9, 10, 15, 0.88)', 'rgba(9, 10, 15, 0.35)']
                : ['rgba(248, 249, 250, 0.96)', 'rgba(248, 249, 250, 0.88)', 'rgba(248, 249, 250, 0.35)']
            }
            locations={[0, 0.75, 1]}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        <View style={styles.header}>
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <Text style={[styles.headerTitle, { color: colors.foreground }]}>Settings</Text>
          </View>
        </View>
      </View>

      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true }
        )}
        scrollEventThrottle={16}
        contentContainerStyle={{
          paddingTop: topPad + 68,
          paddingBottom: insets.bottom + 100,
          paddingHorizontal: 16,
        }}
      >
        {/* ── HERO PROFILE CARD ── */}
        <AnimatedEntrance delay={0} distance={14}>
          <View
            style={[
              styles.heroProfileCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={[styles.heroProfileTopRow, { marginBottom: 0 }]}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setShowEditProfileModal(true)}
                style={styles.heroAvatarContainer}
              >
                <View
                  style={[
                    styles.heroAvatarCircle,
                    {
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.04)',
                      borderColor: colors.border,
                    },
                  ]}
                >
                  {avatarUri && isCustomAvatarUrl(avatarUri) ? (
                    <Image source={{ uri: avatarUri }} style={styles.heroAvatarImage} resizeMode="cover" />
                  ) : (
                    <Text style={[styles.heroAvatarText, { color: colors.foreground }]}>{initial}</Text>
                  )}
                </View>
              </TouchableOpacity>

              <View style={styles.heroProfileInfo}>
                <Text style={[styles.heroName, { color: colors.foreground }]} numberOfLines={1} ellipsizeMode="tail">
                  {usernameStr}
                </Text>
                {!!emailStr && (
                  <Text style={[styles.heroEmail, { color: colors.mutedForeground }]} numberOfLines={1} ellipsizeMode="tail">
                    {emailStr}
                  </Text>
                )}
                <View
                  style={[
                    styles.statusBadge,
                    {
                      alignSelf: 'flex-start',
                      marginTop: 3.5,
                      backgroundColor: isUserPro
                        ? '#10B981'
                        : (isDark ? '#475569' : '#64748B'),
                    },
                  ]}
                >
                  {isUserPro && (
                    <Icon name="diamond" size={9} color="#FFFFFF" strokeWidth={2} fill="#FFFFFF" />
                  )}
                  <Text
                    style={[
                      styles.statusBadgeText,
                      {
                        color: '#FFFFFF',
                      },
                    ]}
                  >
                    {isUserPro ? (isLaunchPromo ? 'EARLY ACCESS' : 'PRO TIER') : 'NON-PRO'}
                  </Text>
                </View>
              </View>

              {/* Right Side Action: Edit Profile */}
              <View style={styles.topCardActions}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    setEditNameInput(usernameStr);
                    setShowEditProfileModal(true);
                  }}
                  style={[
                    styles.topEditProfileBtn,
                    {
                      backgroundColor: isDark ? '#FFFFFF' : '#000000',
                      borderColor: isDark ? '#FFFFFF' : '#000000',
                      borderWidth: 1,
                    },
                  ]}
                  accessibilityLabel="Edit Profile"
                >
                  <Icon name="edit-2" size={11} color={isDark ? '#000000' : '#FFFFFF'} strokeWidth={2} />
                  <Text style={[styles.topEditProfileText, { color: isDark ? '#000000' : '#FFFFFF' }]}>Edit</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Membership Row inside Profile Card */}
            {showProCard && (
              <View
                style={{
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: colors.border,
                  marginTop: 14,
                  marginHorizontal: -16,
                  marginBottom: -16,
                }}
              >
                <SettingRow
                  icon="award"
                  iconColor={settingIconColor}
                  iconBg={settingIconBg}
                  title="IPOVault Pro"
                  subtitle={proCardSubtitle}
                  isLast
                  onPress={() => navigateTo('/pro-details')}
                />
              </View>
            )}
          </View>
        </AnimatedEntrance>

        {/* ── PREFERENCES ── */}
        <AnimatedEntrance delay={110} distance={12}>
          <View style={styles.sectionWrap}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionHeading, { color: colors.mutedForeground }]}>PREFERENCES</Text>
            </View>
            <View style={[styles.cardGroup, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {/* Notifications & Alerts */}
              <SettingRow
                icon="bell"
                iconColor={settingIconColor}
                iconBg={settingIconBg}
                title="Notifications & Alerts"
                subtitle="IPO updates, allotments & sound"
                isLast
                onPress={() => setShowNotificationsSheet(true)}
              />
            </View>
          </View>
        </AnimatedEntrance>

        {/* ── DATA & STORAGE ── */}
        <AnimatedEntrance delay={160} distance={12}>
          <View style={styles.sectionWrap}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionHeading, { color: colors.mutedForeground }]}>DATA & STORAGE</Text>
            </View>
            <View style={[styles.cardGroup, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <SettingRow
                icon="cloud"
                iconColor={settingIconColor}
                iconBg={settingIconBg}
                title="Data & Backup"
                subtitle="Cloud sync, Excel & JSON backups"
                badge={dataBackupBadge}
                isLast
                onPress={() => navigateTo('/settings-data-backup')}
              />
            </View>
          </View>
        </AnimatedEntrance>

        {/* ── HELP & COMMUNITY ── */}
        <AnimatedEntrance delay={210} distance={12}>
          <View style={styles.sectionWrap}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionHeading, { color: colors.mutedForeground }]}>HELP & COMMUNITY</Text>
            </View>
            <View style={[styles.cardGroup, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <SettingRow
                icon="compass"
                iconColor={settingIconColor}
                iconBg={settingIconBg}
                title="Help Center"
                subtitle="Frequently asked questions & guides"
                onPress={() => navigateTo('/help-center')}
              />
              <SettingRow
                icon="message-square"
                iconColor={settingIconColor}
                iconBg={settingIconBg}
                title="Send Feedback"
                subtitle="Share ideas, bugs, or feature requests"
                onPress={() => setShowFeedbackModal(true)}
              />
              <SettingRow
                icon="message-circle"
                iconColor={settingIconColor}
                iconBg={settingIconBg}
                title="Contact Support"
                subtitle="Get direct assistance from our team"
                isLast
                onPress={() => navigateTo('/settings-contact-support')}
              />
            </View>
          </View>
        </AnimatedEntrance>

        {/* ── LEGAL & ABOUT ── */}
        <AnimatedEntrance delay={260} distance={12}>
          <View style={styles.sectionWrap}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionHeading, { color: colors.mutedForeground }]}>LEGAL & ABOUT</Text>
            </View>
            <View style={[styles.cardGroup, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <SettingRow
                icon="shield"
                iconColor={settingIconColor}
                iconBg={settingIconBg}
                title="Privacy Policy"
                subtitle="How we protect your financial data"
                onPress={() => setShowPrivacySheet(true)}
              />
              <SettingRow
                icon="file-text"
                iconColor={settingIconColor}
                iconBg={settingIconBg}
                title="Terms of Service"
                subtitle="App usage rules & financial disclaimer"
                onPress={() => setShowTermsSheet(true)}
              />
              <SettingRow
                icon="shield"
                iconColor={settingIconColor}
                iconBg={settingIconBg}
                title="Ad Privacy & Consent"
                subtitle={
                  isUserPro
                    ? isLaunchPromo
                      ? 'Ad-free in Early Access • Zero ad tracking'
                      : 'Ad-free on Pro • Zero ad tracking'
                    : 'Manage ad consent & privacy choices'
                }
                isLast
                onPress={async () => {
                  if (isUserPro) {
                    showSuccess(
                      'Ad Privacy & Consent',
                      isLaunchPromo
                        ? 'Ads are completely turned off during Early Access. No personalized ad tracking is active.'
                        : 'Ads are disabled on your Pro plan. No personalized ad tracking is active.'
                    );
                    return;
                  }
                  const opened = await showPrivacyOptions();
                  if (!opened) {
                    showSuccess(
                      'Ad Privacy & Consent',
                      'Consent is managed under Google AdMob privacy standards and no regional consent update is required for your location. Your PANs, bank details, and IPO records are never shared with ad networks.'
                    );
                  }
                }}
              />
            </View>
          </View>
        </AnimatedEntrance>

        {/* ── BOTTOM ACTIONS ── */}
        <AnimatedEntrance delay={290} distance={12}>
          <View style={styles.logoutSectionWrap}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={handleLogout}
              disabled={busy}
              style={[styles.bottomLogoutBtn, busy && { opacity: 0.75 }]}
            >
              {busy ? (
                <>
                  <ActivityIndicator size="small" color="#FFFFFF" />
                  <Text style={styles.bottomLogoutText}>Logging Out…</Text>
                </>
              ) : (
                <>
                  <Icon name="log-out" size={16} color="#FFFFFF" strokeWidth={2} />
                  <Text style={styles.bottomLogoutText}>Log Out</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </AnimatedEntrance>
      </Animated.ScrollView>

      {/* ── EDIT PROFILE BOTTOM SHEET ── */}
      <ScoopedBottomSheet
        visible={showEditProfileModal}
        onClose={() => setShowEditProfileModal(false)}
        maxHeight="86%"
      >
        <View style={styles.editSheetHeader}>
          <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Edit Profile</Text>
        </View>

        <ScrollView
          style={{ flexShrink: 1, flexGrow: 0 }}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.editProfileSheetContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Avatar + Quick Photo Actions */}
          <View style={styles.editHeroAvatarSection}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={handlePickAvatar}
              style={styles.editAvatarTouchable}
              accessibilityLabel="Change Profile Photo"
            >
              <View
                style={[
                  styles.editAvatarMainCircle,
                  {
                    backgroundColor: settingIconBg,
                    borderColor: colors.border,
                  },
                ]}
              >
                {avatarUri && isCustomAvatarUrl(avatarUri) ? (
                  <Image source={{ uri: avatarUri }} style={styles.editAvatarLargeImage} resizeMode="cover" />
                ) : (
                  <Text style={[styles.editAvatarLargeInitial, { color: colors.foreground }]}>{initial}</Text>
                )}
              </View>
              <View
                style={[
                  styles.editAvatarCameraPill,
                  {
                    backgroundColor: colors.foreground,
                    borderColor: colors.background,
                  },
                ]}
              >
                <Icon name="camera" size={12} color={colors.background} strokeWidth={2} />
              </View>
            </TouchableOpacity>

            <View style={styles.editAvatarLinkRow}>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={pickImage}
                hitSlop={6}
              >
                <Text style={[styles.editPhotoLinkText, { color: colors.primary }]}>
                  {avatarUri && isCustomAvatarUrl(avatarUri) ? 'Change Photo' : 'Add Photo'}
                </Text>
              </TouchableOpacity>

              {avatarUri && isCustomAvatarUrl(avatarUri) ? (
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={async () => {
                    setAvatarUri(null);
                    await updateProfile(usernameStr || defaultDisplayName, null);
                    showSuccess('Photo Removed', 'Profile photo has been reset.');
                  }}
                  hitSlop={6}
                >
                  <Text style={[styles.editPhotoLinkText, { color: '#EF4444' }]}>Remove</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>

          {/* Profile Fields Group */}
          <View
            style={[
              styles.editGroupedCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.editFieldRow}>
              <Text style={[styles.editFieldLabel, { color: colors.mutedForeground }]}>Display Name</Text>
              <View style={styles.editFieldInputRow}>
                <TextInput
                  style={[styles.editTextInput, { color: colors.foreground }]}
                  value={editNameInput}
                  onChangeText={setEditNameInput}
                  placeholder="Enter your name"
                  placeholderTextColor={colors.mutedForeground}
                  autoCapitalize="words"
                  returnKeyType="done"
                  onSubmitEditing={handleSaveProfile}
                />
                {editNameInput.length > 0 ? (
                  <TouchableOpacity
                    onPress={() => setEditNameInput('')}
                    hitSlop={8}
                    style={{ padding: 2 }}
                  >
                    <Icon name="x-circle" size={16} color={colors.mutedForeground} strokeWidth={1.8} />
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>

            {!!emailStr && (
              <View style={[styles.editFieldRow, styles.editFieldDivider, { borderTopColor: colors.border }]}>
                <Text style={[styles.editFieldLabel, { color: colors.mutedForeground }]}>Email</Text>
                <Text style={[styles.editReadOnlyValue, { color: colors.mutedForeground }]} numberOfLines={1}>
                  {emailStr}
                </Text>
              </View>
            )}
          </View>

          {/* Account Actions Group */}
          <View
            style={[
              styles.editGroupedCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => {
                setShowEditProfileModal(false);
                handleResetPassword();
              }}
              style={styles.editActionRow}
            >
              <View style={[styles.sheetRowIcon, { backgroundColor: settingIconBg }]}>
                <Icon name="lock" size={16} color={settingIconColor} strokeWidth={1.8} />
              </View>
              <View style={styles.sheetRowText}>
                <Text style={[styles.sheetRowTitle, { color: colors.foreground }]}>Change Password</Text>
                <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]} numberOfLines={1}>
                  Send a reset link to your email
                </Text>
              </View>
              <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
            </TouchableOpacity>

            {!!authUser && (
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={handleDeleteAccount}
                disabled={busy}
                style={[styles.editActionRow, styles.editFieldDivider, { borderTopColor: colors.border }]}
                accessibilityLabel="Delete Account"
              >
                <View
                  style={[
                    styles.sheetRowIcon,
                    { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2' },
                  ]}
                >
                  <Icon name="trash-2" size={16} color="#EF4444" strokeWidth={1.8} />
                </View>
                <View style={styles.sheetRowText}>
                  <Text style={[styles.sheetRowTitle, { color: '#EF4444' }]}>Delete Account</Text>
                  <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]} numberOfLines={1}>
                    Permanently remove account and cloud data
                  </Text>
                </View>
                <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>

        {/* Footer CTA */}
        <View style={[styles.sheetFooter, { borderTopColor: colors.border }]}>
          <TouchableOpacity
            style={[styles.solidCTA, { backgroundColor: colors.primary }]}
            activeOpacity={0.85}
            onPress={handleSaveProfile}
          >
            <Text style={[styles.solidCTAText, { color: colors.primaryForeground }]}>Save Changes</Text>
          </TouchableOpacity>
        </View>
      </ScoopedBottomSheet>
      <ScoopedBottomSheet
        visible={showNotificationsSheet}
        onClose={() => setShowNotificationsSheet(false)}
        maxHeight="86%"
      >
        <View style={styles.editSheetHeader}>
          <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Notification Preferences</Text>
        </View>

        <ScrollView
          style={styles.sheetScroll}
          contentContainerStyle={{ paddingBottom: 12 }}
          showsVerticalScrollIndicator={false}
        >
          <View style={[styles.sheetCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            {/* IPO Updates */}
            <View style={[styles.sheetRow, { borderBottomColor: colors.border }]}>
              <View style={[styles.sheetRowIcon, { backgroundColor: settingIconBg }]}>
                <Icon name="bar-chart-2" size={16} color={settingIconColor} strokeWidth={1.8} />
              </View>
              <View style={styles.sheetRowText}>
                <Text style={[styles.sheetRowTitle, { color: colors.foreground }]}>IPO Updates</Text>
                <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]}>Opening and closing dates</Text>
              </View>
              <IOSToggle
                value={ipoUpdates}
                onValueChange={(val) => {
                  setIpoUpdates(val);
                  setNotificationPreference('IPO_UPDATES', val);
                }}
              />
            </View>

            {/* Allotment Results */}
            <View style={[styles.sheetRow, { borderBottomColor: colors.border }]}>
              <View style={[styles.sheetRowIcon, { backgroundColor: settingIconBg }]}>
                <Icon name="award" size={16} color={settingIconColor} strokeWidth={1.8} />
              </View>
              <View style={styles.sheetRowText}>
                <Text style={[styles.sheetRowTitle, { color: colors.foreground }]}>Allotment Results</Text>
                <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]}>Status changes & allocations</Text>
              </View>
              <IOSToggle
                value={allotmentResults}
                onValueChange={(val) => {
                  setAllotmentResults(val);
                  setNotificationPreference('ALLOTMENT_RESULTS', val);
                }}
              />
            </View>

            {/* Price Alerts */}
            <View style={[styles.sheetRow, { borderBottomColor: colors.border }]}>
              <View style={[styles.sheetRowIcon, { backgroundColor: settingIconBg }]}>
                <Icon name="trending-up" size={16} color={settingIconColor} strokeWidth={1.8} />
              </View>
              <View style={styles.sheetRowText}>
                <Text style={[styles.sheetRowTitle, { color: colors.foreground }]}>Price Alerts</Text>
                <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]}>Significant GMP & market moves</Text>
              </View>
              <IOSToggle
                value={priceAlerts}
                onValueChange={(val) => {
                  setPriceAlerts(val);
                  setNotificationPreference('PRICE_ALERTS', val);
                }}
              />
            </View>

            {/* App Updates */}
            <View style={[styles.sheetRow, { borderBottomColor: colors.border }]}>
              <View style={[styles.sheetRowIcon, { backgroundColor: settingIconBg }]}>
                <Icon name="bell" size={16} color={settingIconColor} strokeWidth={1.8} />
              </View>
              <View style={styles.sheetRowText}>
                <Text style={[styles.sheetRowTitle, { color: colors.foreground }]}>App Updates</Text>
                <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]}>New features & improvements</Text>
              </View>
              <IOSToggle
                value={appUpdates}
                onValueChange={(val) => {
                  setAppUpdates(val);
                  setNotificationPreference('APP_UPDATES', val);
                }}
              />
            </View>

            {/* Notification Sound */}
            <View style={[styles.sheetRow, { borderBottomWidth: 0 }]}>
              <View style={[styles.sheetRowIcon, { backgroundColor: settingIconBg }]}>
                <Icon name="volume-2" size={16} color={settingIconColor} strokeWidth={1.8} />
              </View>
              <View style={styles.sheetRowText}>
                <Text style={[styles.sheetRowTitle, { color: colors.foreground }]}>Notification Sound</Text>
                <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]}>Play tone on important alerts</Text>
              </View>
              <IOSToggle
                value={notificationSound}
                onValueChange={(val) => {
                  setNotificationSound(val);
                  setNotificationPreference('SOUND', val);
                }}
              />
            </View>
          </View>
        </ScrollView>
      </ScoopedBottomSheet>

      {/* ── PRIVACY POLICY BOTTOM SHEET ── */}
      <ScoopedBottomSheet
        visible={showPrivacySheet}
        onClose={() => setShowPrivacySheet(false)}
        maxHeight="86%"
      >
        <View style={styles.editSheetHeader}>
          <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Privacy Policy</Text>
        </View>

        <ScrollView
          style={styles.sheetScroll}
          contentContainerStyle={{ paddingBottom: 16 }}
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.legalSection}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>1. Local Storage & Automatic Cloud Sync</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground }]}>
              Your profiles, Demat details, bank balances, and IPO applications are stored locally on your device in SQLite for fast offline access. When you sign in with Email or Google, your portfolio automatically backs up over encrypted TLS to Firebase Cloud Firestore under your user ID so you can restore seamlessly across devices.
            </Text>
          </View>

          <View style={[styles.legalSection, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>2. Allotment Checks & Registrars</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground }]}>
              When checking IPO allotment, your selected PAN or application number is transmitted over HTTPS directly to fetch official status from SEBI-registered registrars (such as MUFG Intime, KFintech, Bigshare, Skyline, or Purva). IPOVault does not sell, rent, or monetize your personal or financial data.
            </Text>
          </View>

          <View style={[styles.legalSection, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>3. Advertising & Notifications</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground }]}>
              If free-tier ads are active via Google AdMob, consent is handled under Google UMP standards — and PANs, bank details, Demat IDs, or bid amounts are never shared with ad networks. Push notification tokens (when enabled) are used solely for IPO & allotment alerts.
            </Text>
          </View>

          <View style={[styles.legalSection, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>4. Export & Permanent Deletion</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground }]}>
              You can export your portfolio anytime from Data & Backup, or permanently delete your account and all cloud & local records from Account Settings. Contact privacy@ipovault.app for privacy questions.
            </Text>
          </View>

          <TouchableOpacity
            style={[
              styles.legalFullLinkRow,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
            activeOpacity={0.75}
            onPress={() => {
              setShowPrivacySheet(false);
              navigateTo('/privacy-policy');
            }}
          >
            <Text style={[styles.legalCardTitle, { color: colors.primary }]}>
              Read Full Privacy Policy
            </Text>
            <Icon name="chevron-right" size={16} color={colors.primary} />
          </TouchableOpacity>
        </ScrollView>
      </ScoopedBottomSheet>

      {/* ── TERMS OF SERVICE BOTTOM SHEET ── */}
      <ScoopedBottomSheet
        visible={showTermsSheet}
        onClose={() => setShowTermsSheet(false)}
        maxHeight="86%"
      >
        <View style={styles.editSheetHeader}>
          <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Terms of Service</Text>
        </View>

        <ScrollView
          style={styles.sheetScroll}
          contentContainerStyle={{ paddingBottom: 16 }}
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.legalSection}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>1. Personal IPO Tracking Utility</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground }]}>
              IPOVault is a personal portfolio & application tracking utility. IPOVault is not a SEBI-registered investment advisor, broker, or registrar, and is not affiliated with SEBI, BSE, NSE, NPCI, or any IPO registrar.
            </Text>
          </View>

          <View style={[styles.legalSection, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>2. Market Data & Financial Disclaimer</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground }]}>
              IPO schedules, GMP estimates, subscription metrics, and listing prices are aggregated for informational tracking only and may experience delays or inaccuracies. Nothing in the app constitutes financial advice. Always verify prospectus details, ASBA/UPI mandates, and official allotment statuses directly with your bank, broker, or registrar.
            </Text>
          </View>

          <View style={[styles.legalSection, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>3. Early Access, Plans & Acceptable Use</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground }]}>
              Early Access benefits and feature limits may evolve as paid or ad-supported plans roll out in future releases; your saved portfolio records remain yours without lock-in. Automated scraping, abuse of registrar endpoints, or unauthorized reverse engineering is prohibited.
            </Text>
          </View>

          <View style={[styles.legalSection, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>4. Account Responsibility & Deletion</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground }]}>
              You are responsible for keeping your account credentials secure and verifying critical records. You may delete your account anytime in Account Settings or request support at support@ipovault.app.
            </Text>
          </View>
        </ScrollView>
      </ScoopedBottomSheet>

      {/* ── OPEN SOURCE LICENSES BOTTOM SHEET ── */}
      <ScoopedBottomSheet
        visible={showLicensesSheet}
        onClose={() => setShowLicensesSheet(false)}
        maxHeight="86%"
      >
        <View style={styles.editSheetHeader}>
          <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Open Source Software</Text>
        </View>

        <ScrollView
          style={styles.sheetScroll}
          contentContainerStyle={{ paddingBottom: 16 }}
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.legalSection}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>Core Runtime & Navigation (MIT)</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground, lineHeight: 20 }]}>
              React (19.1), React Native (0.81), Expo SDK (~54.0), Expo Router, React Navigation, and React Native Screens.
            </Text>
          </View>

          <View style={[styles.legalSection, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>UI, Typography & Animation (MIT / OFL)</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground, lineHeight: 20 }]}>
              React Native Reanimated, React Native Gesture Handler, React Native SVG, Expo Blur, Expo Linear Gradient, Feather / Expo Vector Icons, and Google Sans Flex / Space Grotesk fonts.
            </Text>
          </View>

          <View style={[styles.legalSection, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>Storage, Auth & Cloud (MIT / Apache 2.0)</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground, lineHeight: 20 }]}>
              Expo SQLite, AsyncStorage, TanStack React Query, NetInfo, Firebase JS SDK (Apache 2.0), and React Native Google Sign-In.
            </Text>
          </View>

          <View style={[styles.legalSection, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <Text style={[styles.legalCardTitle, { color: colors.foreground }]}>Notifications & Ad Compliance (MIT / Apache 2.0)</Text>
            <Text style={[styles.legalCardText, { color: colors.mutedForeground, lineHeight: 20 }]}>
              Expo Notifications, Expo File System, Expo Sharing, Expo Document Picker, and React Native Google Mobile Ads (Apache 2.0).{'\n\n'}
              All open-source software is used in full compliance with its respective MIT, OFL-1.1, and Apache 2.0 license terms.
            </Text>
          </View>
        </ScrollView>
      </ScoopedBottomSheet>

      <FeedbackModal
        visible={showFeedbackModal}
        onClose={() => setShowFeedbackModal(false)}
        title="Send Feedback"
        subtitle="Share ideas, bugs, or feature requests:"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  floatingHeaderContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
    overflow: 'hidden',
  },
  header: {
    paddingHorizontal: 16,
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerEyebrow: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  headerTitle: {
    fontSize: 30,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.8,
    lineHeight: 34,
  },

  // ── Hero Profile Card (Matches App Card Architecture) ──
  heroProfileCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 20,
    overflow: 'hidden',
  },
  heroProfileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 6,
  },
  heroAvatarContainer: {
    position: 'relative',
  },
  heroAvatarCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  heroAvatarImage: {
    width: '100%',
    height: '100%',
  },
  heroAvatarText: {
    fontSize: 21,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  avatarCameraBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 19,
    height: 19,
    borderRadius: 9.5,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
  },
  heroProfileInfo: {
    flex: 1,
    minWidth: 0,
    gap: 1.5,
  },
  heroNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroName: {
    fontSize: 16.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.2,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  statusDotGreen: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#10B981',
  },
  statusBadgeText: {
    fontSize: 9.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    color: '#10B981',
    letterSpacing: 0.5,
  },
  heroEmail: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
  },

  topCardActions: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingLeft: 4,
  },
  topEditProfileBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 28,
    paddingHorizontal: 13,
    borderRadius: 9999,
  },
  topEditProfileText: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.1,
  },

  // ── Bottom Log Out Button ──
  logoutSectionWrap: {
    marginTop: 10,
    marginBottom: 8,
  },
  bottomLogoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 48,
    borderRadius: 9999,
    gap: 8,
    backgroundColor: '#EF4444',
  },
  bottomLogoutText: {
    fontSize: 14.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    color: '#FFFFFF',
    letterSpacing: -0.1,
  },

  // ── Edit Profile Sheet Styles ──
  editSheetHeader: {
    paddingHorizontal: 20,
    paddingTop: 2,
    paddingBottom: 10,
  },
  editProfileSheetContent: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 20,
    gap: 16,
  },
  editHeroAvatarSection: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  editAvatarTouchable: {
    position: 'relative',
  },
  editAvatarMainCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  editAvatarLargeImage: {
    width: '100%',
    height: '100%',
  },
  editAvatarLargeInitial: {
    fontSize: 30,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  editAvatarCameraPill: {
    position: 'absolute',
    bottom: -1,
    right: -1,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editAvatarLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginTop: 10,
  },
  editPhotoLinkText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  editGroupedCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  editFieldRow: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 4,
  },
  editFieldDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  editFieldLabel: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  editFieldInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 28,
  },
  editTextInput: {
    flex: 1,
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    paddingVertical: 2,
    paddingHorizontal: 0,
  },
  editReadOnlyValue: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_400Regular',
    paddingVertical: 2,
  },
  editActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 12,
  },

  // ── Sections & Clean Grouped Cards ──
  sectionWrap: {
    marginBottom: 20,
  },
  sectionHeaderRow: {
    marginBottom: 8,
    paddingLeft: 4,
  },
  sectionHeading: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  cardGroup: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },

  // ── Setting Row ──
  navItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 16,
    gap: 13,
  },
  navItemIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navItemTextWrap: {
    flex: 1,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  navItemTitle: {
    fontSize: 14.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.1,
  },
  navItemSubtitle: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 15,
  },
  inlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  badgeDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  badgeText: {
    fontSize: 9.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.3,
  },
  chevronWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  appearanceContainer: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 12,
  },
  appearanceHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  segmentedControl: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  segmentButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8.5,
    borderRadius: 9,
  },
  segmentButtonActive: {},
  segmentButtonText: {
    fontSize: 13,
    letterSpacing: -0.1,
  },

  // ── Sheet Components ──
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  sheetHeaderTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  sheetIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetTitle: {
    fontSize: 17,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.3,
  },
  sheetSubtitle: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 2,
    lineHeight: 16,
  },
  sheetScroll: {
    flexShrink: 1,
    flexGrow: 0,
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  sheetCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 4,
    marginBottom: 16,
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    borderBottomWidth: 1,
    gap: 12,
  },
  sheetRowIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetRowText: {
    flex: 1,
    gap: 1.5,
  },
  sheetRowTitle: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.1,
  },
  sheetRowDesc: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
  },
  sheetFooter: {
    borderTopWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: Platform.OS === 'ios' ? 24 : 16,
  },
  solidCTA: {
    height: 48,
    borderRadius: 9999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  solidCTAText: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.1,
  },

  // ── Legal Sheets ──
  legalSection: {
    paddingVertical: 14,
    gap: 6,
  },
  legalFullLinkRow: {
    marginTop: 4,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  legalCardTitle: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  legalCardText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 18,
  },


});
