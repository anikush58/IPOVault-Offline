import React, { useState } from 'react';
import { Image, ImageSourcePropType, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  useAnimatedStyle,
  interpolate,
  Extrapolation,
  SharedValue,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { OnboardingSlideData } from '@/constants/onboarding';

interface OnboardingSlideProps {
  slide: OnboardingSlideData;
  index: number;
  scrollX: SharedValue<number>;
  textColor: string;
  subtitleColor: string;
  heroImage?: ImageSourcePropType;
  windowWidth?: number;
  windowHeight?: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function OnboardingSlide({
  slide,
  index,
  scrollX,
  textColor,
  subtitleColor,
  heroImage,
  windowWidth: propWidth,
  windowHeight: propHeight,
}: OnboardingSlideProps) {
  const { width: hookWidth, height: hookHeight } = useWindowDimensions();
  const screenWidth = propWidth && propWidth > 0 ? propWidth : hookWidth;
  const screenHeight = propHeight && propHeight > 0 ? propHeight : hookHeight;
  const isSmallScreen = screenHeight < 720;
  const isNarrow = screenWidth < 360;
  const [slotHeight, setSlotHeight] = useState<number | null>(null);

  const maxHeroW = Math.round(clamp(screenWidth * 0.94, 240, 420));
  const maxHeroH = Math.round(clamp(screenHeight * 0.405, 185, 390));
  const availableHeroH = slotHeight != null ? Math.min(maxHeroH, Math.max(120, slotHeight - 4)) : maxHeroH;
  const heroWidth = Math.min(maxHeroW, Math.round(availableHeroH * (480 / 460)));
  const heroHeight = Math.round(heroWidth * (460 / 480));

  const dissolveAnimStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      scrollX.value,
      [(index - 1) * screenWidth, index * screenWidth, (index + 1) * screenWidth],
      [0, 1, 0],
      Extrapolation.CLAMP
    );
    return {
      opacity,
    };
  });

  return (
    <View style={[styles.slideContainer, { width: screenWidth, paddingBottom: isSmallScreen ? 20 : 34 }]}>
      {/* Compact slide illustration blended seamlessly into the white background */}
      <View
        style={styles.illustrationSlot}
        onLayout={(e) => {
          const nextH = Math.round(e.nativeEvent.layout.height);
          if (nextH > 0 && nextH !== slotHeight) {
            setSlotHeight(nextH);
          }
        }}
      >
        {heroImage ? (
          <Animated.View
            style={[
              styles.heroFrame,
              {
                width: heroWidth,
                height: heroHeight,
              },
              dissolveAnimStyle,
            ]}
          >
            <Image source={heroImage} style={styles.heroImage} resizeMode="contain" />
            <LinearGradient
              colors={['#FFFFFF', 'rgba(255,255,255,0)', 'rgba(255,255,255,0)', '#FFFFFF']}
              locations={[0, 0.16, 0.84, 1]}
              start={{ x: 0.5, y: 0 }}
              end={{ x: 0.5, y: 1 }}
              style={StyleSheet.absoluteFillObject}
              pointerEvents="none"
            />
            <LinearGradient
              colors={['#FFFFFF', 'rgba(255,255,255,0)', 'rgba(255,255,255,0)', '#FFFFFF']}
              locations={[0, 0.16, 0.84, 1]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={StyleSheet.absoluteFillObject}
              pointerEvents="none"
            />
          </Animated.View>
        ) : null}
      </View>

      {/* Typography Section neatly separated below illustration */}
      <Animated.View style={[styles.textContainer, dissolveAnimStyle]}>
        <Animated.Text
          style={[
            styles.title,
            {
              color: textColor,
              fontSize: isSmallScreen || isNarrow ? 22 : 26,
              lineHeight: isSmallScreen || isNarrow ? 28 : 34,
              marginBottom: isSmallScreen ? 8 : 12,
            },
          ]}
          numberOfLines={2}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
        >
          {slide.title}
        </Animated.Text>
        <Animated.Text
          style={[
            styles.subtitle,
            {
              color: subtitleColor,
              fontSize: isSmallScreen || isNarrow ? 13.5 : 15,
              lineHeight: isSmallScreen || isNarrow ? 19 : 22,
            },
          ]}
          numberOfLines={3}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
        >
          {slide.subtitle}
        </Animated.Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  slideContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingBottom: 16,
  },
  illustrationSlot: {
    flex: 1,
    minHeight: 0,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
  },
  heroFrame: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  heroImage: {
    width: '100%',
    height: '100%',
  },
  textContainer: {
    flexShrink: 0,
    width: '100%',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  title: {
    fontSize: 26,
    fontFamily: 'GoogleSansFlex_700Bold',
    textAlign: 'center',
    letterSpacing: -0.5,
    lineHeight: 34,
    marginBottom: 12,
  },
  subtitle: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_400Regular',
    textAlign: 'center',
    lineHeight: 22,
  },
});
