import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Animated,
  DeviceEventEmitter,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import {
  FIGMA_CTA_GRADIENT_COLORS,
  FIGMA_RED_CTA_GRADIENT_COLORS,
} from '@/components/ui/PrimaryCTAButton';
import * as Haptics from 'expo-haptics';
import { Tabs, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { useAppExperience } from '@/context/AppExperienceContext';
import { useResponsiveDimensions } from '@/hooks/useResponsiveDimensions';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';

const PRO_TABS = [
  { name: 'index',        title: 'Home',         iconOutline: 'layers-outline' as const,        iconFilled: 'layers' as const        },
  { name: 'ipos',         title: 'IPO Hub',      iconOutline: 'grid-outline' as const,          iconFilled: 'grid' as const          },
  { name: 'applications', title: 'Applications', iconOutline: 'document-text-outline' as const, iconFilled: 'document-text' as const },
  { name: 'settings',     title: 'Settings',     iconOutline: 'settings-outline' as const,      iconFilled: 'settings' as const      },
] as const;

const ALL_TAB_NAMES = ['index', 'applications', 'ipos', 'bids', 'settings', 'forms', 'banks', 'users', 'hub', 'allotment-checker'] as const;

// Green -> Cyan -> Electric Blue -> Violet gradient matching the Auto Enhance CTA reference
const ACTIVE_TAB_GRADIENT: readonly [string, string, ...string[]] = [
  '#05D672',
  '#00BCD4',
  '#1A8CFF',
  '#7662FA',
];

const CustomFloatingTabBar = React.memo(function CustomFloatingTabBar({ state, descriptors, navigation, onOpenApply }: BottomTabBarProps & { onOpenApply: () => void }) {
  const colors = useColors();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { isNonPro, isLoading, isReady } = useAppExperience();
  const responsive = useResponsiveDimensions();
  const { nav, isNarrow } = responsive;

  const currentTabs = PRO_TABS;
  const currentRouteName = state.routes[state.index]?.name;
  const activeIndex = currentTabs.findIndex((t) => t.name === currentRouteName);

  const [isAppSelectionActive, setIsAppSelectionActive] = useState(false);
  const [appActiveTab, setAppActiveTab] = useState<string>('Applied');
  const [capsuleWidth, setCapsuleWidth] = useState(0);

  // FAB animation scale
  const fabScaleAnim = useRef(new Animated.Value(1)).current;

  // Liquid animation values
  const indicatorAnim = useRef(new Animated.Value(activeIndex >= 0 ? activeIndex : 0)).current;
  const liquidStretchAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (activeIndex >= 0) {
      indicatorAnim.stopAnimation();
      liquidStretchAnim.stopAnimation();
      Animated.parallel([
        Animated.spring(indicatorAnim, {
          toValue: activeIndex,
          stiffness: 420,
          damping: 32,
          mass: 0.75,
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.timing(liquidStretchAnim, {
            toValue: 1.05,
            duration: 55,
            useNativeDriver: true,
          }),
          Animated.spring(liquidStretchAnim, {
            toValue: 1.0,
            stiffness: 420,
            damping: 26,
            mass: 0.75,
            useNativeDriver: true,
          }),
        ]),
      ]).start();
    }
  }, [activeIndex, indicatorAnim, liquidStretchAnim]);

  useEffect(() => {
    const subSel = DeviceEventEmitter.addListener('SELECTION_MODE_CHANGED', (active: boolean) => {
      setIsAppSelectionActive(active);
      fabScaleAnim.stopAnimation();
      Animated.sequence([
        Animated.timing(fabScaleAnim, { toValue: 0.88, duration: 55, useNativeDriver: true }),
        Animated.spring(fabScaleAnim, { toValue: 1, stiffness: 420, damping: 24, mass: 0.75, useNativeDriver: true }),
      ]).start();
    });

    const subTab = DeviceEventEmitter.addListener('APPLICATIONS_TAB_CHANGED', (tabName: string) => {
      setAppActiveTab(tabName);
    });

    return () => {
      subSel.remove();
      subTab.remove();
    };
  }, [fabScaleAnim]);

  if (isLoading || !isReady) {
    return null;
  }

  // Secondary stack/modal-like tab screens render without floating bottom tab bar
  if (
    currentRouteName === 'users' ||
    currentRouteName === 'banks' ||
    currentRouteName === 'allotment-checker'
  ) {
    return null;
  }

  const bottomPad = Platform.OS === 'web' ? 14 : Math.max(insets.bottom + 4, 10);
  const blurMaskHeight = bottomPad + nav.blurMaskExtra;

  const gradientColors: [string, string, string, string, string] = isDark
    ? [
        'rgba(9,10,15,0)',
        'rgba(9,10,15,0.12)',
        'rgba(9,10,15,0.48)',
        'rgba(9,10,15,0.88)',
        colors.background,
      ]
    : [
        'rgba(248,249,250,0)',
        'rgba(248,249,250,0.12)',
        'rgba(248,249,250,0.48)',
        'rgba(248,249,250,0.88)',
        colors.background,
      ];

  const handlePlusPress = () => {
    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); } catch {}
    fabScaleAnim.stopAnimation();
    Animated.sequence([
      Animated.timing(fabScaleAnim, { toValue: 0.88, duration: 55, useNativeDriver: true }),
      Animated.spring(fabScaleAnim, { toValue: 1, stiffness: 420, damping: 24, mass: 0.75, useNativeDriver: true }),
    ]).start();

    if (currentRouteName === 'applications') {
      if (appActiveTab === 'Applied') {
        // Toggle selection mode in Applied tab
        DeviceEventEmitter.emit('TOGGLE_BULK_MARK');
      } else {
        // In Allotted, Sold, Holding, Not Allotted -> Open Bulk Application Creator
        onOpenApply();
      }
    } else {
      onOpenApply();
    }
  };

  // Icon is check/x ONLY in Applied tab of Applications page. Otherwise plus!
  const getFabIconName = (): 'check' | 'x' | 'plus' => {
    if (currentRouteName === 'applications' && appActiveTab === 'Applied') {
      return isAppSelectionActive ? 'x' : 'check';
    }
    return 'plus';
  };

  const isDestructiveState = currentRouteName === 'applications' && appActiveTab === 'Applied' && isAppSelectionActive;

  const tabWidth = capsuleWidth > 0 ? (capsuleWidth - nav.capsulePadding * 2) / 4 : 0;
  const activeBg = isDark ? '#2B3033' : '#FFFFFF';

  const indicatorTranslateX = tabWidth > 0
    ? indicatorAnim.interpolate({
        inputRange: [0, 1, 2, 3],
        outputRange: [0, tabWidth, tabWidth * 2, tabWidth * 3],
      })
    : 0;

  return (
    <>
      {/* ── Background Blur & Smooth Top-Fade Mask Layer ── */}
      <View
        style={[styles.blurMask, { height: isAppSelectionActive ? bottomPad + nav.capsuleHeight : blurMaskHeight, opacity: isAppSelectionActive ? 0 : 1 }]}
        pointerEvents="none"
      >
        {Platform.OS === 'ios' && (
          <BlurView
            intensity={32}
            tint={isDark ? 'dark' : 'light'}
            style={{ position: 'absolute', left: 0, right: 0, bottom: 0, top: '40%' }}
          />
        )}
        <LinearGradient
          colors={gradientColors}
          locations={[0, 0.22, 0.48, 0.74, 1]}
          style={StyleSheet.absoluteFill}
        />
      </View>

      {/* ── Floating Navigation Menu ── */}
      <View
        style={[
          styles.floatingContainer,
          {
            bottom: bottomPad,
            left: nav.horizontalMargin,
            right: nav.horizontalMargin,
            gap: nav.gap,
          },
        ]}
        pointerEvents="box-none"
      >
        {/* ── Main Floating Capsule Bar ── */}
        <View
          onLayout={(e) => setCapsuleWidth(e.nativeEvent.layout.width)}
          style={[
            styles.mainCapsule,
            {
              minHeight: nav.capsuleHeight,
              padding: nav.capsulePadding,
              backgroundColor: colors.card,
              borderColor: colors.border,
            },
          ]}
        >
          {/* Liquid Morphing Animated Background Pill Indicator */}
          {tabWidth > 0 && (
            <Animated.View
              style={[
                styles.liquidIndicator,
                {
                  width: tabWidth,
                  left: nav.capsulePadding,
                  top: nav.capsulePadding,
                  bottom: nav.capsulePadding,
                  backgroundColor: activeBg,
                  overflow: 'hidden',
                  transform: [
                    { translateX: indicatorTranslateX },
                    { scaleX: liquidStretchAnim },
                  ],
                },
              ]}
            >
              <LinearGradient
                colors={FIGMA_CTA_GRADIENT_COLORS}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          )}

          {currentTabs.map(({ name, title, iconOutline, iconFilled }) => {
            const isFocused = currentRouteName === name;

            const onPress = () => {
              try { Haptics.selectionAsync(); } catch {}
              const targetRoute = state.routes.find((r) => r.name === name);
              const event = navigation.emit({
                type: 'tabPress',
                target: targetRoute?.key ?? '',
                canPreventDefault: true,
              });

              if ((name as string) === 'allotment-checker') {
                DeviceEventEmitter.emit('ALLOTMENT_TAB_NAV_PRESS');
              }

              if (!isFocused && !event.defaultPrevented) {
                navigation.navigate(name);
              }
            };

            const activeText = '#FFFFFF';
            const inactiveText = colors.mutedForeground;

            return (
              <TouchableOpacity
                key={name}
                onPress={onPress}
                delayPressIn={0}
                activeOpacity={0.85}
                style={[
                  styles.tabItem,
                  {
                    minHeight: nav.tabItemMinHeight,
                    paddingHorizontal: isNarrow ? 2 : 4,
                    paddingVertical: 3,
                    gap: isNarrow ? 1.5 : 2,
                  },
                ]}
              >
                <Icon
                  name={(isFocused ? iconFilled : iconOutline) as any}
                  size={nav.iconSize}
                  color={isFocused ? activeText : inactiveText}
                  strokeWidth={isFocused ? 2.2 : 1.8}
                />
                <Text
                  style={[
                    styles.tabLabel,
                    {
                      fontSize: nav.labelFontSize,
                      color: isFocused ? activeText : inactiveText,
                    },
                    isFocused ? styles.tabLabelActive : styles.tabLabelInactive,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.72}
                  maxFontSizeMultiplier={1.15}
                >
                  {title}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* ── Animated Center FAB Button ── */}
        <Animated.View style={{ transform: [{ scale: fabScaleAnim }] }}>
          <TouchableOpacity
            onPress={handlePlusPress}
            activeOpacity={0.85}
            style={[
              styles.circleBtn,
              {
                width: nav.fabSize,
                height: nav.fabSize,
                borderRadius: nav.fabSize / 2,
                backgroundColor: isDestructiveState
                  ? (isDark ? '#450A0A' : '#FFFFFF')
                  : 'transparent',
                borderWidth: 0,
                borderColor: 'transparent',
                overflow: 'hidden',
              },
            ]}
          >
            <LinearGradient
              colors={isDestructiveState ? FIGMA_RED_CTA_GRADIENT_COLORS : ACTIVE_TAB_GRADIENT}
              start={isDestructiveState ? { x: 0.5, y: 0 } : { x: 0, y: 0.15 }}
              end={isDestructiveState ? { x: 0.5, y: 1 } : { x: 1, y: 0.85 }}
              style={StyleSheet.absoluteFill}
            />
            <Icon
              name={getFabIconName()}
              size={Math.round(nav.fabSize * 0.42)}
              color="#FFFFFF"
              strokeWidth={2.2}
            />
          </TouchableOpacity>
        </Animated.View>
      </View>
    </>
  );
});

export default function TabLayout() {
  const router = useRouter();
  const { isNonPro } = useAppExperience();

  const handleOpenApply = useCallback(() => {
    router.push('/bulk-apply');
  }, [router]);

  const renderTabBar = useCallback(
    (props: BottomTabBarProps) => (
      <CustomFloatingTabBar
        {...props}
        onOpenApply={handleOpenApply}
      />
    ),
    [handleOpenApply]
  );

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('OPEN_BULK_APPLY', (paramIpoId?: string) => {
      if (paramIpoId && typeof paramIpoId === 'string') {
        router.push({ pathname: '/bulk-apply', params: { ipoId: paramIpoId } });
      } else {
        router.push('/bulk-apply');
      }
    });
    return () => sub.remove();
  }, [router]);

  return (
    <View style={{ flex: 1 }}>
      <Tabs
        key={isNonPro ? 'tabs-non-pro' : 'tabs-pro'}
        initialRouteName={isNonPro ? 'ipos' : 'index'}
        tabBar={renderTabBar}
        screenOptions={{
          headerShown: false,
          lazy: true,
          freezeOnBlur: true,
        }}
      >
        {ALL_TAB_NAMES.map((name) => (
          <Tabs.Screen
            key={name}
            name={name}
            options={{
              title: name,
            }}
          />
        ))}
      </Tabs>
    </View>
  );
}

const styles = StyleSheet.create({
  blurMask: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 90,
  },
  floatingContainer: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
  },
  mainCapsule: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 100,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 8,
    position: 'relative',
  },
  liquidIndicator: {
    position: 'absolute',
    borderRadius: 100,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 3,
  },
  tabItem: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 100,
    zIndex: 2,
  },
  tabLabel: {
    textAlign: 'center',
  },
  tabLabelActive: {
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  tabLabelInactive: {
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  circleBtn: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 8,
  },
});
