import React from 'react';
import { StyleSheet, Text, View, Pressable, StyleProp, ViewStyle, TextStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  interpolate,
  Extrapolation,
  SharedValue,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { FIGMA_CTA_GRADIENT_COLORS } from '@/components/ui/PrimaryCTAButton';

export interface PrimaryButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'outline';
  isDark?: boolean;
  strokeOpacity?: number;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
  morphLabel?: string;
  morphProgress?: SharedValue<number>;
  accessibilityLabel?: string;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function PrimaryButton({
  label,
  onPress,
  variant = 'primary',
  isDark = false,
  strokeOpacity,
  style,
  textStyle,
  testID,
  morphLabel,
  morphProgress,
  accessibilityLabel,
}: PrimaryButtonProps) {
  const scale = useSharedValue(1);
  const fallbackProgress = useSharedValue(0);
  const progress = morphProgress ?? fallbackProgress;
  const hasMorph = Boolean(morphLabel && morphProgress);

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ scale: scale.value }],
    };
  });

  const primaryLabelAnimStyle = useAnimatedStyle(() => {
    if (!hasMorph) {
      return { opacity: 1 };
    }
    const p = progress.value;
    return {
      opacity: interpolate(p, [0, 0.38], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateY: interpolate(p, [0, 0.38], [0, -8], Extrapolation.CLAMP) },
        { scale: interpolate(p, [0, 0.38], [1, 0.92], Extrapolation.CLAMP) },
      ],
    };
  }, [hasMorph]);

  const secondaryLabelAnimStyle = useAnimatedStyle(() => {
    if (!hasMorph) {
      return { opacity: 0 };
    }
    const p = progress.value;
    return {
      opacity: interpolate(p, [0.32, 0.85], [0, 1], Extrapolation.CLAMP),
      transform: [
        { translateY: interpolate(p, [0.32, 0.85], [8, 0], Extrapolation.CLAMP) },
        { scale: interpolate(p, [0.32, 0.85], [0.94, 1], Extrapolation.CLAMP) },
      ],
    };
  }, [hasMorph]);

  const handlePressIn = () => {
    scale.value = withSpring(0.97, { damping: 15, stiffness: 200 });
  };

  const handlePressOut = () => {
    scale.value = withSpring(1, { damping: 15, stiffness: 200 });
  };

  const handlePress = () => {
    Haptics.selectionAsync().catch(() => {});
    onPress();
  };

  const isOutline = variant === 'outline';
  const effectiveStrokeOpacity = strokeOpacity ?? (isOutline ? 0.5 : 1);

  // Theme colors
  const primaryBg = isDark ? '#2B3033' : '#FFFFFF';
  const primaryTxt = '#FFFFFF';

  const outlineBg = 'transparent';
  // Stroke with configurable opacity (defaults to 50% for outline), text remains 100% solid
  const outlineBorder = isDark
    ? `rgba(255, 255, 255, ${effectiveStrokeOpacity})`
    : `rgba(15, 23, 42, ${effectiveStrokeOpacity})`;
  const outlineTxt = isDark ? '#FFFFFF' : '#0F172A';

  const btnBg = isOutline ? outlineBg : primaryBg;
  const btnTxt = isOutline ? outlineTxt : primaryTxt;
  const borderWidth = isOutline ? 1.5 : 0;
  const borderColor = isOutline ? outlineBorder : 'transparent';

  return (
    <AnimatedPressable
      testID={testID}
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={[
        styles.button,
        !isOutline && styles.primaryShadow,
        {
          backgroundColor: btnBg,
          borderWidth,
          borderColor,
          overflow: 'hidden',
        },
        style,
        animatedStyle,
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
    >
      {!isOutline && (
        <LinearGradient
          colors={FIGMA_CTA_GRADIENT_COLORS}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFillObject}
          pointerEvents="none"
        />
      )}
      {hasMorph ? (
        <>
          <View style={styles.morphLabelLayer} pointerEvents="none">
            <Animated.Text
              style={[styles.buttonText, { color: btnTxt }, textStyle, primaryLabelAnimStyle]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {label}
            </Animated.Text>
          </View>
          <View style={styles.morphLabelLayer} pointerEvents="none">
            <Animated.Text
              style={[styles.buttonText, { color: btnTxt }, textStyle, secondaryLabelAnimStyle]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {morphLabel}
            </Animated.Text>
          </View>
        </>
      ) : (
        <Text
          style={[styles.buttonText, { color: btnTxt }, textStyle]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {label}
        </Text>
      )}
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 48,
    borderRadius: 9999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  morphLabelLayer: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  primaryShadow: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  buttonText: {
    fontSize: 16,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.2,
  },
});
