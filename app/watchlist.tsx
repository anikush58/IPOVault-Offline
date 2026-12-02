import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';
import { useColors } from '@/hooks/useColors';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { IconButton } from '@/components/ui/IconButton';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { IPORepository } from '@/services/ipo/ipoRepository';
import { IPOMasterRecord } from '@/services/ipo/types';
import { IPOCard } from '@/components/ipo/IPOCard';
import { IPOEmptyState } from '@/components/ipo/IPOEmptyState';
import { WatchlistSkeleton } from '@/components/watchlist/WatchlistSkeleton';

export default function WatchlistScreen() {
  const colors = useColors();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();

  const repo = useMemo(() => new IPORepository(db), [db]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [watchlist, setWatchlist] = useState<IPOMasterRecord[]>([]);

  const loadWatchlist = useCallback(async () => {
    try {
      const [up, op, cl, li] = await Promise.all([
        repo.getUpcoming(),
        repo.getOpen(),
        repo.getClosed(),
        repo.getListed(),
      ]);
      const map = new Map<string, IPOMasterRecord>();
      [...op, ...up, ...cl, ...li].forEach((r) => {
        if (r.is_favorite === 1) {
          map.set(r.id, r);
        }
      });
      setWatchlist(Array.from(map.values()));
    } catch (err) {
      if (__DEV__) console.warn('[WatchlistScreen] Failed to load watchlist', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [repo]);

  useEffect(() => {
    loadWatchlist();
  }, [loadWatchlist]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    loadWatchlist();
  }, [loadWatchlist]);

  const handleToggleFavorite = useCallback(
    async (id: string, isFav: boolean) => {
      Haptics.selectionAsync();
      await repo.toggleFavorite(id, isFav);
      if (!isFav) {
        setWatchlist((prev) => prev.filter((item) => item.id !== id));
      } else {
        loadWatchlist();
      }
    },
    [repo, loadWatchlist]
  );

  const handleCardPress = useCallback(
    (ipo: IPOMasterRecord) => {
      Haptics.selectionAsync();
      router.push({
        pathname: '/ipo-details',
        params: { id: ipo.id },
      });
    },
    [router]
  );

  // Group metrics for editorial header card
  const metrics = useMemo(() => {
    const openCount = watchlist.filter((r) => r.status?.toLowerCase() === 'open' || r.status?.toLowerCase() === 'active').length;
    const upcomingCount = watchlist.filter((r) => r.open_date && r.open_date >= new Date().toISOString().split('T')[0] && r.status?.toLowerCase() !== 'open').length;
    return { openCount, upcomingCount };
  }, [watchlist]);

  const renderItem = useCallback(
    ({ item }: { item: IPOMasterRecord }) => (
      <IPOCard ipo={item} onPress={handleCardPress} onToggleFavorite={handleToggleFavorite} />
    ),
    [handleCardPress, handleToggleFavorite]
  );

  const topPad = Platform.OS === 'web' ? 20 : insets.top;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* ── Floating Blurred Standardized Header ── */}
      <ScreenHeader
        title="Watchlist"
        showBack
        centerTitle
      />

      {loading ? (
        <View style={{ paddingTop: topPad + 60 }}>
          <WatchlistSkeleton />
        </View>
      ) : (
        <FlatList
          data={watchlist}
          renderItem={renderItem}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.listPadding,
            {
              paddingTop: topPad + 60 + 12,
              paddingBottom: Math.max(insets.bottom + 110, 135),
            },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
              progressViewOffset={topPad + 60}
            />
          }
          ListHeaderComponent={
            watchlist.length > 0 ? (
              <Text style={[styles.summaryStripText, { color: colors.mutedForeground }]}>
                {watchlist.length} saved · {metrics.openCount} open · {metrics.upcomingCount} upcoming
              </Text>
            ) : null
          }
          ListEmptyComponent={
            <IPOEmptyState
              type="favorites"
              actionText="Explore IPO Hub"
              onAction={() => router.push('/ipos' as any)}
            />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontFamily: 'GoogleSansFlex_700Bold',
    flex: 1,
    textAlign: 'center',
    marginHorizontal: 12,
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  listPadding: {
    paddingVertical: 16,
    paddingBottom: 40,
  },
  summaryStripText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_500Medium',
    paddingHorizontal: 18,
    marginBottom: 10,
  },
});
