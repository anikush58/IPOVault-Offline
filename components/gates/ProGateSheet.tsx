/**
 * Contextual Pro Gate Bottom Sheet
 *
 * Reusable bottom sheet presented when a non-Pro user reaches a soft cap
 * or attempts to access a Pro-only feature.
 */

import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { ScoopedBottomSheet } from '@/components/ui/ScoopedBottomSheet';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import {
  GatedFeature,
  GATED_FEATURE_CONFIGS,
  GatedFeatureMeta,
} from '@/config/entitlements';
import { adManager } from '@/services/ads/adManager';
import { useAppExperience } from '@/context/AppExperienceContext';
import { Linking } from 'react-native';

interface ProGateSheetProps {
  visible: boolean;
  feature: GatedFeature | null;
  onClose: () => void;
  onRewardedSuccess?: () => void;
  statusMessage?: string | null;
}

export const ProGateSheet: React.FC<ProGateSheetProps> = ({
  visible,
  feature,
  onClose,
  onRewardedSuccess,
  statusMessage,
}) => {
  const colors = useColors();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const router = useRouter();

  const { remoteLimits } = useAppExperience();
  const [isLoadingAd, setIsLoadingAd] = useState(false);
  const [adFeedback, setAdFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setIsLoadingAd(false);
      setAdFeedback(null);
    }
  }, [visible]);

  if (!feature) {
    return null;
  }

  const meta: GatedFeatureMeta = GATED_FEATURE_CONFIGS[feature] || {
    feature,
    title: 'IPOVault Pro Required',
    description: 'Upgrade to IPOVault Pro for unlimited family PANs, tracked IPOs, and 1-tap bulk allotment checks.',
    ctaText: 'Upgrade to Pro',
    allowRewardedUnlock: false,
  };

  const handleUpgradePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onClose();
    if (remoteLimits.billingEnabledInLatestRelease && remoteLimits.playStoreUrl) {
      Linking.openURL(remoteLimits.playStoreUrl).catch(() => {
        router.push('/pro-details');
      });
      return;
    }
    router.push('/pro-details');
  };

  const handleWatchAdPress = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setAdFeedback(null);
    setIsLoadingAd(true);
    try {
      const res = await adManager.showRewardedAd();
      if (res.rewarded) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (onRewardedSuccess) {
          onRewardedSuccess();
        } else {
          onClose();
        }
      } else {
        setAdFeedback(
          res.error
            ? 'Ad could not be loaded right now. Please try again shortly.'
            : 'Watch the full short ad to unlock the temporary access.'
        );
      }
    } catch {
      setAdFeedback('Ad could not be loaded right now. Please try again shortly.');
    } finally {
      setIsLoadingAd(false);
    }
  };

  return (
    <ScoopedBottomSheet
      visible={visible}
      onClose={onClose}
      autoHeight
      showCloseButton
    >
      <View style={styles.contentContainer}>
        {/* Minimal Fintech Header */}
        <View style={styles.iconRow}>
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : '#F1F5F9',
                borderColor: colors.border,
              },
            ]}
          >
            <Feather name="shield" size={22} color={colors.foreground} />
          </View>
          <View
            style={[
              styles.proBadge,
              {
                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : '#F8FAFC',
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[styles.proBadgeText, { color: colors.mutedForeground }]}>IPOVAULT PRO</Text>
          </View>
        </View>

        {/* Title & Description */}
        <Text style={[styles.title, { color: colors.foreground }]}>{meta.title}</Text>
        <Text style={[styles.description, { color: colors.mutedForeground }]}>
          {meta.description}
        </Text>

        {/* Primary CTA: Upgrade to Pro */}
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={handleUpgradePress}
          style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
        >
          <Feather name="arrow-up-right" size={17} color={colors.primaryForeground} style={styles.btnIcon} />
          <Text style={[styles.primaryBtnText, { color: colors.primaryForeground }]}>
            {meta.ctaText || 'Upgrade to Pro'}
          </Text>
        </TouchableOpacity>

        {/* Secondary CTA: Rewarded Ad Unlock (Optional) */}
        {meta.allowRewardedUnlock && (
          <>
            {(statusMessage || adFeedback) && (
              <Text style={[styles.feedbackText, { color: colors.mutedForeground }]}>
                {adFeedback || statusMessage}
              </Text>
            )}
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={handleWatchAdPress}
              disabled={isLoadingAd}
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: isDark ? '#1F2937' : '#F8FAFC',
                  borderColor: colors.border,
                },
              ]}
            >
              {isLoadingAd ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <View style={styles.secondaryBtnContent}>
                  <Feather
                    name="play-circle"
                    size={16}
                    color={colors.foreground}
                    style={styles.btnIcon}
                  />
                  <Text style={[styles.secondaryBtnText, { color: colors.foreground }]}>
                    {meta.rewardedUnlockText || 'Watch a short ad to unlock once'}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          </>
        )}

        {/* Subtle dismiss link */}
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={onClose}
          style={styles.dismissBtn}
        >
          <Text style={[styles.dismissText, { color: colors.mutedForeground }]}>
            Not now
          </Text>
        </TouchableOpacity>
      </View>
    </ScoopedBottomSheet>
  );
};

const styles = StyleSheet.create({
  contentContainer: {
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 28,
    alignItems: 'center',
  },
  iconRow: {
    alignItems: 'center',
    marginBottom: 14,
  },
  iconCircle: {
    width: 50,
    height: 50,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  proBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  proBadgeText: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.8,
  },
  title: {
    fontSize: 20,
    fontFamily: 'GoogleSansFlex_700Bold',
    textAlign: 'center',
    letterSpacing: -0.4,
    lineHeight: 26,
    marginBottom: 8,
  },
  description: {
    fontSize: 13.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 22,
    paddingHorizontal: 6,
  },
  primaryBtn: {
    width: '100%',
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  btnIcon: {
    marginRight: 8,
  },
  primaryBtnText: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  secondaryBtn: {
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  secondaryBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 13.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  feedbackText: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_500Medium',
    textAlign: 'center',
    lineHeight: 17,
    marginBottom: 8,
    paddingHorizontal: 8,
  },
  dismissBtn: {
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  dismissText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
});
