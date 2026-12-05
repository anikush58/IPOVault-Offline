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
import { useResponsiveDimensions } from '@/hooks/useResponsiveDimensions';
import { useAuth } from '@/context/AuthContext';
import { useDialog } from '@/context/DialogContext';
import { useDB } from '@/context/DBContext';
import { IOSToggle } from '@/components/ui/IOSToggle';
import { AnimatedEntrance } from '@/components/ui/AnimatedEntrance';
import { ScoopedBottomSheet } from '@/components/ui/ScoopedBottomSheet';
import { FeedbackModal } from '@/components/ui/FeedbackModal';
import { PrimaryCTAButton } from '@/components/ui/PrimaryCTAButton';
import { TierBadge } from '@/components/ui/TierBadge';
import { useAdContext } from '@/context/AdContext';
import { useAppExperience } from '@/context/AppExperienceContext';
import {
  userEntitlementService,
  UserEntitlementState,
} from '@/services/user/userEntitlementService';
import {
  getNotificationPreferences,
  setNotificationPreference,
  syncNotificationPreferencesFromBackend,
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
      <View style={styles.navItemIconWrap}>
        <Icon name={icon as any} size={18} color={danger ? '#EF4444' : resolvedIconColor} strokeWidth={1.75} />
      </View>

      <View style={styles.navItemTextWrap}>
        <Text
          style={[
            styles.navItemTitle,
            { color: danger ? '#EF4444' : colors.foreground },
          ]}
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.navItemSubtitle, { color: colors.mutedForeground }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>

      {badge && (
        <View style={[styles.inlineBadge, { backgroundColor: badge.bg || (isDark ? 'rgba(255,255,255,0.08)' : '#F1F5F9') }]}>
          {badge.dotColor ? <View style={[styles.badgeDot, { backgroundColor: badge.dotColor }]} /> : null}
          <Text style={[styles.badgeText, { color: badge.color || colors.foreground }]}>{badge.text}</Text>
        </View>
      )}

      {rightElement || (
        <View style={styles.chevronWrap}>
          <Icon name="chevron-right" size={16} color={colors.mutedForeground} strokeWidth={1.75} />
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
  const responsive = useResponsiveDimensions();
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);

  const settingIconColor = isDark ? '#FFFFFF' : '#111827';
  const settingIconBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)';

  const {
    user: authUser,
    signOut,
    requestPasswordResetOtp,
    updateProfile,
    deleteAccount,
  } = useAuth();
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
      return {
        text: 'Local Only',
        color: colors.mutedForeground,
        bg: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
        dotColor: '#64748B',
      };
    }
    const anyCategoryOn = cloudSyncPrefs
      ? Object.values(cloudSyncPrefs.categories).some(Boolean)
      : true;
    if ((cloudSyncPrefs && !cloudSyncPrefs.cloudSyncEnabled) || !anyCategoryOn) {
      return {
        text: 'Sync Off',
        color: colors.mutedForeground,
        bg: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
        dotColor: '#64748B',
      };
    }
    if (cloudSyncStatus === 'error') {
      return {
        text: 'Sync Error',
        color: isDark ? '#FCA5A5' : '#DC2626',
        bg: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2',
        dotColor: '#EF4444',
      };
    }
    if (cloudSyncStatus === 'syncing' || cloudSyncStatus === 'restoring') {
      return {
        text: 'Syncing',
        color: isDark ? '#93C5FD' : '#2563EB',
        bg: isDark ? 'rgba(59, 130, 246, 0.14)' : '#EFF6FF',
        dotColor: '#3B82F6',
      };
    }
    return {
      text: 'Synced',
      color: isDark ? '#34D399' : '#059669',
      bg: isDark ? 'rgba(16, 185, 129, 0.14)' : '#ECFDF5',
      dotColor: '#10B981',
    };
  })();

  // Notification Toggle States
  const [ipoUpdates, setIpoUpdates] = useState(true);
  const [allotmentResults, setAllotmentResults] = useState(true);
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
        const applyPrefs = (prefs: Awaited<ReturnType<typeof getNotificationPreferences>>) => {
          if (!isMounted) return;
          setIpoUpdates((prev) => (prev === prefs.ipoUpdates ? prev : prefs.ipoUpdates));
          setAllotmentResults((prev) => (prev === prefs.allotmentResults ? prev : prefs.allotmentResults));
          setAppUpdates((prev) => (prev === prefs.appUpdates ? prev : prefs.appUpdates));
          setNotificationSound((prev) => (prev === prefs.sound ? prev : prefs.sound));
        };
        getNotificationPreferences().then(applyPrefs);
        syncNotificationPreferencesFromBackend().then(applyPrefs);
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
      message: `Send a 6-digit verification code to\n${authUser.email}?`,
      confirmText: 'Send Code',
      cancelText: 'Cancel',
      onConfirm: async () => {
        setBusy(true);
        try {
          const res = await requestPasswordResetOtp(authUser.email!);
          if (res.error || !res.challengeToken) {
            showError('Password Reset Failed', res.error || 'Failed to send verification code.');
          } else {
            router.push({
              pathname: '/reset-password',
              params: {
                email: authUser.email!,
                challengeToken: res.challengeToken,
                expiresInSeconds: String(res.expiresInSeconds),
                cooldownSeconds: String(res.cooldownSeconds),
                fromSettings: '1',
              },
            } as any);
          }
        } catch (e: any) {
          showError('Error', e?.message || 'Failed to send verification code.');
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
        onLayout={(e) => {
          const h = Math.ceil(e.nativeEvent.layout.height);
          if (h > 0 && Math.abs(h - measuredHeaderHeight) > 1) {
            setMeasuredHeaderHeight(h);
          }
        }}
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

        <View
          style={[
            styles.header,
            {
              minHeight: responsive.header.minHeight,
              paddingHorizontal: responsive.header.horizontalPadding,
            },
          ]}
        >
          <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
            <Text
              style={[
                styles.headerTitle,
                {
                  color: colors.foreground,
                  fontSize: responsive.header.titleFontSize,
                  lineHeight: responsive.header.titleLineHeight,
                },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              maxFontSizeMultiplier={1.2}
            >
              Settings
            </Text>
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
          paddingTop: measuredHeaderHeight > 0 ? measuredHeaderHeight + 8 : topPad + responsive.header.minHeight + 12,
          paddingBottom: insets.bottom + responsive.nav.capsuleHeight + 36,
          paddingHorizontal: responsive.header.horizontalPadding,
        }}
      >
        {/* ── PROFILE ROW CARD ── */}
        <AnimatedEntrance delay={0} distance={14}>
          <TouchableOpacity
            activeOpacity={0.78}
            onPress={() => {
              setEditNameInput(usernameStr);
              setShowEditProfileModal(true);
            }}
            accessibilityLabel="Edit Profile"
            style={[
              styles.heroProfileCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.heroProfileTopRow}>
              <View
                style={[
                  styles.heroAvatarCircle,
                  {
                    backgroundColor: settingIconBg,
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

              <View style={styles.heroProfileInfo}>
                <View style={styles.heroNameRow}>
                  <Text style={[styles.heroName, { color: colors.foreground }]} numberOfLines={1} ellipsizeMode="tail">
                    {usernameStr}
                  </Text>
                  <TierBadge
                    tier={isUserPro ? (isLaunchPromo ? 'early_access' : 'pro') : 'free'}
                    label={isUserPro ? (isLaunchPromo ? 'EARLY ACCESS' : 'PRO TIER') : 'NON-PRO'}
                    size="sm"
                  />
                </View>
                {!!emailStr && (
                  <Text style={[styles.heroEmail, { color: colors.mutedForeground }]} numberOfLines={1} ellipsizeMode="tail">
                    {emailStr}
                  </Text>
                )}
              </View>

              <View
                style={[
                  styles.topEditProfileBtn,
                  { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#F1F5F9' },
                ]}
              >
                <Text style={[styles.topEditProfileText, { color: colors.foreground }]}>Edit</Text>
              </View>
            </View>
          </TouchableOpacity>
        </AnimatedEntrance>

        {/* ── ACCOUNT & PREFERENCES ── */}
        <AnimatedEntrance delay={110} distance={12}>
          <View style={styles.sectionWrap}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionHeading, { color: colors.mutedForeground }]}>GENERAL</Text>
            </View>
            <View style={[styles.cardGroup, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {showProCard && (
                <SettingRow
                  icon="award"
                  iconColor={settingIconColor}
                  title="IPOVault Pro"
                  subtitle={proCardSubtitle}
                  onPress={() => navigateTo('/pro-details')}
                />
              )}
              <SettingRow
                icon="bell"
                iconColor={settingIconColor}
                title="Notifications"
                onPress={() => setShowNotificationsSheet(true)}
              />
              <SettingRow
                icon="cloud"
                iconColor={settingIconColor}
                title="Data & Backup"
                badge={dataBackupBadge}
                isLast
                onPress={() => navigateTo('/settings-data-backup')}
              />
            </View>
          </View>
        </AnimatedEntrance>

        {/* ── SUPPORT ── */}
        <AnimatedEntrance delay={190} distance={12}>
          <View style={styles.sectionWrap}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionHeading, { color: colors.mutedForeground }]}>SUPPORT</Text>
            </View>
            <View style={[styles.cardGroup, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <SettingRow
                icon="compass"
                iconColor={settingIconColor}
                title="Help Center"
                onPress={() => navigateTo('/help-center')}
              />
              <SettingRow
                icon="message-square"
                iconColor={settingIconColor}
                title="Send Feedback"
                onPress={() => setShowFeedbackModal(true)}
              />
              <SettingRow
                icon="message-circle"
                iconColor={settingIconColor}
                title="Contact Support"
                isLast
                onPress={() => navigateTo('/settings-contact-support')}
              />
            </View>
          </View>
        </AnimatedEntrance>

        {/* ── LEGAL ── */}
        <AnimatedEntrance delay={240} distance={12}>
          <View style={styles.sectionWrap}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionHeading, { color: colors.mutedForeground }]}>LEGAL</Text>
            </View>
            <View style={[styles.cardGroup, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <SettingRow
                icon="shield"
                iconColor={settingIconColor}
                title="Privacy Policy"
                onPress={() => setShowPrivacySheet(true)}
              />
              <SettingRow
                icon="file-text"
                iconColor={settingIconColor}
                title="Terms of Service"
                onPress={() => setShowTermsSheet(true)}
              />
              <SettingRow
                icon="sliders"
                iconColor={settingIconColor}
                title="Ad Privacy & Consent"
                subtitle={
                  isUserPro
                    ? isLaunchPromo
                      ? 'Ad-free in Early Access'
                      : 'Ad-free on Pro'
                    : undefined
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
              activeOpacity={0.72}
              onPress={handleLogout}
              disabled={busy}
              style={[
                styles.bottomLogoutBtn,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                },
                busy && { opacity: 0.6 },
              ]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={isDark ? '#F87171' : '#DC2626'} />
              ) : (
                <Icon
                  name="log-out"
                  size={16}
                  color={isDark ? '#F87171' : '#DC2626'}
                  strokeWidth={1.9}
                />
              )}
              <Text
                style={[
                  styles.bottomLogoutText,
                  { color: isDark ? '#F87171' : '#DC2626' },
                ]}
              >
                {busy ? 'Logging Out…' : 'Log Out'}
              </Text>
            </TouchableOpacity>
          </View>
        </AnimatedEntrance>
      </Animated.ScrollView>

      {/* ── EDIT PROFILE BOTTOM SHEET ── */}
      <ScoopedBottomSheet
        visible={showEditProfileModal}
        onClose={() => setShowEditProfileModal(false)}
        maxHeight="84%"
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
          {/* Compact Identity Header */}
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
                <Icon name="camera" size={11} color={colors.background} strokeWidth={2} />
              </View>
            </TouchableOpacity>

            {!!emailStr && (
              <Text style={[styles.editEmailSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                {emailStr}
              </Text>
            )}
          </View>

          {/* Display Name Input */}
          <View style={styles.editFieldBlock}>
            <Text style={[styles.editFieldLabel, { color: colors.mutedForeground }]}>DISPLAY NAME</Text>
            <View
              style={[
                styles.editInputBox,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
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

          {/* Compact Account Actions */}
          <View
            style={[
              styles.editGroupedCard,
              { backgroundColor: colors.card, borderColor: colors.border },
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
              <Icon name="lock" size={16} color={colors.mutedForeground} strokeWidth={1.8} />
              <Text style={[styles.editActionLabel, { color: colors.foreground }]}>Change Password</Text>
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
                <Icon name="trash-2" size={16} color="#EF4444" strokeWidth={1.8} />
                <Text style={[styles.editActionLabel, { color: '#EF4444' }]}>Delete Account</Text>
                <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>

        {/* Footer CTA */}
        <View style={[styles.sheetFooter, { borderTopColor: colors.border }]}>
          <PrimaryCTAButton onPress={handleSaveProfile} title="Save Changes" />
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
          contentContainerStyle={{ paddingBottom: 20 }}
          showsVerticalScrollIndicator={false}
        >
          {/* IPO Updates */}
          <View style={[styles.sheetRow, { borderBottomColor: colors.border }]}>
            <View style={styles.sheetRowText}>
              <Text style={[styles.sheetRowTitle, { color: colors.foreground }]}>IPO Updates</Text>
              <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]}>Upcoming, opens, closing &amp; listing prices</Text>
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
            <View style={styles.sheetRowText}>
              <Text style={[styles.sheetRowTitle, { color: colors.foreground }]}>Allotment Results</Text>
              <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]}>Expected today &amp; allotment results</Text>
            </View>
            <IOSToggle
              value={allotmentResults}
              onValueChange={(val) => {
                setAllotmentResults(val);
                setNotificationPreference('ALLOTMENT_RESULTS', val);
              }}
            />
          </View>

          {/* App Updates */}
          <View style={[styles.sheetRow, { borderBottomColor: colors.border }]}>
            <View style={styles.sheetRowText}>
              <Text style={[styles.sheetRowTitle, { color: colors.foreground }]}>App Updates</Text>
              <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]}>New releases and improvements</Text>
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
            <View style={styles.sheetRowText}>
              <Text style={[styles.sheetRowTitle, { color: colors.foreground }]}>Notification Sound</Text>
              <Text style={[styles.sheetRowDesc, { color: colors.mutedForeground }]}>Play tone on alerts</Text>
            </View>
            <IOSToggle
              value={notificationSound}
              onValueChange={(val) => {
                setNotificationSound(val);
                setNotificationPreference('SOUND', val);
              }}
            />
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
    minHeight: 48,
    paddingVertical: 4,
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
    fontSize: 28,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.7,
    lineHeight: 33,
  },

  heroProfileCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 20,
    overflow: 'hidden',
  },
  heroProfileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  heroAvatarContainer: {
    position: 'relative',
  },
  heroAvatarCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  heroAvatarImage: {
    width: '100%',
    height: '100%',
  },
  heroAvatarText: {
    fontSize: 20,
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
    gap: 2,
  },
  heroNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexWrap: 'wrap',
  },
  heroName: {
    flexShrink: 1,
    fontSize: 16,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.2,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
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
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 0.4,
  },
  heroEmail: {
    fontSize: 12.5,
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
    height: 30,
    paddingHorizontal: 13,
    borderRadius: 9999,
  },
  topEditProfileText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },

  // ── Bottom Log Out Button ──
  logoutSectionWrap: {
    marginTop: 4,
    marginBottom: 8,
  },
  bottomLogoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 50,
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
  },
  bottomLogoutText: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_600SemiBold',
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
    paddingTop: 6,
    paddingBottom: 20,
    gap: 16,
  },
  editHeroAvatarSection: {
    alignItems: 'center',
    paddingTop: 2,
    gap: 8,
  },
  editAvatarTouchable: {
    position: 'relative',
  },
  editAvatarMainCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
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
    fontSize: 26,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  editAvatarCameraPill: {
    position: 'absolute',
    bottom: -1,
    right: -1,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editEmailSub: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_400Regular',
  },
  editFieldBlock: {
    gap: 6,
  },
  editFieldLabel: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 0.7,
    paddingLeft: 2,
  },
  editInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    height: 48,
    gap: 8,
  },
  editTextInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_500Medium',
    padding: 0,
    paddingVertical: 0,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  editGroupedCard: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  editFieldDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  editActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    minHeight: 48,
    gap: 12,
  },
  editActionLabel: {
    flex: 1,
    fontSize: 14.5,
    fontFamily: 'GoogleSansFlex_500Medium',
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
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 12,
    minHeight: 50,
  },
  navItemIconWrap: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navItemTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  navItemTitle: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_500Medium',
    letterSpacing: -0.1,
  },
  navItemSubtitle: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 16,
  },
  inlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9999,
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  badgeText: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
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
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  sheetRowText: {
    flex: 1,
    gap: 2,
  },
  sheetRowTitle: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_500Medium',
    letterSpacing: -0.1,
  },
  sheetRowDesc: {
    fontSize: 12,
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
