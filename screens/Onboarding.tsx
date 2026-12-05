import React, { useState, useRef } from 'react';
import {
  StyleSheet,
  View,
  Image,
  FlatList,
  NativeSyntheticEvent,
  NativeScrollEvent,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  useSharedValue,
  useDerivedValue,
  useAnimatedStyle,
  useAnimatedScrollHandler,
  interpolate,
  Extrapolation,
  withRepeat,
  withSequence,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { safeAsyncStorage } from '@/utils/safeAsyncStorage';
import { ONBOARDING_SLIDES, ONBOARDING_STORAGE_KEY } from '@/constants/onboarding';
import defaultColors from '@/constants/colors';
import { OnboardingSlide } from '@/components/onboarding/OnboardingSlide';
import { PageIndicator } from '@/components/onboarding/PageIndicator';
import { PrimaryButton } from '@/components/onboarding/PrimaryButton';
import { AutoStatusBar } from '@/components/ui/AutoStatusBar';

import { useAuth } from '@/context/AuthContext';
import * as SplashScreen from 'expo-splash-screen';

const SLIDE_IMAGES = [
  require('@/assets/images/onboarding-slide-1.png'),
  require('@/assets/images/onboarding-slide-2.png'),
  require('@/assets/images/onboarding-slide-3.png'),
];

const FloatingStationaryLogo = React.memo(function FloatingStationaryLogo({
  isSmallScreen,
}: {
  isSmallScreen: boolean;
}) {
  const translateY = useSharedValue(0);

  React.useEffect(() => {
    translateY.value = withRepeat(
      withSequence(
        withTiming(-4, { duration: 2000, easing: Easing.inOut(Easing.quad) }),
        withTiming(0, { duration: 2000, easing: Easing.inOut(Easing.quad) })
      ),
      -1,
      true
    );
  }, [translateY]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const logoSource = require('@/assets/images/onboarding-brand-logo.png');
  const logoSize = isSmallScreen ? 108 : 126;

  return (
    <Animated.View
      style={[
        styles.brandingContainer,
        {
          marginTop: isSmallScreen ? 18 : 32,
          marginBottom: 0,
        },
        animStyle,
      ]}
    >
      <Image
        source={logoSource}
        style={[
          styles.logoImage,
          {
            width: logoSize,
            height: logoSize,
          },
        ]}
        resizeMode="contain"
      />
    </Animated.View>
  );
});

export function OnboardingScreenView() {
  const router = useRouter();
  const { user } = useAuth();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isSmallScreen = windowHeight < 720;
  const isNarrow = windowWidth < 360;

  const [currentIndex, setCurrentIndex] = useState(0);
  const currentIndexRef = useRef(0);
  currentIndexRef.current = currentIndex;

  const scrollX = useSharedValue(0);
  const flatListRef = useRef<FlatList>(null);

  React.useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollX.value = event.contentOffset.x;
    },
  });

  const handleScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offsetX = event.nativeEvent.contentOffset.x;
    const index = Math.round(offsetX / windowWidth);
    if (index >= 0 && index < ONBOARDING_SLIDES.length && index !== currentIndexRef.current) {
      setCurrentIndex(index);
      currentIndexRef.current = index;
    }
  };

  const handleFinish = async () => {
    try {
      await safeAsyncStorage.setItem(ONBOARDING_STORAGE_KEY, 'true');
    } catch (e) {
      if (__DEV__) console.warn('Failed to save onboarding completion state', e);
    }
    if (user) {
      router.replace('/(tabs)');
    } else {
      router.replace('/auth');
    }
  };

  const handleSkip = () => {
    handleFinish();
  };

  const handleContinue = () => {
    if (currentIndex < ONBOARDING_SLIDES.length - 1) {
      const nextIndex = currentIndex + 1;
      currentIndexRef.current = nextIndex;
      setCurrentIndex(nextIndex);
      flatListRef.current?.scrollToOffset({
        offset: nextIndex * windowWidth,
        animated: true,
      });
    }
  };

  const handleGetStarted = () => {
    handleFinish();
  };

  const colors = defaultColors.light;
  const isDark = false;
  const bgColor = '#FFFFFF';
  const textColor = colors.foreground;
  const subtitleColor = colors.mutedForeground;

  const isLastSlide = currentIndex === ONBOARDING_SLIDES.length - 1;
  const buttonHeight = isSmallScreen ? 50 : 56;
  const footerPaddingX = isNarrow ? 16 : 24;
  const ctaGap = isNarrow ? 8 : 12;
  const fallbackCtaWidth = Math.max(200, windowWidth - footerPaddingX * 2);
  const [measuredCtaWidth, setMeasuredCtaWidth] = useState<number | null>(null);
  const fullButtonWidth = measuredCtaWidth ?? fallbackCtaWidth;
  const halfButtonWidth = Math.max(80, (fullButtonWidth - ctaGap) / 2);

  // Normalized [0 -> 1] progress across the penultimate -> final slide transition
  const morphProgress = useDerivedValue(() => {
    const morphStart = (ONBOARDING_SLIDES.length - 2) * windowWidth;
    const morphSpan = Math.max(1, windowWidth);
    return interpolate(
      scrollX.value,
      [morphStart, morphStart + morphSpan],
      [0, 1],
      Extrapolation.CLAMP
    );
  }, [windowWidth]);

  // Skip retreats smoothly leftward & fades out before the primary pill expands over its runway
  const skipButtonContainerStyle = useAnimatedStyle(() => {
    const p = morphProgress.value;
    return {
      opacity: interpolate(p, [0, 0.4], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: interpolate(p, [0, 0.45], [0, -14], Extrapolation.CLAMP) },
        { scale: interpolate(p, [0, 0.45], [1, 0.92], Extrapolation.CLAMP) },
      ],
    };
  });

  // Continue pill anchored on the right seamlessly widens from 50% width to full 100% CTA width
  const morphButtonContainerStyle = useAnimatedStyle(() => {
    const width = interpolate(
      morphProgress.value,
      [0, 1],
      [halfButtonWidth, fullButtonWidth],
      Extrapolation.CLAMP
    );
    return { width };
  }, [halfButtonWidth, fullButtonWidth]);

  return (
    <View style={[styles.container, { backgroundColor: bgColor }]}>
      {/* Auto-adjusting Status Bar: Automatically detects light background and applies dark content */}
      <AutoStatusBar backgroundColor={bgColor} />

      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        {/* Top Header Bar */}
        <View style={styles.headerBar} />

        {/* Stationary Floating Logo (Stays fixed with persistent smooth breathing) */}
        <FloatingStationaryLogo isSmallScreen={isSmallScreen} />

        <View style={styles.content}>
          {/* Horizontal Carousel Driven on UI Thread (manual swiping only) */}
          <Animated.FlatList
            ref={flatListRef}
            data={ONBOARDING_SLIDES}
            keyExtractor={(item) => item.id}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onScroll={scrollHandler}
            onMomentumScrollEnd={handleScrollEnd}
            onScrollEndDrag={handleScrollEnd}
            scrollEventThrottle={16}
            getItemLayout={(_, index) => ({
              length: windowWidth,
              offset: windowWidth * index,
              index,
            })}
            renderItem={({ item, index }) => (
              <OnboardingSlide
                slide={item}
                index={index}
                scrollX={scrollX}
                textColor={textColor}
                subtitleColor={subtitleColor}
                heroImage={SLIDE_IMAGES[index]}
                windowWidth={windowWidth}
                windowHeight={windowHeight}
              />
            )}
          />

          {/* Footer Controls (Screen Indicator in theme & Dynamic CTA Buttons) */}
          <View
            style={[
              styles.footer,
              {
                paddingHorizontal: isNarrow ? 16 : 24,
                paddingTop: isSmallScreen ? 4 : 6,
                paddingBottom: isSmallScreen ? 14 : 20,
                gap: isSmallScreen ? 26 : 38,
              },
            ]}
          >
            <PageIndicator
              total={ONBOARDING_SLIDES.length}
              scrollX={scrollX}
              activeColor={colors.primary}
              isDark={isDark}
              windowWidth={windowWidth}
              onSelectIndex={(index) => {
                flatListRef.current?.scrollToOffset({
                  offset: index * windowWidth,
                  animated: true,
                });
                currentIndexRef.current = index;
                setCurrentIndex(index);
              }}
            />

            {/* CTA Buttons: Skip retreats cleanly while Continue pill morphs left to full-width Let's Get Started */}
            <View
              style={[styles.buttonWrapper, { height: buttonHeight }]}
              onLayout={(event) => {
                const layoutWidth = event.nativeEvent.layout.width;
                if (
                  layoutWidth > 0 &&
                  (measuredCtaWidth === null || Math.abs(layoutWidth - measuredCtaWidth) > 0.5)
                ) {
                  setMeasuredCtaWidth(layoutWidth);
                }
              }}
            >
              <Animated.View
                style={[
                  styles.skipSlot,
                  { width: halfButtonWidth, height: buttonHeight },
                  skipButtonContainerStyle,
                ]}
                pointerEvents={!isLastSlide ? 'auto' : 'none'}
                accessibilityElementsHidden={isLastSlide}
                importantForAccessibility={isLastSlide ? 'no-hide-descendants' : 'auto'}
              >
                <PrimaryButton
                  label="Skip"
                  variant="outline"
                  isDark={isDark}
                  strokeOpacity={0.5}
                  onPress={handleSkip}
                  style={{ width: '100%', height: buttonHeight }}
                />
              </Animated.View>

              <Animated.View
                style={[
                  styles.morphPrimarySlot,
                  { height: buttonHeight },
                  morphButtonContainerStyle,
                ]}
              >
                <PrimaryButton
                  label="Continue"
                  morphLabel="Let’s Get Started"
                  morphProgress={morphProgress}
                  accessibilityLabel={isLastSlide ? 'Let’s Get Started' : 'Continue'}
                  variant="primary"
                  isDark={isDark}
                  onPress={isLastSlide ? handleGetStarted : handleContinue}
                  style={{ width: '100%', height: buttonHeight }}
                />
              </Animated.View>
            </View>
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  headerBar: {
    width: '100%',
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 4,
    alignItems: 'flex-end',
    justifyContent: 'center',
    zIndex: 10,
  },
  brandingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  logoImage: {
    width: 126,
    height: 126,
  },
  content: {
    flex: 1,
    justifyContent: 'space-between',
  },
  footer: {
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 20,
    alignItems: 'center',
    gap: 24,
  },
  buttonWrapper: {
    width: '100%',
    height: 56,
    position: 'relative',
  },
  skipSlot: {
    position: 'absolute',
    left: 0,
    top: 0,
    zIndex: 1,
  },
  morphPrimarySlot: {
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 2,
  },
});
