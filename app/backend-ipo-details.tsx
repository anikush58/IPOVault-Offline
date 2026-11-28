import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { backendIpoApiService, normalizeBackendIpo } from '@/services/ipo/BackendIpoApiService';
import { BackendIpo } from '@/types/backend-ipo';
import { backendSyncEmitter } from '@/services/ipo/BackendSyncEmitter';
import { IPODetailsLayout } from '@/components/ipo/IPODetailsLayout';
import { IPODetailsSkeleton } from '@/components/ipo/IPOSkeleton';

export default function BackendIpoDetailsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string; item?: string }>();
  const topPad = Platform.OS === 'web' ? 20 : insets.top;

  const getInitialCachedIpo = React.useCallback((id?: string, rawItem?: string): BackendIpo | null => {
    const cachedFull = backendIpoApiService.getCachedBackendIpoDetail(id);
    if (cachedFull) return cachedFull;

    if (rawItem) {
      try {
        return normalizeBackendIpo(JSON.parse(rawItem));
      } catch {
        // Ignore malformed param payload
      }
    }

    if (id) {
      const fromList = backendIpoApiService
        .getCachedIpos()
        ?.find((item) => item.id === id || item.symbol === id);
      if (fromList) return normalizeBackendIpo(fromList);
    }

    return null;
  }, []);

  const [ipo, setIpo] = useState<BackendIpo | null>(() =>
    getInitialCachedIpo(params.id, params.item)
  );
  const [loading, setLoading] = useState(() => !getInitialCachedIpo(params.id, params.item) && !!params.id);
  const [refreshing, setRefreshing] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  const ipoRef = React.useRef<BackendIpo | null>(ipo);
  ipoRef.current = ipo;

  const fetchDetail = React.useCallback(async (forceRefresh = false) => {
    if (!params.id) return;
    try {
      const res = await backendIpoApiService.getBackendIpoDetailConditional(params.id, {
        forceRefresh,
      });
      if (!res.notModified && res.hasChanges && res.item) {
        setIpo(res.item);
      } else if (!ipoRef.current && res.item) {
        setIpo(res.item);
      }
    } catch (e) {
      console.warn('Failed to fetch backend IPO detail', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [params.id]);

  // Keep synchronous cache hydration if route params change without unmounting
  useEffect(() => {
    const cached = getInitialCachedIpo(params.id, params.item);
    if (cached) {
      setIpo(cached);
      setLoading(false);
    } else if (params.id) {
      setLoading(true);
    }
  }, [params.id, params.item, getInitialCachedIpo]);

  useFocusEffect(
    React.useCallback(() => {
      fetchDetail(false);
    }, [fetchDetail])
  );

  useEffect(() => {
    const timer = setInterval(() => {
      fetchDetail(false);
    }, 15000);

    const unsubscribe = backendSyncEmitter.subscribe((event) => {
      if (event === 'applications') return;
      fetchDetail(false);
    });

    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [fetchDetail]);

  const handleRefresh = React.useCallback(() => {
    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
    setRefreshing(true);
    fetchDetail(true);
  }, [fetchDetail]);

  const handleShare = () => {
    if (!ipo) return;
    const name = ipo.company?.displayName || ipo.companyName || ipo.symbol;
    const price = ipo.priceBandHigh || ipo.priceBandLow ? `₹${ipo.priceBandLow || ipo.priceBandHigh} – ${ipo.priceBandHigh || ipo.priceBandLow}` : '';
    const gmp = ipo.currentGmp?.gmpAmount != null ? `₹${ipo.currentGmp.gmpAmount} (${ipo.currentGmp.gmpPercentage || 0}%)` : '';
    const shareText = `Check out ${name} IPO on IPOVault!${price ? `\nPrice Band: ${price}` : ''}${gmp ? `\nEst. GMP: ${gmp}` : ''}\nTrack live on IPOVault.`;
    Share.share({ message: shareText }).catch(() => {});
  };

  const handleToggleFavorite = () => {
    setIsFavorite((prev) => !prev);
    try { Haptics.selectionAsync(); } catch {}
  };

  if (loading) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { paddingTop: topPad + 6, backgroundColor: colors.background }]}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={[styles.headerCircleBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Feather name="arrow-left" size={19} color={colors.foreground} />
          </TouchableOpacity>
        </View>
        <IPODetailsSkeleton />
      </View>
    );
  }

  if (!ipo) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { paddingTop: topPad + 6, backgroundColor: colors.background }]}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={[styles.headerCircleBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Feather name="arrow-left" size={19} color={colors.foreground} />
          </TouchableOpacity>
        </View>
        <View style={styles.centerContainer}>
          <Feather name="alert-circle" size={40} color={colors.destructive} />
          <Text style={[styles.errorTitle, { color: colors.foreground, marginTop: 12 }]}>
            IPO Not Found
          </Text>
          <Text style={[styles.errorSubtitle, { color: colors.mutedForeground }]}>
            Unable to load the requested IPO details.
          </Text>
          <TouchableOpacity
            onPress={() => router.back()}
            style={[styles.backBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Text style={[styles.backBtnText, { color: colors.foreground }]}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <IPODetailsLayout
      ipo={ipo}
      onShare={handleShare}
      onRefresh={handleRefresh}
      refreshing={refreshing}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  headerCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  loadingText: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  errorTitle: {
    fontSize: 17,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  errorSubtitle: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 4,
    textAlign: 'center',
  },
  backBtn: {
    marginTop: 18,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  backBtnText: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
});
