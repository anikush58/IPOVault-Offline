import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import {
  Animated,
  DeviceEventEmitter,
  Keyboard,
  LayoutAnimation,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  SectionListProps,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  UIManager,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { Icon } from '@/components/ui/Icon';
import { PrimaryCTAButton, FIGMA_CTA_GRADIENT_COLORS } from '@/components/ui/PrimaryCTAButton';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { useResponsiveDimensions } from '@/hooks/useResponsiveDimensions';
import { IconButton } from '@/components/ui/IconButton';
import { useDB, type ApplicationStatus, type ApplicationWithDetails } from '@/context/DBContext';
import { syncIpoHubCatalog } from '@/services/ipo/ipoHubCacheService';
import { ApplicationCard } from '@/components/ApplicationCard';
import { FilterSheet } from '@/components/FilterSheet';
import { UpdateApplicationModal } from '@/components/UpdateApplicationModal';
import { ApplicationsOverviewCard } from '@/components/ApplicationsOverviewCard';
import { ApplicationsSkeleton } from '@/components/applications/ApplicationsSkeleton';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useProGate } from '@/hooks/useProGate';
import { ProGateSheet } from '@/components/gates/ProGateSheet';
import { useAppExperience } from '@/context/AppExperienceContext';
import { FeatureFlags } from '@/constants/FeatureFlags';
import {
  APPLICATION_TABS as TABS,
  getDefaultApplicationsTab,
  isAllottedStatus,
  isAppliedStatus,
  isNotAllottedStatus,
  type TabKey,
} from '@/utils/applicationTabUtils';

type AppSection = { title: string; data: ApplicationWithDetails[] };
const AnimatedSectionList = Animated.createAnimatedComponent(
  SectionList as unknown as React.ComponentType<SectionListProps<ApplicationWithDetails, AppSection>>
);

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

