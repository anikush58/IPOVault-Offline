/**
 * Contextual Pro Gate Bottom Sheet
 *
 * Reusable bottom sheet presented when a non-Pro user reaches a soft cap
 * or attempts to access a Pro-only feature.
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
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

interface ProGateSheetProps {
  visible: boolean;
  feature: GatedFeature | null;
  onClose: () => void;
  onRewardedSuccess?: () => void;
}

export const ProGateSheet: React.FC<ProGateSheetProps> = ({
  visible,
  feature,
  onClose,
  onRewardedSuccess,
}) => {
  const colors = useColors();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const router = useRouter();

  const [isLoadingAd, setIsLoadingAd] = useState(false);

  if (!feature) {
    return null;
  }

  const meta: GatedFeatureMeta = GATED_FEATURE_CONFIGS[feature] || {
    feature,
    title: 'Unlock Pro Feature',
    description: 'Upgrade to IPOVault Pro to unlock this feature and supercharge your IPO tracking.',
    ctaText: 'Upgrade to Pro',
    allowRewardedUnlock: false,
  };

  const handleUpgradePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onClose();
    router.push('/pro-details');
  };

  const handleWatchAdPress = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setIsLoadingAd(true);
    try {
      const res = await adManager.showRewardedAd();
      if (res.rewarded) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onClose();
        if (onRewardedSuccess) {
          onRewardedSuccess();
        }
      }
    } catch {
      // Ignored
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
        {/* Icon Header */}
        <View style={styles.iconRow}>
          <LinearGradient
            colors={['#8B5CF6', '#6D28D9']}
            style={styles.iconCircle}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
          >
            <Feather name="zap" size={24} color="#FFFFFF" />
          </LinearGradient>
          <View style={[styles.proBadge, { backgroundColor: isDark ? '#2E1065' : '#F3E8FF' }]}>
            <Text style={[styles.proBadgeText, { color: '#8B5CF6' }]}>PRO FEATURE</Text>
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
          style={styles.primaryBtn}
        >
          <LinearGradient
            colors={['#8B5CF6', '#7C3AED']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.btnGradient}
          >
            <Feather name="award" size={18} color="#FFFFFF" style={styles.btnIcon} />
            <Text style={styles.primaryBtnText}>{meta.ctaText || 'Upgrade to Pro'}</Text>
          </LinearGradient>
        </TouchableOpacity>

        {/* Secondary CTA: Rewarded Ad Unlock (Optional) */}
        {meta.allowRewardedUnlock && (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleWatchAdPress}
            disabled={isLoadingAd}
            style={[
              styles.secondaryBtn,
              {
                backgroundColor: isDark ? '#1F2937' : '#F3F4F6',
                borderColor: isDark ? '#374151' : '#E5E7EB',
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
                  color={colors.primary}
                  style={styles.btnIcon}
                />
                <Text style={[styles.secondaryBtnText, { color: colors.foreground }]}>
                  {meta.rewardedUnlockText || 'Watch a short ad to unlock once'}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        )}

        {/* Subtle dismissed link */}
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={onClose}
          style={styles.dismissBtn}
        >
          <Text style={[styles.dismissText, { color: colors.mutedForeground }]}>
            Maybe Later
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
    marginBottom: 16,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    elevation: 4,
    shadowColor: '#8B5CF6',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  proBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 12,
  },
  proBadgeText: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.8,
  },
  title: {
    fontSize: 22,
    fontFamily: 'GoogleSansFlex_700Bold',
    textAlign: 'center',
    letterSpacing: -0.4,
    lineHeight: 28,
    marginBottom: 10,
  },
  description: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_400Regular',
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 24,
    paddingHorizontal: 8,
  },
  primaryBtn: {
    width: '100%',
    borderRadius: 14,
    overflow: 'hidden',
    marginBottom: 12,
  },
  btnGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 20,
  },
  btnIcon: {
    marginRight: 8,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  secondaryBtn: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 13,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  secondaryBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  dismissBtn: {
    paddingVertical: 8,
    marginTop: 4,
  },
  dismissText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
});
