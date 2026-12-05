import React from 'react';
import {
  ActivityIndicator,
  GestureResponderEvent,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '@/context/ThemeContext';

export const FIGMA_CTA_GRADIENT_COLORS = ['rgba(16, 20, 21, 0.8)', '#101415'] as const;

export const FIGMA_RED_CTA_GRADIENT_COLORS = ['rgba(220, 38, 38, 0.8)', '#B91C1C'] as const;

export type PrimaryCTAVariant = 'primary' | 'destructive';

export interface PrimaryCTAButtonProps {
  title?: string;
  onPress: (event: GestureResponderEvent) => void;
  variant?: PrimaryCTAVariant;
  disabled?: boolean;
  loading?: boolean;
  loadingTitle?: string;
  icon?: React.ReactNode;
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  activeOpacity?: number;
  accessibilityLabel?: string;
  testID?: string;
}

/**
 * Glossy dark pill CTA matching the Figma component spec:
 * - Size: minHeight 48, borderRadius 9999
 * - Fill: Vertical LinearGradient 0% rgba(16,20,21,0.8) -> 100% #101415
 * - Stroke: 1px inside rgba(78,81,78,0.8)
 * - Drop shadow: Y=1, blur=4, #000000 6%
 * - Text: #FFFFFF
 */
export function PrimaryCTAButton({
  title,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  loadingTitle,
  icon,
  children,
  style,
  contentStyle,
  textStyle,
  activeOpacity = 0.84,
  accessibilityLabel,
  testID,
}: PrimaryCTAButtonProps) {
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const isInactive = disabled && !loading;
  const isDestructive = variant === 'destructive';

  const gradientColors = isDestructive
    ? FIGMA_RED_CTA_GRADIENT_COLORS
    : FIGMA_CTA_GRADIENT_COLORS;
  const backingColor = isDestructive
    ? (isDark ? '#450A0A' : '#FFFFFF')
    : (isDark ? '#2B3033' : '#FFFFFF');

  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={activeOpacity}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || title}
      testID={testID}
      style={[
        styles.shadowWrap,
        isInactive && styles.shadowDisabled,
        style,
      ]}
    >
      <View
        style={[
          styles.surfaceBacking,
          { backgroundColor: backingColor },
          isInactive && styles.disabledSurface,
        ]}
      >
        <LinearGradient
          colors={gradientColors}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={[
            styles.gradientPill,
            contentStyle,
          ]}
        >
          {loading ? (
            <View style={styles.rowContent}>
              <ActivityIndicator size="small" color="#FFFFFF" />
              {loadingTitle || title ? (
                <Text style={[styles.text, textStyle]} numberOfLines={1}>
                  {loadingTitle || title}
                </Text>
              ) : null}
            </View>
          ) : children ? (
            children
          ) : (
            <View style={styles.rowContent}>
              {icon}
              {title ? (
                <Text
                  style={[styles.text, isInactive && styles.textInactive, textStyle]}
                  numberOfLines={1}
                >
                  {title}
                </Text>
              ) : null}
            </View>
          )}
        </LinearGradient>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  shadowWrap: {
    borderRadius: 9999,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  shadowDisabled: {
    shadowOpacity: 0,
    elevation: 0,
  },
  surfaceBacking: {
    alignSelf: 'stretch',
    borderRadius: 9999,
    overflow: 'hidden',
  },
  disabledSurface: {
    opacity: 0.48,
  },
  gradientPill: {
    minHeight: 48,
    borderRadius: 9999,
    paddingHorizontal: 20,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  rowContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  text: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.1,
  },
  textInactive: {
    opacity: 0.9,
  },
});