function ApplicationsScreenContent() {
  const colors = useColors();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const router = useRouter();
  const db = useSQLiteContext();
  const { applications, isLoading, refresh, updateBulkApplications, updateApplication } = useDB();
  const hasTriggeredLogoSyncRef = useRef(false);

  // If any application is missing an IPO logo (e.g. fresh install / Expo Go login before IPO Hub sync),
  // trigger a throttled background catalog sync so ipo_master populates logos automatically.
  useEffect(() => {
    if (isLoading || !db || hasTriggeredLogoSyncRef.current) return;
    const needsLogoSync = applications.some(
      (a) => !a.ipo_logo_url || ((a.ipo_logo_url.startsWith('file://') || a.ipo_logo_url.startsWith('content://')) && !a.ipo_logo_fallback_url)
    );
    if (needsLogoSync) {
      hasTriggeredLogoSyncRef.current = true;
      syncIpoHubCatalog({ db, force: true, fullCatalog: true }).catch(() => {});
    }
  }, [isLoading, db, applications]);

  const handleRefresh = useCallback(async () => {
    await Promise.all([
      refresh(),
      db ? syncIpoHubCatalog({ db, force: true }).catch(() => null) : Promise.resolve(null),
    ]);
  }, [refresh, db]);
  const { isGateVisible, gatedFeature, closeGate, onRewardedSuccess } = useProGate();
  const insets = useSafeAreaInsets();
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const responsive = useResponsiveDimensions();
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);

  const [activeTab, setActiveTab] = useState<TabKey>(() =>
    getDefaultApplicationsTab(applications)
  );
  const hasUserSelectedTabRef = useRef(false);

  // Automatically select default tab cascade: Applied -> Allotted -> Holding -> Sold
  useEffect(() => {
    if (!isLoading && !hasUserSelectedTabRef.current) {
      const targetDefault = getDefaultApplicationsTab(applications);
      setActiveTab((prev) => (hasUserSelectedTabRef.current ? prev : targetDefault));
    }
  }, [isLoading, applications]);

  const [selectedApp, setSelectedApp] = useState<ApplicationWithDetails | null>(null);
  const [filterUserIds, setFilterUserIds] = useState<string[]>([]);
  const [filterBrokers, setFilterBrokers] = useState<string[]>([]);
  const [filterBankNames, setFilterBankNames] = useState<string[]>([]);
  const [filterYear, setFilterYear] = useState<string | null>(null);
  const [filterIpoNames, setFilterIpoNames] = useState<string[]>([]);
  const [showFilter, setShowFilter] = useState(false);
  const [isStickyActive, setIsStickyActive] = useState(false);

  // Sort order for applications (newest first by default)
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');

  // Bulk Selection Mode State for Applied Tab
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [bulkActionLoading, setBulkActionLoading] = useState(false);

  // Notify Tab Bar layout of active Applications tab name
  useEffect(() => {
    DeviceEventEmitter.emit('APPLICATIONS_TAB_CHANGED', activeTab);
  }, [activeTab]);

  // Notify Tab Bar layout of Selection Mode state changes for dynamic Check/Cross FAB button icon
  useEffect(() => {
    DeviceEventEmitter.emit('SELECTION_MODE_CHANGED', isSelectionMode);
  }, [isSelectionMode]);

  // Context-Aware Button Listener from Bottom Tab Bar
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('TOGGLE_BULK_MARK', () => {
      if (activeTab === 'Applied') {
        setIsSelectionMode((prev) => {
          if (prev) setSelectedAppIds([]);
          return !prev;
        });
      }
    });
    return () => sub.remove();
  }, [activeTab]);

  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchAnim = useRef(new Animated.Value(0)).current;
  const searchRef = useRef<TextInput>(null);

  // Smooth GPU-accelerated scroll tracking for sticky blurred tabs
  const scrollY = useRef(new Animated.Value(0)).current;
  const [listHeaderHeight, setListHeaderHeight] = useState(220);

  // Top header blur smoothly fades in ONLY when scrolled past top (invisible when not scrolled)
  const headerBlurOpacity = scrollY.interpolate({
    inputRange: [0, 24],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const stickyTabsOpacity = React.useMemo(() => {
    return scrollY.interpolate({
      inputRange: [Math.max(0, listHeaderHeight - 8), Math.max(1, listHeaderHeight)],
      outputRange: [0, 1],
      extrapolate: 'clamp',
    });
  }, [scrollY, listHeaderHeight]);

  const inListTabsOpacity = React.useMemo(() => {
    return scrollY.interpolate({
      inputRange: [Math.max(0, listHeaderHeight - 8), Math.max(1, listHeaderHeight)],
      outputRange: [1, 0],
      extrapolate: 'clamp',
    });
  }, [scrollY, listHeaderHeight]);

  const toggleSearch = () => {
    if (showSearch) {
      Keyboard.dismiss();
      searchRef.current?.blur();
      Animated.timing(searchAnim, { toValue: 0, duration: 180, useNativeDriver: false }).start();
      setShowSearch(false);
      setSearchQuery('');
    } else {
      setShowSearch(true);
      Animated.timing(searchAnim, { toValue: 1, duration: 200, useNativeDriver: false }).start();
      requestAnimationFrame(() => {
        searchRef.current?.focus();
      });
      setTimeout(() => {
        searchRef.current?.focus();
      }, 80);
    }
  };

  const searchBarHeight = searchAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 54],
  });
  const searchBarOpacity = searchAnim.interpolate({
    inputRange: [0, 0.4, 1],
    outputRange: [0, 0, 1],
  });
  const searchSpacerHeight = searchAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 48],
  });
  const baseHeaderHeight = topPad + responsive.header.minHeight + 8;
  const stickyTabsTop = searchAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [
      measuredHeaderHeight > 0 ? measuredHeaderHeight : baseHeaderHeight,
      (measuredHeaderHeight > 0 ? measuredHeaderHeight : baseHeaderHeight) + 54,
    ],
  });

  const hasFilter =
    filterUserIds.length > 0 ||
    filterBrokers.length > 0 ||
    filterIpoNames.length > 0 ||
    filterBankNames.length > 0 ||
    Boolean(filterYear);

  const clearFilters = () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}
    setFilterUserIds([]);
    setFilterBrokers([]);
    setFilterIpoNames([]);
    setFilterBankNames([]);
    setFilterYear(null);
  };

  const effectiveApplications = applications;

  // Base filtered list of applications
  const filterBase = useMemo(() => {
    return effectiveApplications.filter((a) => {
      if (filterUserIds.length > 0 && !filterUserIds.includes(a.user_id)) return false;
      if (filterBrokers.length > 0 && !filterBrokers.includes(a.user_broker ?? '')) return false;
      if (filterBankNames.length > 0) {
        const appBank = (a.user_bank_name || (a as any).bank_name || '').trim();
        if (!appBank || !filterBankNames.some((b) => b.trim().toLowerCase() === appBank.toLowerCase())) return false;
      }
      if (filterIpoNames.length > 0 && !filterIpoNames.includes(a.ipo_name ?? '')) return false;
      if (filterYear) {
        const y = a.open_date ? (a.open_date.match(/\d{4}/)?.[0] || '') : '';
        if (y !== filterYear) return false;
      }
      return true;
    });
  }, [effectiveApplications, filterUserIds, filterBrokers, filterBankNames, filterIpoNames, filterYear]);

  const searchFiltered = useMemo(() => {
    if (!searchQuery) return filterBase;
    const q = searchQuery.toLowerCase();
    return filterBase.filter((a) => {
      return (
        a.user_name.toLowerCase().includes(q) ||
        (a.user_broker ?? '').toLowerCase().includes(q) ||
        (a.user_bank_name ?? '').toLowerCase().includes(q) ||
        (a.ipo_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [filterBase, searchQuery]);

  const getAppTimestamp = useCallback((a: ApplicationWithDetails) => {
    if (a.created_at) {
      const t = new Date(a.created_at).getTime();
      if (!isNaN(t) && t > 0) return t;
    }
    if ((a as any).sale_date) {
      const t = new Date((a as any).sale_date).getTime();
      if (!isNaN(t) && t > 0) return t;
    }
    if (a.open_date) {
      const t = new Date(a.open_date).getTime();
      if (!isNaN(t) && t > 0) return t;
    }
    return 0;
  }, []);

  const filtered = useMemo(() => {
    const tabFiltered = activeTab === 'Applied'
      ? searchFiltered.filter((a) => isAppliedStatus(a.status))
      : activeTab === 'Allotted'
      ? searchFiltered.filter((a) => isAllottedStatus(a.status))
      : activeTab === 'Not Allotted'
      ? searchFiltered.filter((a) => isNotAllottedStatus(a.status))
      : searchFiltered.filter((a) => a.status === activeTab);

    return [...tabFiltered].sort((a, b) => {
      const tsA = getAppTimestamp(a);
      const tsB = getAppTimestamp(b);
      if (tsA !== tsB) {
        return sortOrder === 'newest' ? tsB - tsA : tsA - tsB;
      }
      return sortOrder === 'newest'
        ? (b.id || '').localeCompare(a.id || '')
        : (a.id || '').localeCompare(b.id || '');
    });
  }, [activeTab, searchFiltered, sortOrder, getAppTimestamp]);

  // Single-pass count calculation across all 5 tabs
  const tabCounts = useMemo(() => {
    let applied = 0;
    let allotted = 0;
    let holding = 0;
    let sold = 0;
    let notAllotted = 0;

    for (let i = 0; i < searchFiltered.length; i++) {
      const st = searchFiltered[i].status;
      if (isAppliedStatus(st)) applied++;
      if (isAllottedStatus(st)) allotted++;
      if (st === 'Holding') holding++;
      if (st === 'Sold') sold++;
      if (isNotAllottedStatus(st)) notAllotted++;
    }

    return {
      'Applied': applied,
      'Allotted': allotted,
      'Holding': holding,
      'Sold': sold,
      'Not Allotted': notAllotted,
    };
  }, [searchFiltered]);

  const filterUserNames = filterUserIds
    .map((uid) => applications.find((a) => a.user_id === uid)?.user_name)
    .filter(Boolean) as string[];
  const filterChipLabel = [
    ...filterUserNames,
    ...filterBrokers,
    ...filterBankNames,
    ...filterIpoNames,
    ...(filterYear ? [`Year: ${filterYear}`] : []),
  ].join(' · ');

  // Selection Mode Helpers
  const toggleSelectApp = useCallback((id: string) => {
    try {
      Haptics.selectionAsync();
    } catch {}
    setSelectedAppIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  }, []);

  const selectedAppIdSet = useMemo(() => new Set(selectedAppIds), [selectedAppIds]);

  const keyExtractor = useCallback((item: ApplicationWithDetails) => item.id.toString(), []);

  const renderItem = useCallback(
    ({ item }: { item: ApplicationWithDetails }) => (
      <ApplicationCard
        application={item}
        onPress={() => {
          if (isSelectionMode) {
            toggleSelectApp(item.id);
          } else {
            setSelectedApp(item);
          }
        }}
        isAppliedTab={activeTab === 'Applied'}
        isAllottedTab={activeTab === 'Allotted'}
        isSelectionMode={isSelectionMode}
        isSelected={selectedAppIdSet.has(item.id)}
        onSelectToggle={() => toggleSelectApp(item.id)}
        onUpdateStatus={updateApplication}
      />
    ),
    [isSelectionMode, toggleSelectApp, activeTab, selectedAppIdSet, updateApplication]
  );

  const handleSelectAll = () => {
    if (selectedAppIds.length === filtered.length) {
      setSelectedAppIds([]);
    } else {
      setSelectedAppIds(filtered.map((a) => a.id));
    }
  };

  const handleBulkStatusUpdate = async (status: ApplicationStatus) => {
    if (selectedAppIds.length === 0) return;
    setBulkActionLoading(true);
    try {
      if (status === 'Allotted' || status === 'Holding' || status === 'Sold') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      }
      await updateBulkApplications(selectedAppIds, status);
      setSelectedAppIds([]);
      setIsSelectionMode(false);
    } catch (e) {
      console.error(e);
    } finally {
      setBulkActionLoading(false);
    }
  };

  const handleTabChange = (key: string) => {
    hasUserSelectedTabRef.current = true;
    if (key === activeTab) return;
    try { Haptics.selectionAsync(); } catch {}
    setActiveTab(key as TabKey);
    if (isSelectionMode) {
      setIsSelectionMode(false);
    }
    if (selectedAppIds.length > 0) {
      setSelectedAppIds([]);
    }
  };


  // Reusable tab pills renderer (used in both section header and sticky header)
  const renderTabPills = () => (
    <View style={styles.tabBarRow}>
      <TouchableOpacity
        onPress={() => {
          try { Haptics.selectionAsync(); } catch {}
          setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'));
        }}
        style={[
          styles.sortByBtn,
          { backgroundColor: isDark ? colors.surfaceElevated : '#FFFFFF', borderColor: colors.border },
        ]}
        hitSlop={8}
        activeOpacity={0.75}
      >
        <Icon name="align-left" size={13} color={colors.foreground} />
      </TouchableOpacity>

      <View style={[styles.tabDivider, { backgroundColor: colors.border }]} />

      <View
        style={[
          styles.tabPillsTrack,
          {
            minHeight: responsive.tabs.pillTrackMinHeight,
            borderRadius: responsive.tabs.pillTrackMinHeight / 2,
            backgroundColor: isDark ? colors.surfaceElevated : '#ECEEF1',
            borderColor: colors.border,
          },
        ]}
      >
        {TABS.map((t) => {
          const isActive = activeTab === t.key;
          const count = tabCounts[t.key];
          return (
            <Pressable
              key={t.key}
              onPress={() => handleTabChange(t.key)}
              style={[
                styles.tabPill,
                {
                  flexGrow: t.flex,
                  flexShrink: 1,
                  minWidth: 0,
                  minHeight: responsive.tabs.pillBtnMinHeight,
                  borderRadius: responsive.tabs.pillBtnMinHeight / 2,
                  paddingHorizontal: responsive.isNarrow ? 2 : 4,
                  overflow: 'hidden',
                },
                isActive && styles.tabPillActive,
                {
                  backgroundColor: isActive
                    ? (isDark ? '#2B3033' : '#FFFFFF')
                    : 'transparent',
                },
              ]}
            >
              {isActive && (
                <LinearGradient
                  colors={FIGMA_CTA_GRADIENT_COLORS}
                  start={{ x: 0.5, y: 0 }}
                  end={{ x: 0.5, y: 1 }}
                  style={StyleSheet.absoluteFill}
                  pointerEvents="none"
                />
              )}
              <View style={styles.tabContentRow}>
                <Text
                  style={[
                    styles.tabPillText,
                    {
                      fontSize: responsive.tabs.pillFontSize - 0.5,
                      color: isActive
                        ? '#FFFFFF'
                        : colors.mutedForeground,
                    },
                    isActive ? styles.fontBold : styles.fontSemiBold,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  maxFontSizeMultiplier={1.15}
                >
                  {t.label}
                </Text>
                {isActive && count != null ? (
                  <View
                    style={[
                      styles.countBadgePill,
                      {
                        minWidth: responsive.tabs.pillBadgeMinSize - 1,
                        minHeight: responsive.tabs.pillBadgeMinSize - 1,
                        backgroundColor: '#EF4444',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.countTextPill,
                        { fontSize: responsive.tabs.pillBadgeFontSize - 0.5, color: '#FFFFFF' },
                      ]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.15}
                    >
                      {count}
                    </Text>
                  </View>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const listHeaderElement = useMemo(
    () => (
      <View>
        {/* Animated search spacer to shift content down seamlessly */}
        <Animated.View style={{ height: searchSpacerHeight }} />

        <View
          onLayout={(e) => {
            const h = Math.round(e.nativeEvent.layout.height);
            if (h > 0 && Math.abs(h - listHeaderHeight) > 4) {
              setListHeaderHeight(h);
            }
          }}
        >
          {/* Active filter chip */}
          {hasFilter && (
            <View style={[styles.filterBar, { backgroundColor: colors.primary + '15', borderColor: colors.primary + '30' }]}>
              <Icon name="filter" size={12} color={colors.primary} />
              <Text style={[styles.filterBarText, { color: colors.primary }]}>
                {filterChipLabel}
              </Text>
              <TouchableOpacity
                onPress={clearFilters}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                style={styles.filterBarCloseBtn}
                activeOpacity={0.7}
              >
                <Icon name="x" size={14} color={colors.primary} />
              </TouchableOpacity>
            </View>
          )}

          {/* Applications Overview Card */}
          <ApplicationsOverviewCard applications={searchFiltered} />

          {/* Check Allotment Button */}
          {FeatureFlags.ENABLE_AUTO_ALLOTMENT && (
            <PrimaryCTAButton
              onPress={() => router.push('/allotment-checker')}
              title="Check Allotment"
              icon={<Icon name="search" size={15} color="#FFFFFF" strokeWidth={2} />}
              style={{ marginTop: 12 }}
            />
          )}
        </View>
      </View>
    ),
    [
      searchSpacerHeight,
      listHeaderHeight,
      hasFilter,
      colors.primary,
      colors.primaryLight,
      colors.primaryForeground,
      filterChipLabel,
      searchFiltered,
      router,
    ]
  );

  const listEmptyElement = useMemo(
    () => (
      <View style={styles.empty}>
        <View style={[styles.emptyIcon, { backgroundColor: colors.surface }]}>
          <Icon name="inbox" size={28} color={colors.mutedForeground} />
        </View>
        <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
          No Applications
        </Text>
        <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
          {activeTab === 'Applied'
            ? 'Create applications from the Actions tab.'
            : `No ${activeTab} applications yet.`}
        </Text>
      </View>
    ),
    [activeTab, colors.foreground, colors.mutedForeground, colors.surface]
  );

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
                ? ['rgba(14, 17, 23, 0.96)', 'rgba(14, 17, 23, 0.88)', 'rgba(14, 17, 23, 0.35)']
                : ['rgba(248, 249, 250, 0.96)', 'rgba(248, 249, 250, 0.88)', 'rgba(248, 249, 250, 0.35)']
            }
            locations={[0, 0.75, 1]}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        <View
          onLayout={(e) => {
            const h = Math.ceil(e.nativeEvent.layout.height);
            if (!showSearch && h > 0 && Math.abs(h - measuredHeaderHeight) > 1) {
              setMeasuredHeaderHeight(h);
            }
          }}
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
              Applications
            </Text>
          </View>
          <View style={[styles.headerActions, { gap: responsive.header.actionGap }]}>
            <IconButton
              name={showSearch ? 'x' : 'search'}
              variant={showSearch ? 'primary' : 'surface'}
              size="md"
              onPress={toggleSearch}
            />
            <IconButton
              name="sliders"
              variant={hasFilter ? 'primary' : 'surface'}
              size="md"
              onPress={() => setShowFilter(true)}
            />
          </View>
        </View>

        {/* Expandable Search Input */}
        <Animated.View
          style={[
            styles.searchBar,
            {
              height: searchBarHeight,
              opacity: searchBarOpacity,
              backgroundColor: 'transparent',
            },
          ]}
          pointerEvents={showSearch ? 'auto' : 'none'}
        >
          <View style={[styles.searchInner, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Icon name="search" size={16} color={colors.mutedForeground} />
            <TextInput
              ref={searchRef}
              style={[styles.searchInput, { color: colors.foreground }]}
              placeholder="Search applications..."
              placeholderTextColor={colors.mutedForeground}
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoCorrect={false}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={10}>
                <Icon name="x-circle" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
            )}
          </View>
        </Animated.View>
      </View>

      {/* Sticky Blurred Tab Pills Bar (GPU-accelerated smooth fade when scrolled past) */}
      <Animated.View
        style={[
          styles.floatingStickyTabsBar,
          {
            top: stickyTabsTop,
          },
        ]}
        pointerEvents={isStickyActive ? 'box-none' : 'none'}
      >
        <Animated.View
          style={{ opacity: stickyTabsOpacity }}
          pointerEvents={isStickyActive ? 'box-none' : 'none'}
        >
          <BlurView
            intensity={Platform.OS === 'ios' ? 90 : 75}
            tint={isDark ? 'dark' : 'light'}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          <LinearGradient
            colors={
              isDark
                ? ['rgba(14, 17, 23, 0.88)', 'rgba(14, 17, 23, 0.40)']
                : ['rgba(248, 249, 250, 0.88)', 'rgba(248, 249, 250, 0.40)']
            }
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          {renderTabPills()}
        </Animated.View>
      </Animated.View>

      {/* Main Content Area */}
      {isLoading && applications.length === 0 ? (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            paddingTop: topPad + responsive.header.minHeight + 12,
            paddingBottom: insets.bottom + responsive.nav.capsuleHeight + 32,
          }}
          showsVerticalScrollIndicator={false}
        >
          <ApplicationsSkeleton />
        </ScrollView>
      ) : (
        /* SectionList with Smooth Blurred Stickiness */
        <AnimatedSectionList
          style={{ flex: 1 }}
          sections={[{ title: 'Applications', data: filtered }]}
          keyExtractor={keyExtractor}
          stickySectionHeadersEnabled={false}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={5}
          removeClippedSubviews={Platform.OS !== 'web'}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          {
            useNativeDriver: true,
            listener: (e: any) => {
              const y = e?.nativeEvent?.contentOffset?.y ?? 0;
              const threshold = Math.max(0, listHeaderHeight - 8);
              const active = y >= threshold;
              setIsStickyActive((prev) => (prev !== active ? active : prev));
            },
          }
        )}
        scrollEventThrottle={16}
        contentContainerStyle={{
          paddingTop: topPad + responsive.header.minHeight + 6,
          paddingBottom: insets.bottom + (isSelectionMode ? 170 : responsive.nav.capsuleHeight + 32),
        }}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={handleRefresh}
            tintColor={colors.primary}
            progressViewOffset={topPad + (showSearch ? responsive.header.minHeight + 54 : responsive.header.minHeight)}
          />
        }
        ListHeaderComponent={listHeaderElement}
        renderSectionHeader={() => (
          <View style={{ backgroundColor: 'transparent' }}>
            <Animated.View style={{ opacity: inListTabsOpacity }}>
              {renderTabPills()}
            </Animated.View>

            {/* Count + sort-order row */}
            <View style={styles.listHeader}>
              <Text style={[styles.listCount, { color: colors.mutedForeground }]}>
                {filtered.length} {filtered.length === 1 ? 'application' : 'applications'}
              </Text>
              <Text style={[styles.sortOrderLabel, { color: colors.mutedForeground }]}>
                {sortOrder === 'newest' ? '↓ Newest first' : '↑ Oldest first'}
              </Text>
            </View>
          </View>
        )}
        renderItem={renderItem}
        ListEmptyComponent={listEmptyElement}
      />
      )}

      {/* Floating Action Bar (White Surface, Topmost Layer Above Menu) */}
      {isSelectionMode && (
        <View
          style={[
            styles.floatingBulkContainer,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              bottom: Platform.OS === 'web' ? 30 : Math.max(insets.bottom + 76, 92),
            },
          ]}
        >
          {/* Top Info Row */}
          <View style={styles.floatingBulkHeaderRow}>
            <View style={[styles.selectedBadgePill, { backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : '#F1F5F9' }]}>
              <Text style={[styles.selectedCountText, { color: isDark ? '#FFFFFF' : '#0F172A' }]}>
                {selectedAppIds.length} Selected
              </Text>
            </View>

            <TouchableOpacity onPress={handleSelectAll} hitSlop={8}>
              <Text style={[styles.deselectAllText, { color: isDark ? '#94A3B8' : '#64748B' }]}>
                {selectedAppIds.length === filtered.length ? 'Deselect All' : 'Select All'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* 4 Action Buttons Row */}
          <View style={styles.floating4ButtonsRow}>
            {activeTab === 'Allotted' ? (
              <>
                {/* 1. Holding */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Holding')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#059669' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="briefcase" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Holding</Text>
                </TouchableOpacity>

                {/* 2. Sold */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Sold')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#2563EB' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="dollar-sign" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Sold</Text>
                </TouchableOpacity>

                {/* 3. Not Allotted */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Not Allotted')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#DC2626' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="x" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Not Allotted</Text>
                </TouchableOpacity>

                {/* 4. Cancelled */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Cancelled')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#475569' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="slash" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Cancelled</Text>
                </TouchableOpacity>
              </>
            ) : activeTab === 'Holding' ? (
              <>
                {/* 1. Sold */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Sold')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#2563EB' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="dollar-sign" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Sold</Text>
                </TouchableOpacity>

                {/* 2. Allotted */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Allotted')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#16A34A' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="check" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Allotted</Text>
                </TouchableOpacity>

                {/* 3. Not Allotted */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Not Allotted')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#DC2626' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="x" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Not Allotted</Text>
                </TouchableOpacity>

                {/* 4. Cancelled */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Cancelled')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#475569' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="slash" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Cancelled</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                {/* 1. Allotted */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Allotted')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#16A34A' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="check" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Allotted</Text>
                </TouchableOpacity>

                {/* 3. Not Allotted */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Not Allotted')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#DC2626' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="x" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Not Allotted</Text>
                </TouchableOpacity>

                {/* 4. Cancelled */}
                <TouchableOpacity
                  onPress={() => handleBulkStatusUpdate('Cancelled')}
                  disabled={bulkActionLoading || selectedAppIds.length === 0}
                  style={[
                    styles.bulk4Btn,
                    { backgroundColor: '#475569' },
                    selectedAppIds.length === 0 && { opacity: 0.5 },
                  ]}
                >
                  <Icon name="slash" size={13} color="#FFFFFF" />
                  <Text style={styles.bulk4BtnText}>Cancelled</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      )}

      <UpdateApplicationModal application={selectedApp} onClose={() => setSelectedApp(null)} />
      <FilterSheet
        visible={showFilter}
        filterUserIds={filterUserIds}
        filterBrokers={filterBrokers}
        filterYear={filterYear}
        filterIpoNames={filterIpoNames}
        filterBankNames={filterBankNames}
        onFilterChange={(uids, brokers, year, ipos, banks) => {
          setFilterUserIds(uids);
          setFilterBrokers(brokers);
          setFilterYear(year);
          setFilterIpoNames(ipos);
          setFilterBankNames(banks || []);
        }}
        onClose={() => setShowFilter(false)}
      />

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
  floatingHeaderContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 110,
    overflow: 'hidden',
  },
  floatingStickyTabsBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 105,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    minHeight: 48,
    paddingVertical: 4,
  },
  headerEyebrow: { fontSize: 11, fontFamily: 'GoogleSansFlex_600SemiBold', letterSpacing: 1.2, textTransform: 'uppercase', marginBottom: 2 },
  headerTitle: { fontSize: 28, fontFamily: 'GoogleSansFlex_700Bold', letterSpacing: -0.7, lineHeight: 33 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  searchBar: {
    borderBottomWidth: 0,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    overflow: 'hidden',
  },
  searchInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 42,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_400Regular',
    padding: 0,
  },
  filterBar: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    marginHorizontal: 16, marginTop: 10, marginBottom: 2,
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, borderWidth: 1,
  },
  filterBarText: { flex: 1, fontSize: 13, fontFamily: 'GoogleSansFlex_600SemiBold' },
  filterBarCloseBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    width: '100%',
  },
  sortByBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 9,
    borderRadius: 9999,
    borderWidth: 1,
  },
  tabDivider: {
    width: 1,
    height: 22,
    marginRight: 9,
    borderRadius: 1,
  },
  tabPillsTrack: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
    borderRadius: 18,
    borderWidth: 1,
    padding: 2.5,
    gap: 1.5,
    overflow: 'hidden',
  },
  tabPill: {
    minHeight: 26,
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  tabPillActive: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.12,
    shadowRadius: 2,
    elevation: 2,
  },
  tabPillText: {
    fontSize: 10.5,
    letterSpacing: 0,
    textAlign: 'center',
    flexShrink: 1,
  },
  tabContentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2.5,
    maxWidth: '100%',
  },
  countBadgePill: {
    minWidth: 15,
    minHeight: 15,
    paddingHorizontal: 3.5,
    paddingVertical: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  countTextPill: {
    fontSize: 8.5,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  fontBold: {
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  fontSemiBold: {
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    minHeight: 28,
    paddingVertical: 5,
  },
  listCount: { fontSize: 12, fontFamily: 'GoogleSansFlex_500Medium' },
  sortOrderLabel: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  empty: { alignItems: 'center', paddingVertical: 56, paddingHorizontal: 36 },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  emptyTitle: { fontSize: 17, fontFamily: 'GoogleSansFlex_700Bold', letterSpacing: -0.3, marginBottom: 8 },
  emptyText: { fontSize: 14, fontFamily: 'GoogleSansFlex_400Regular', textAlign: 'center', lineHeight: 22 },

  // ── Floating Action Bar ──
  floatingBulkContainer: {
    position: 'absolute',
    left: 14,
    right: 14,
    borderRadius: 24,
    padding: 14,
    gap: 12,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 20,
    zIndex: 9999,
  },
  floatingBulkHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  selectedBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
  },
  selectedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#0EA5E9',
  },
  selectedCountText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  deselectAllText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  floating4ButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bulk4Btn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 10,
    borderRadius: 14,
  },
  bulk4BtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  checkAllotmentBtn: {
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkAllotmentBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
});

export default function ApplicationsScreen() {
  return <ApplicationsScreenContent />;
}
