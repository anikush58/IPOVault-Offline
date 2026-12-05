import React from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Icon, IconName } from '@/components/ui/Icon';
import { useTheme } from '@/context/ThemeContext';

export type MembershipTierKind = 'early_access' | 'pro' | 'free';

export interface TierBadgeProps {
  tier: MembershipTierKind;
  label?: string;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
}

interface TierVisualConfig {
  defaultLabel: string;
  icon: IconName;
  gradientColors: readonly [string, string, ...string[]];
  textColor: string;
  iconColor: string;
  shadowColor: string;
  shadowOpacity: number;
}

/**
 * Dimensional gradient badge for Early Access, Pro, and Non-Pro membership tiers.
 */
export function TierBadge({
  tier,
  label,
  size = 'sm',
  style,
}: TierBadgeProps) {
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';

  const config: TierVisualConfig = (() => {
    switch (tier) {
      case 'early_access':
        return {
          defaultLabel: 'EARLY ACCESS',
          icon: 'sparkles',
          gradientColors: ['#10B981', '#059669', '#047857'],
          textColor: '#FFFFFF',
          iconColor: '#D1FAE5',
          shadowColor: '#059669',
          shadowOpacity: isDark ? 0.35 : 0.24,
        };
      case 'pro':
        return {
          defaultLabel: 'PRO TIER',
          icon: 'crown',
          gradientColors: ['#27272A', '#18181B', '#09090B'],
          textColor: '#FEF3C7',
          iconColor: '#FBBF24',
          shadowColor: isDark ? '#F59E0B' : '#09090B',
          shadowOpacity: isDark ? 0.22 : 0.18,
        };
      case 'free':
        return {
          defaultLabel: 'NON-PRO',
          icon: 'shield',
          gradientColors: isDark
            ? ['#334155', '#1E293B', '#0F172A']
            : ['#F1F5F9', '#E2E8F0'],
          textColor: isDark ? '#CBD5E1' : '#334155',
          iconColor: isDark ? '#94A3B8' : '#64748B',
          shadowColor: '#0F172A',
          shadowOpacity: isDark ? 0.24 : 0.08,
        };
    }
  })();

  const isMd = size === 'md';
  const iconSize = isMd ? 11 : 9.5;

  return (
    <View
      style={[
        styles.shadowOuter,
        {
          shadowColor: config.shadowColor,
          shadowOpacity: config.shadowOpacity,
        },
        style,
      ]}
    >
      <View style={styles.outerClip}>
        <LinearGradient
          colors={config.gradientColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            styles.gradientSurface,
            isMd ? styles.surfaceMd : styles.surfaceSm,
          ]}
        >
          <Icon
            name={config.icon}
            size={iconSize}
            color={config.iconColor}
            strokeWidth={2.2}
          />
          <Text
            style={[
              styles.badgeText,
              isMd ? styles.textMd : styles.textSm,
              { color: config.textColor },
            ]}
            numberOfLines={1}
          >
            {label ?? config.defaultLabel}
          </Text>
        </LinearGradient>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shadowOuter: {
    borderRadius: 9999,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 5,
    elevation: 2,
    alignSelf: 'flex-start',
  },
  outerClip: {
    borderRadius: 9999,
    overflow: 'hidden',
  },
  gradientSurface: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  surfaceSm: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    gap: 4,
  },
  surfaceMd: {
    paddingHorizontal: 10.5,
    paddingVertical: 4.5,
    gap: 5,
  },
  badgeText: {
    fontFamily: 'GoogleSansFlex_700Bold',
    includeFontPadding: false,
  },
  textSm: {
    fontSize: 9.5,
    letterSpacing: 0.55,
  },
  textMd: {
    fontSize: 10.5,
    letterSpacing: 0.65,
  },
});
