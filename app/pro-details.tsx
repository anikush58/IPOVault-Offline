import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Linking,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Icon } from '@/components/ui/Icon';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { useDB } from '@/context/DBContext';
import { useDialog } from '@/context/DialogContext';
import { useAppExperience } from '@/context/AppExperienceContext';
import { safeAsyncStorage } from '@/utils/safeAsyncStorage';
import {
  userEntitlementService,
  UserEntitlementState,
} from '@/services/user/userEntitlementService';
import {
  CANONICAL_DEFAULT_PLANS,
  MobileProPlan,
  proPlanService,
  ProPlanState,
} from '@/services/pro/proPlanService';
import { remoteConfigService } from '@/services/remoteConfig/remoteConfigService';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { DesignSystem } from '@/constants/DesignSystem';

interface ComparisonRow {
  label: string;
  freeValue: string;
  proValue: string;
}

const COMPARISON_MATRIX: ComparisonRow[] = [
  { label: 'Family PANs', freeValue: '2', proValue: 'Unlimited' },
  { label: 'Tracked IPOs', freeValue: '3', proValue: 'Unlimited' },
  { label: 'Bulk Allotment', freeValue: 'With Ads', proValue: 'Zero Ads' },
  { label: 'Experience', freeValue: 'With Ads', proValue: 'Zero Ads' },
];

