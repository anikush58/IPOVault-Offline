import React, { useCallback, useMemo, useState, useRef } from 'react';
import {
  Animated,
  FlatList,
  Keyboard,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useSwipeGesture } from '@/hooks/useSwipeGesture';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useDB, type ApplicationWithDetails } from '@/context/DBContext';
import { Tabs } from '@/components/ui/Tabs';
import { Icon } from '@/components/ui/Icon';
import { IconButton } from '@/components/ui/IconButton';
import { calculateAppTaxAndNet } from '@/utils/calculations';
import { formatCurrency } from '@/utils/formatters';

type TabKey = 'user' | 'ipo';

const AnimatedFlatList = Animated.createAnimatedComponent(FlatList as any);

type LeaderEntry = {
  id: string;
  name: string;
  netProfit: number;
  soldCount: number;
};

function computeRankings(
  applications: ApplicationWithDetails[],
  by: TabKey,
): LeaderEntry[] {
  const map: Record<string, { name: string; netProfit: number; soldCount: number }> = {};

  for (const a of applications) {
    if (a.status !== 'Sold' && a.status !== 'Holding') continue;
    const key = by === 'user' ? String(a.user_id) : String(a.ipo_id);
    const name = by === 'user' ? a.user_name : (a.ipo_name ?? 'Unknown');
    if (!map[key]) map[key] = { name, netProfit: 0, soldCount: 0 };
    const { netPL } = calculateAppTaxAndNet(a);
    map[key].netProfit += netPL;
    map[key].soldCount += 1;
  }

  return Object.entries(map)
    .map(([id, d]) => ({ id, ...d }))
    .sort((a, b) => b.netProfit - a.netProfit);
}

function RankBadge({
  rank,
  isDark,
  colors,
}: {
  rank: number;
  isDark: boolean;
  colors: ReturnType<typeof useColors>;
}) {
  if (rank === 1) {
    return (
      <View
        style={[
          badge.pill,
          { backgroundColor: isDark ? 'rgba(251, 191, 36, 0.16)' : '#FEF3C7' },
        ]}
      >
        <Text style={[badge.pillText, { color: isDark ? '#FBBF24' : '#B45309' }]}>1</Text>
      </View>
    );
  }
  if (rank === 2) {
    return (
      <View
        style={[
          badge.pill,
          { backgroundColor: isDark ? 'rgba(148, 163, 184, 0.16)' : '#F1F5F9' },
        ]}
      >
        <Text style={[badge.pillText, { color: isDark ? '#CBD5E1' : '#475569' }]}>2</Text>
      </View>
    );
  }
  if (rank === 3) {
    return (
      <View
        style={[
          badge.pill,
          { backgroundColor: isDark ? 'rgba(234, 88, 12, 0.16)' : '#FFEDD5' },
        ]}
      >
        <Text style={[badge.pillText, { color: isDark ? '#FB923C' : '#C2410C' }]}>3</Text>
      </View>
    );
  }
  return (
    <View style={badge.numWrap}>
      <Text style={[badge.numText, { color: colors.mutedForeground }]}>{rank}</Text>
    </View>
  );
}

const badge = StyleSheet.create({
  pill: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    fontVariant: ['tabular-nums'],
  },
  numWrap: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    fontVariant: ['tabular-nums'],
  },
});

