/**
 * AdBannerSlot
 *
 * Adaptive anchored banner ad slot strictly displayed for Free users
 * on read-only screens (IPO Hub & IPO Detail).
 *
 * POLICY & UX GUARANTEES:
 * - Completely collapsed (0px height) for Pro users.
 * - Completely collapsed on load errors or no-fill (no empty boxes or layout jumps).
 * - Never displayed on forms, modals, or paywalls.
 * - Includes a clean, subtle "Go Ad-Free" shortcut to Pro upgrade.
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  StyleProp,
  ViewStyle,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { useAdContext } from '@/context/AdContext';
import { useEntitlements } from '@/hooks/useEntitlements';
import {
  getBannerAdUnitId,
  isAdConfigurationValid,
  buildSanitizedAdRequestOptions,
} from '@/services/ads/adConfig';
import { adInitializationService } from '@/services/ads/adInitializationService';

export interface AdBannerSlotProps {
  placement: 'ipo_hub' | 'ipo_detail';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export const AdBannerSlot: React.FC<AdBannerSlotProps> = ({
  placement,
  style,
  testID = 'ad-banner-slot',
}) => {
  const { adsEnabled, canRequestAds } = useAdContext();
  const { isPro, limits } = useEntitlements();
  const colors = useColors();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const router = useRouter();

  const [hasError, setHasError] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  // 1. Pro users, consent denial, or ad load failures collapse cleanly to 0px
  if (isPro || !limits.adsEnabled || !adsEnabled || !canRequestAds || hasError) {
    return null;
  }

  const handleGoAdFreePress = () => {
    router.push('/pro-details');
  };

  const isNativeSupported =
    Platform.OS !== 'web' && adInitializationService.isNativeAdMobSupported();

  // 2. Native AdMob execution
  if (isNativeSupported) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { BannerAd, BannerAdSize } = require('react-native-google-mobile-ads');
      const adUnitId = getBannerAdUnitId();

      if (!isAdConfigurationValid(adUnitId)) {
        return null;
      }

      const requestOptions = buildSanitizedAdRequestOptions();

      return (
        <View
          testID={testID}
          style={[
            styles.container,
            {
              paddingVertical: isLoaded ? 4 : 0,
              backgroundColor: isLoaded
                ? isDark
                  ? 'rgba(255,255,255,0.02)'
                  : 'rgba(0,0,0,0.02)'
                : 'transparent',
              borderColor: isLoaded ? colors.border : 'transparent',
            },
            style,
          ]}
        >
          {isLoaded && (
            <View style={styles.headerRow}>
              <View style={[styles.adBadge, { borderColor: colors.border }]}>
                <Text style={[styles.adBadgeText, { color: colors.mutedForeground }]}>AD</Text>
              </View>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={handleGoAdFreePress}
                style={styles.goAdFreeBtn}
              >
                <Feather name="zap" size={11} color={colors.primary} style={{ marginRight: 3 }} />
                <Text style={[styles.goAdFreeText, { color: colors.primary }]}>Go Ad-Free</Text>
              </TouchableOpacity>
            </View>
          )}

          <BannerAd
            unitId={adUnitId}
            size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
            requestOptions={requestOptions}
            onAdLoaded={() => setIsLoaded(true)}
            onAdFailedToLoad={(err: any) => {
              if (__DEV__) {
                console.log(`[AdBannerSlot:${placement}] Failed to load banner, collapsing:`, err);
              }
              setHasError(true);
            }}
          />
        </View>
      );
    } catch {
      // Fallback if native module encounters any issue
    }
  }

  // 3. Dev / Expo Go mock banner
  if (__DEV__) {
    return (
      <View
        testID={testID}
        style={[
          styles.container,
          styles.devContainer,
          {
            backgroundColor: isDark ? '#161922' : '#F8FAFC',
            borderColor: isDark ? '#2D3748' : '#E2E8F0',
          },
          style,
        ]}
      >
        <View style={styles.headerRow}>
          <View style={[styles.adBadge, { backgroundColor: isDark ? '#374151' : '#E2E8F0' }]}>
            <Text style={[styles.adBadgeText, { color: isDark ? '#F9FAFB' : '#1F2937' }]}>AD</Text>
          </View>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={handleGoAdFreePress}
            style={styles.goAdFreeBtn}
          >
            <Feather name="zap" size={11} color={colors.primary} style={{ marginRight: 3 }} />
            <Text style={[styles.goAdFreeText, { color: colors.primary }]}>Go Ad-Free</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.devBody}>
          <Text style={[styles.devTitle, { color: colors.foreground }]}>
            Google AdMob Adaptive Banner ({placement})
          </Text>
          <Text style={[styles.devSub, { color: colors.mutedForeground }]}>
            Collapses to 0px for Pro subscribers. Real Google test ads serve in standalone builds.
          </Text>
        </View>
      </View>
    );
  }

  return null;
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    paddingVertical: 4,
  },
  headerRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    marginBottom: 4,
  },
  adBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
  },
  adBadgeText: {
    fontSize: 9,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.5,
  },
  goAdFreeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  goAdFreeText: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  devContainer: {
    paddingVertical: 10,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 8,
    marginVertical: 6,
  },
  devBody: {
    alignItems: 'center',
    paddingHorizontal: 12,
    marginTop: 2,
  },
  devTitle: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    marginBottom: 2,
  },
  devSub: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_400Regular',
    textAlign: 'center',
  },
});