export default function ProDetailsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';

  const { user: authUser } = useAuth();
  const {
    isPro: isExpPro,
    isLaunchPromo,
    launchPromoLabel,
    remoteLimits,
  } = useAppExperience();
  const { users } = useDB();
  const { showSuccess, showError, showConfirm } = useDialog();

  const [avatarUri, setAvatarUri] = useState<string | null>(authUser?.photoURL || null);
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    let isMounted = true;
    if (authUser?.photoURL && authUser.photoURL.trim()) {
      setAvatarUri(authUser.photoURL.trim());
      setAvatarError(false);
    }
    safeAsyncStorage.getItem('@ipovault_avatar_uri').then((stored) => {
      if (!isMounted) return;
      if (stored && stored.trim()) {
        setAvatarUri(stored.trim());
        setAvatarError(false);
      } else if (authUser?.photoURL && authUser.photoURL.trim()) {
        setAvatarUri(authUser.photoURL.trim());
        setAvatarError(false);
      }
    });
    return () => {
      isMounted = false;
    };
  }, [authUser?.photoURL]);

  const primaryDbUser = useMemo(() => {
    if (!users || users.length === 0) return null;
    if (authUser?.email) {
      const match = users.find((u) => (u as any).email?.toLowerCase() === authUser.email?.toLowerCase());
      if (match) return match;
    }
    if (authUser?.displayName) {
      const match = users.find((u) => u.name?.toLowerCase() === authUser.displayName?.toLowerCase());
      if (match) return match;
    }
    return users.find((u) => u.archived === 0) || users[0];
  }, [users, authUser]);

  const effectiveAvatar = useMemo(() => {
    if (avatarUri && !avatarError) return avatarUri;
    if (authUser?.photoURL && !avatarError) return authUser.photoURL;
    const dbAvatar = primaryDbUser?.avatar_url || (primaryDbUser as any)?.avatarUrl;
    if (dbAvatar && !avatarError) return dbAvatar;
    return null;
  }, [avatarUri, avatarError, authUser?.photoURL, primaryDbUser]);

  const displayName =
    authUser?.displayName ||
    primaryDbUser?.name ||
    (authUser?.email && authUser.email.includes('@') ? authUser.email.split('@')[0] : 'User');

  const initials =
    displayName
      .replace(/[^a-zA-Z0-9\s]/g, '')
      .trim()
      .split(' ')
      .slice(0, 2)
      .map((w: string) => w[0])
      .join('')
      .toUpperCase() || 'U';

  const [entitlement, setEntitlement] = useState<UserEntitlementState>(
    userEntitlementService.getCurrentState()
  );
  const [planState, setPlanState] = useState<ProPlanState>(
    proPlanService.getCurrentState()
  );
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [refreshing, setRefreshing] = useState(false);
  const [restoringPurchases, setRestoringPurchases] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        proPlanService.fetchPublishedPlans(),
        remoteConfigService.fetchRemoteLimits(true).catch(() => null),
        userEntitlementService.refreshEntitlement().catch(() => null),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    userEntitlementService.getEntitlementState().then(setEntitlement);
    const unsubEntitlement = userEntitlementService.subscribe(setEntitlement);

    const unsubPlans = proPlanService.subscribe((state) => {
      setPlanState(state);
      if (state.plans.length > 0) {
        setSelectedPlanId((prev) => {
          if (prev && state.plans.some((p) => p.id === prev || p.code === prev)) {
            return prev;
          }
          const popular = state.plans.find((p) => p.isPopular);
          return popular ? popular.id : state.plans[0].id;
        });
      }
    });

    proPlanService.getPublishedPlans().catch(() => {});

    return () => {
      unsubEntitlement();
      unsubPlans();
    };
  }, []);

  const isUserPro = Boolean(entitlement.isPro || isExpPro);
  const canSelectPlan = Boolean(remoteLimits.billingEnabledInLatestRelease);
  const topPad = Platform.OS === 'web' ? 20 : insets.top;

  const plans = planState.plans.length > 0 ? planState.plans : CANONICAL_DEFAULT_PLANS;
  const activePlan: MobileProPlan =
    plans.find((p) => p.id === selectedPlanId || p.code === selectedPlanId) ||
    plans[0];
  const planBenefits = useMemo(
    () =>
      [...(activePlan?.benefits || [])].sort(
        (a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0)
      ),
    [activePlan]
  );

  const handlePrimaryCta = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {}
    if (isUserPro) {
      if (isLaunchPromo) {
        showSuccess(
          'Early Access Active',
          'All IPOVault Pro features are unlocked free for a limited time during launch. Share your feedback anytime in Settings!'
        );
      } else {
        showSuccess('IPOVault Pro Active', 'Your account already has full Pro access enabled.');
      }
      return;
    }
    if (remoteLimits.billingEnabledInLatestRelease) {
      showConfirm({
        title: 'Update IPOVault',
        message: 'A newer version on Google Play is required to subscribe to IPOVault Pro plans.',
        confirmText: 'Open Play Store',
        cancelText: 'Later',
        onConfirm: () => {
          Linking.openURL(remoteLimits.playStoreUrl).catch(() => {});
        },
      });
      return;
    }
    showSuccess(
      'Plan Selected',
      `${activePlan.name} (₹${activePlan.priceInr.toLocaleString('en-IN')}) selected. Google Play Billing activation will be enabled in the store release.`
    );
  };

  const handleRestorePurchases = async () => {
    try {
      Haptics.selectionAsync();
    } catch {}
    setRestoringPurchases(true);
    try {
      const [latestState, latestLimits] = await Promise.all([
        userEntitlementService.refreshEntitlement(true),
        remoteConfigService.fetchRemoteLimits(true).catch(() => remoteLimits),
        proPlanService.fetchPublishedPlans().catch(() => {}),
      ]);
      setEntitlement(latestState);
      if (latestState.isPro || latestLimits?.launchProEnabled) {
        showSuccess(
          latestLimits?.launchProEnabled ? 'Early Access Active' : 'Purchases Restored',
          latestLimits?.launchProEnabled
            ? 'Launch Early Access Pro is currently active for all users.'
            : 'Your IPOVault Pro entitlement is active on this device.'
        );
      } else {
        showError('No Active Subscription', 'No existing Pro entitlement was found for this account.');
      }
    } catch {
      showError('Restore Failed', 'Could not verify purchases. Check your connection and try again.');
    } finally {
      setRestoringPurchases(false);
    }
  };

  const scrollY = useRef(new Animated.Value(0)).current;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        eyebrow="MEMBERSHIP"
        title="IPOVault Pro"
        centerTitle
        showBack
        scrollY={scrollY}
      />

      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true }
        )}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressViewOffset={topPad + 60}
          />
        }
        contentContainerStyle={{
          paddingHorizontal: DesignSystem.spacing.lg,
          paddingTop: topPad + 60 + DesignSystem.spacing.sm,
          paddingBottom: Math.max(insets.bottom, 16) + 96,
        }}
      >
        {/* ── EDITORIAL INTRO ── */}
        <View style={styles.heroHeader}>
          <Text style={[styles.heroHeadline, { color: colors.foreground }]}>
            Built for multi-PAN IPO portfolios.
          </Text>
          <Text style={[styles.heroSubline, { color: colors.mutedForeground }]}>
            Unlimited family accounts, 1-tap bulk allotment checks, and zero ads.
          </Text>
        </View>

        {/* ── ACCOUNT STATUS STRIP ── */}
        <View
          style={[
            styles.accountCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.accountRow}>
            <View
              style={[
                styles.accountAvatarWrap,
                {
                  backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
                  borderColor: colors.border,
                },
              ]}
            >
              {effectiveAvatar ? (
                <Image
                  source={{ uri: effectiveAvatar }}
                  style={styles.accountAvatarImage}
                  resizeMode="cover"
                  onError={() => setAvatarError(true)}
                />
              ) : (
                <Text style={[styles.accountAvatarText, { color: colors.foreground }]}>
                  {initials}
                </Text>
              )}
            </View>

            <View style={styles.accountTextWrap}>
              <Text style={[styles.accountTierTitle, { color: colors.foreground }]}>
                {displayName}
              </Text>
              <Text style={[styles.accountTierSubtitle, { color: colors.mutedForeground }]} numberOfLines={1}>
                {authUser?.email || 'Signed-in account'}
              </Text>
            </View>

            <View
              style={[
                styles.statusBadge,
                {
                  backgroundColor: isUserPro ? '#10B981' : isDark ? '#1E293B' : '#F1F5F9',
                  borderColor: isUserPro ? '#10B981' : colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.statusBadgeText,
                  { color: isUserPro ? '#FFFFFF' : colors.mutedForeground },
                ]}
              >
                {isUserPro ? (isLaunchPromo ? 'EARLY ACCESS' : 'PRO ACTIVE') : 'FREE'}
              </Text>
            </View>
          </View>
        </View>

        {/* ── FREE VS PRO COMPARISON MATRIX ── */}
        <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>FREE VS. PRO</Text>
        <View style={[styles.matrixCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.matrixHeaderRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.matrixColFeature, styles.matrixHeaderText, { color: colors.mutedForeground }]}>
              Capability
            </Text>
            <Text style={[styles.matrixColTier, styles.matrixHeaderText, { color: colors.mutedForeground }]}>
              Free
            </Text>
            <Text style={[styles.matrixColTier, styles.matrixHeaderText, { color: colors.foreground }]}>
              Pro
            </Text>
          </View>

          {COMPARISON_MATRIX.map((row, idx) => {
            const isLast = idx === COMPARISON_MATRIX.length - 1;
            return (
              <View
                key={row.label}
                style={[
                  styles.matrixRow,
                  !isLast && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: colors.border,
                  },
                ]}
              >
                <Text style={[styles.matrixColFeature, styles.matrixFeatureLabel, { color: colors.foreground }]}>
                  {row.label}
                </Text>
                <Text style={[styles.matrixColTier, styles.matrixFreeVal, { color: colors.mutedForeground }]}>
                  {row.freeValue}
                </Text>
                <Text style={[styles.matrixColTier, styles.matrixProVal, { color: '#10B981' }]}>
                  {row.proValue}
                </Text>
              </View>
            );
          })}
        </View>

        {/* ── PLAN SELECTOR ── */}
        {plans.length > 0 && (
          <View style={styles.plansSection}>
            <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>SELECT PLAN</Text>
            <View style={styles.tierTabsContainer}>
              <View style={styles.planCardsRow}>
                {plans.map((p) => {
                  const isSelected = canSelectPlan && p.id === activePlan.id;
                  const isAnnual =
                    p.duration?.toLowerCase().includes('annual') ||
                    (p.durationDays ? p.durationDays > 100 : false);
                  const monthlyEquivalent =
                    isAnnual && p.durationDays
                      ? Math.round(p.priceInr / (p.durationDays / 30))
                      : isAnnual
                      ? Math.round(p.priceInr / 12)
                      : null;

                  const cardStyle = [
                    styles.planCardItem,
                    {
                      backgroundColor: colors.card,
                      borderColor: isSelected ? colors.primary : colors.border,
                      borderWidth: isSelected ? 1.5 : 1,
                      opacity: canSelectPlan ? 1 : 0.78,
                    },
                  ];

                  const cardContent = (
                    <>
                      <View style={styles.planCardTopRow}>
                        <Text
                          style={[
                            styles.planCardName,
                            { color: colors.foreground },
                          ]}
                          numberOfLines={1}
                        >
                          {p.name}
                        </Text>
                        {canSelectPlan && (
                          <View
                            style={[
                              styles.planRadioCircle,
                              {
                                borderColor: isSelected ? colors.primary : colors.border,
                                backgroundColor: isSelected ? colors.primary : 'transparent',
                              },
                            ]}
                          >
                            {isSelected && (
                              <Icon name="check" size={11} color={colors.primaryForeground} strokeWidth={3} />
                            )}
                          </View>
                        )}
                      </View>

                      <View style={styles.planPriceRow}>
                        <Text style={[styles.planPriceAmount, { color: colors.foreground }]}>
                          ₹{p.priceInr.toLocaleString('en-IN')}
                        </Text>
                        <Text style={[styles.planPeriodBesideText, { color: colors.mutedForeground }]}>
                          /{isAnnual ? 'yr' : 'mo'}
                        </Text>
                      </View>

                      <Text style={[styles.planSubMeta, { color: colors.mutedForeground }]} numberOfLines={1}>
                        {monthlyEquivalent
                          ? `₹${monthlyEquivalent.toLocaleString('en-IN')}/mo billed annually`
                          : p.comparisonPriceInr && p.comparisonPriceInr > p.priceInr
                          ? `Compare at ₹${p.comparisonPriceInr.toLocaleString('en-IN')}`
                          : 'Billed monthly'}
                      </Text>
                    </>
                  );

                  if (!canSelectPlan) {
                    return (
                      <View key={p.id} style={cardStyle}>
                        {cardContent}
                      </View>
                    );
                  }

                  return (
                    <TouchableOpacity
                      key={p.id}
                      activeOpacity={0.85}
                      onPress={() => setSelectedPlanId(p.id)}
                      style={cardStyle}
                    >
                      {cardContent}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        )}

        {/* ── PLAN BENEFITS (DYNAMIC) ── */}
        {planBenefits.length > 0 && (
          <View style={styles.benefitsSection}>
            <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>INCLUDED IN PRO</Text>
            <View style={[styles.matrixCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {planBenefits.map((benefit, idx) => {
                const isLast = idx === planBenefits.length - 1;
                return (
                  <View
                    key={benefit.id || benefit.title}
                    style={[
                      styles.benefitRow,
                      !isLast && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.border,
                      },
                    ]}
                  >
                    <Text style={[styles.benefitTitle, { color: colors.foreground }]}>{benefit.title}</Text>
                    {benefit.description ? (
                      <Text style={[styles.benefitDesc, { color: colors.mutedForeground }]}>
                        {benefit.description}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* ── RESTORE PURCHASES ── */}
        <TouchableOpacity
          activeOpacity={0.75}
          onPress={handleRestorePurchases}
          disabled={restoringPurchases}
          style={styles.restoreBtn}
        >
          {restoringPurchases ? (
            <ActivityIndicator size="small" color={colors.mutedForeground} />
          ) : (
            <Text style={[styles.restoreBtnText, { color: colors.mutedForeground }]}>
              Restore Purchases
            </Text>
          )}
        </TouchableOpacity>

        {/* ── CONCISE DISCLAIMER ── */}
        <View style={[styles.disclaimerBox, { borderTopColor: colors.border }]}>
          <Text style={[styles.disclaimerNotice, { color: colors.mutedForeground }]}>
            {isUserPro && isLaunchPromo
              ? 'Early Access Preview: All Pro features are temporarily unlocked free for launch users while we gather feedback.'
              : remoteLimits.billingEnabledInLatestRelease
              ? 'Update to the latest version on Google Play to subscribe to IPOVault Pro plans.'
              : 'In-app plan purchases are currently not active. Pro features can be previewed within the application.'}
          </Text>
          <Text style={[styles.disclaimerText, { color: colors.mutedForeground }]}>
            IPOVault is an application tracking and portfolio utility. IPOVault does not place bids on any stock exchange or guarantee IPO share allotment.
          </Text>
        </View>
      </Animated.ScrollView>

      {/* ── STICKY BOTTOM PRIMARY CTA ── */}
      <View
        style={[
          styles.stickyFooter,
          {
            backgroundColor: isDark ? 'rgba(9, 10, 15, 0.95)' : 'rgba(255, 255, 255, 0.95)',
            borderTopColor: colors.border,
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        {isUserPro || !remoteLimits.billingEnabledInLatestRelease ? (
          <View
            style={[
              styles.primaryCtaBtn,
              {
                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#E2E8F0',
                borderWidth: 1,
                borderColor: colors.border,
                opacity: 0.72,
              },
            ]}
          >
            <Text style={[styles.primaryCtaText, { color: colors.mutedForeground }]}>
              {isUserPro
                ? 'Pro Unlocked'
                : `Upgrade to Pro • ₹${activePlan.priceInr.toLocaleString('en-IN')}`}
            </Text>
          </View>
        ) : (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={handlePrimaryCta}
            style={[styles.primaryCtaBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={[styles.primaryCtaText, { color: colors.primaryForeground }]}>
              Update on Play Store
            </Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  heroHeader: {
    marginBottom: 18,
    gap: 6,
  },
  heroHeadline: {
    fontSize: 22,
    fontFamily: DesignSystem.typography.fontBold,
    letterSpacing: -0.4,
    lineHeight: 28,
  },
  heroSubline: {
    fontSize: 13.5,
    fontFamily: DesignSystem.typography.fontRegular,
    lineHeight: 19,
  },

  // Account Status Card
  accountCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 22,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  accountAvatarWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountAvatarImage: {
    width: '100%',
    height: '100%',
  },
  accountAvatarText: {
    fontSize: 15,
    fontFamily: DesignSystem.typography.fontBold,
  },
  accountTextWrap: {
    flex: 1,
    gap: 2,
  },
  accountTierTitle: {
    fontSize: 14.5,
    fontFamily: DesignSystem.typography.fontSemiBold,
  },
  accountTierSubtitle: {
    fontSize: 12,
    fontFamily: DesignSystem.typography.fontRegular,
  },
  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusBadgeText: {
    fontSize: 10,
    fontFamily: DesignSystem.typography.fontBold,
    letterSpacing: 0.6,
  },

  sectionLabel: {
    fontSize: 11,
    fontFamily: DesignSystem.typography.fontSemiBold,
    letterSpacing: 0.9,
    marginBottom: 8,
    paddingHorizontal: 2,
  },

  // Comparison Matrix
  matrixCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 22,
  },
  matrixHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  matrixHeaderText: {
    fontSize: 11.5,
    fontFamily: DesignSystem.typography.fontBold,
    letterSpacing: 0.3,
  },
  matrixRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  matrixColFeature: {
    flex: 1.35,
  },
  matrixColTier: {
    flex: 0.85,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  matrixFeatureLabel: {
    fontSize: 13.5,
    fontFamily: DesignSystem.typography.fontMedium,
  },
  matrixFreeVal: {
    fontSize: 12.5,
    fontFamily: DesignSystem.typography.fontRegular,
  },
  matrixProVal: {
    fontSize: 12.5,
    fontFamily: DesignSystem.typography.fontBold,
  },

  // Plan Cards
  plansSection: {
    marginBottom: 20,
  },
  tierTabsContainer: {
    marginBottom: 6,
  },
  activePlanSummary: {
    fontSize: 11.5,
    fontFamily: DesignSystem.typography.fontRegular,
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 2,
  },
  benefitsSection: {
    marginBottom: 4,
  },
  benefitRow: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    gap: 2,
  },
  benefitTitle: {
    fontSize: 13.5,
    fontFamily: DesignSystem.typography.fontSemiBold,
  },
  benefitDesc: {
    fontSize: 12,
    fontFamily: DesignSystem.typography.fontRegular,
    lineHeight: 17,
  },
  planCardsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  planCardItem: {
    flex: 1,
    minWidth: 0,
    borderRadius: 16,
    padding: 14,
  },
  planCardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  planCardName: {
    fontSize: 13.5,
    fontFamily: DesignSystem.typography.fontSemiBold,
    flex: 1,
  },
  planRadioCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planPriceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginBottom: 4,
  },
  planPriceAmount: {
    fontSize: 22,
    fontFamily: DesignSystem.typography.fontBold,
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  planPeriodBesideText: {
    fontSize: 12,
    fontFamily: DesignSystem.typography.fontRegular,
    marginLeft: 2,
  },
  planSubMeta: {
    fontSize: 11,
    fontFamily: DesignSystem.typography.fontRegular,
    fontVariant: ['tabular-nums'],
  },

  // CTAs
  stickyFooter: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: DesignSystem.spacing.lg,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  primaryCtaBtn: {
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryCtaText: {
    fontSize: 15,
    fontFamily: DesignSystem.typography.fontBold,
    fontVariant: ['tabular-nums'],
  },
  restoreBtn: {
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  restoreBtnText: {
    fontSize: 13,
    fontFamily: DesignSystem.typography.fontMedium,
  },

  // Disclaimer
  disclaimerBox: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 14,
    gap: 6,
  },
  disclaimerNotice: {
    fontSize: 11.5,
    fontFamily: DesignSystem.typography.fontMedium,
    lineHeight: 16,
  },
  disclaimerText: {
    fontSize: 11.5,
    fontFamily: DesignSystem.typography.fontRegular,
    lineHeight: 16,
  },
});