function LeaderboardScreenContent() {
  const colors = useColors();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: TabKey; q?: string }>();
  const insets = useSafeAreaInsets();
  const { applications, isLoading, refresh } = useDB();

  const [activeTab, setActiveTab] = useState<TabKey>(
    params.tab === 'ipo' ? 'ipo' : 'user',
  );
  const [showSearch, setShowSearch] = useState(!!params.q);
  const [searchQuery, setSearchQuery] = useState(params.q || '');
  const searchAnim = useRef(new Animated.Value(params.q ? 1 : 0)).current;
  const searchRef = useRef<TextInput>(null);

  const scrollY = useRef(new Animated.Value(0)).current;
  const headerBlurOpacity = scrollY.interpolate({
    inputRange: [0, 24],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const topPad = Platform.OS === 'web' ? 20 : insets.top;

  const userRankings = useMemo(
    () => computeRankings(applications, 'user'),
    [applications],
  );
  const ipoRankings = useMemo(
    () => computeRankings(applications, 'ipo'),
    [applications],
  );

  const tabsConfig = [
    { key: 'user', label: 'By User', count: userRankings.length },
    { key: 'ipo', label: 'By IPO', count: ipoRankings.length },
  ];

  const currentRankings = activeTab === 'user' ? userRankings : ipoRankings;

  const filteredRankings = useMemo(() => {
    if (!searchQuery.trim()) return currentRankings;
    const q = searchQuery.toLowerCase().trim();
    return currentRankings.filter((item) =>
      item.name.toLowerCase().includes(q),
    );
  }, [currentRankings, searchQuery]);

  const tabKeys: TabKey[] = useMemo(() => ['user', 'ipo'], []);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const handleTabChange = useCallback((nextTab: TabKey) => {
    if (nextTab === activeTabRef.current) return;
    try {
      Haptics.selectionAsync();
    } catch {}
    setActiveTab(nextTab);
  }, []);

  const swipeHandlers = useSwipeGesture({
    onSwipeLeft: useCallback(() => {
      const currentIdx = tabKeys.indexOf(activeTabRef.current);
      if (currentIdx < tabKeys.length - 1) {
        handleTabChange(tabKeys[currentIdx + 1]);
      }
    }, [handleTabChange, tabKeys]),
    onSwipeRight: useCallback(() => {
      const currentIdx = tabKeys.indexOf(activeTabRef.current);
      if (currentIdx > 0) {
        handleTabChange(tabKeys[currentIdx - 1]);
      }
    }, [handleTabChange, tabKeys]),
  });

  const toggleSearch = () => {
    if (showSearch) {
      Keyboard.dismiss();
      searchRef.current?.blur();
      Animated.timing(searchAnim, {
        toValue: 0,
        duration: 180,
        useNativeDriver: false,
      }).start(() => {
        setShowSearch(false);
        setSearchQuery('');
      });
    } else {
      setShowSearch(true);
      Animated.timing(searchAnim, {
        toValue: 1,
        duration: 200,
        useNativeDriver: false,
      }).start();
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
    outputRange: [0, 46],
  });

  const searchBarOpacity = searchAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
  });

  const tabPaddingTop = searchAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [12, 4],
  });

  const renderItem = ({ item, index }: { item: LeaderEntry; index: number }) => {
    const isProfit = item.netProfit >= 0;
    const rank = index + 1;
    const isFirst = index === 0;
    const isLast = index === filteredRankings.length - 1;

    return (
      <View
        style={[
          styles.rowItem,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
          },
          isFirst && styles.rowFirst,
          isLast && styles.rowLast,
          !isLast && {
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.border,
          },
        ]}
      >
        <RankBadge rank={rank} isDark={isDark} colors={colors} />
        <View style={styles.rowInfo}>
          <Text
            style={[styles.rowName, { color: colors.foreground }]}
            numberOfLines={1}
          >
            {item.name}
          </Text>
          <Text style={[styles.rowSub, { color: colors.mutedForeground }]}>
            {item.soldCount} {item.soldCount === 1 ? 'sale' : 'sales'}
          </Text>
        </View>
        <Text
          style={[
            styles.rowProfit,
            { color: isProfit ? colors.positive : colors.negative },
          ]}
        >
          {isProfit ? '+' : ''}{formatCurrency(item.netProfit)}
        </Text>
      </View>
    );
  };

  return (
    <View
      style={[styles.container, { backgroundColor: colors.background }]}
      {...swipeHandlers}
    >
      {/* Floating Blurred Header */}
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

        <View style={styles.header}>
          <IconButton
            name="chevron-left"
            variant="surface"
            size="md"
            onPress={() => router.back()}
          />

          <View style={styles.headerCenter}>
            <Text style={[styles.headerTitle, { color: colors.foreground }]}>Leaderboard</Text>
          </View>

          <IconButton
            name={showSearch ? 'x' : 'search'}
            variant={showSearch || searchQuery.length > 0 ? 'primary' : 'surface'}
            size="md"
            onPress={toggleSearch}
          />
        </View>

        {/* Expandable Search Input */}
        <Animated.View
          style={[
            styles.searchBarWrap,
            { height: searchBarHeight, opacity: searchBarOpacity },
          ]}
        >
          <View style={[styles.searchBar, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Icon name="search" size={16} color={colors.mutedForeground} />
            <TextInput
              ref={searchRef}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={`Search ${activeTab === 'user' ? 'users' : 'IPOs'}...`}
              placeholderTextColor={colors.mutedForeground}
              style={[styles.searchInput, { color: colors.foreground }]}
              clearButtonMode="while-editing"
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={10}>
                <Icon name="x-circle" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
            )}
          </View>
        </Animated.View>

        {/* Pill Control */}
        <Animated.View style={[styles.tabBarWrap, { paddingTop: tabPaddingTop }]}>
          <Tabs
            variant="pills"
            height={36}
            tabs={tabsConfig}
            activeTab={activeTab}
            onChange={(key) => handleTabChange(key as TabKey)}
          />
        </Animated.View>
      </View>

      {/* Ranked List */}
      <AnimatedFlatList
        data={filteredRankings}
        keyExtractor={(item: any) => item.id}
        renderItem={renderItem}
        contentContainerStyle={[
          styles.listContent,
          { paddingTop: topPad + (showSearch ? 162 : 122), paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true }
        )}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={refresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
            progressViewOffset={topPad + (showSearch ? 158 : 118)}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Text style={[styles.emptyTitle, { color: colors.foreground }]}>No rankings available</Text>
            <Text style={[styles.emptySub, { color: colors.mutedForeground }]}>
              Rankings appear once applications are marked as Holding or Sold.
            </Text>
          </View>
        }
      />
    </View>
  );
}

export default function LeaderboardScreen() {
  const { canViewAdvancedAnalytics } = useEntitlements();
  const router = useRouter();

  React.useEffect(() => {
    if (!canViewAdvancedAnalytics) {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/(tabs)');
      }
    }
  }, [canViewAdvancedAnalytics, router]);

  if (!canViewAdvancedAnalytics) {
    return null;
  }

  return <LeaderboardScreenContent />;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  floatingHeaderContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    height: 56,
    position: 'relative',
  },
  headerCenter: { alignItems: 'center' },
  headerTitle: {
    fontSize: 18,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.3,
  },
  searchBarWrap: {
    overflow: 'hidden',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_500Medium',
    padding: 0,
    includeFontPadding: false,
  },
  tabBarWrap: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 6,
  },
  listContent: {
    paddingHorizontal: 16,
  },
  rowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderLeftWidth: 1,
    borderRightWidth: 1,
  },
  rowFirst: {
    borderTopWidth: 1,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  rowLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
  },
  rowInfo: { flex: 1, minWidth: 0 },
  rowName: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.1,
  },
  rowSub: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 1,
  },
  rowProfit: {
    fontSize: 14.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 15.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  emptySub: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_400Regular',
    textAlign: 'center',
    lineHeight: 18,
  },
});
