import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  ViewStyle,
  TextStyle,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useColors } from '@/hooks/useColors';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useResponsiveDimensions } from '@/hooks/useResponsiveDimensions';
import { DesignSystem } from '@/constants/DesignSystem';
import { FIGMA_CTA_GRADIENT_COLORS } from '@/components/ui/PrimaryCTAButton';

export type TabStyleVariant = 'segmented' | 'segmented-secondary' | 'underline' | 'pills';

export interface TabItem<T extends string = string> {
  key?: T;
  id?: T;
  label: string;
  icon?: keyof typeof Feather.glyphMap;
  count?: number;
  dotColor?: string;
}

export interface TabsProps<T extends string = string> {
  tabs: TabItem<T>[];
  activeTab: T;
  onChange: (key: T) => void;
  variant?: TabStyleVariant;
  scrollable?: boolean;
  height?: number;
  style?: ViewStyle;
  tabStyle?: ViewStyle;
  activeTabStyle?: ViewStyle;
  textStyle?: TextStyle;
  testID?: string;
}

export function Tabs<T extends string = string>({
  tabs,
  activeTab,
  onChange,
  variant = 'pills',
  scrollable = false,
  height,
  style,
  tabStyle,
  activeTabStyle,
  textStyle,
  testID,
}: TabsProps<T>) {
  const colors = useColors();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const responsive = useResponsiveDimensions();

  const pillTrackMinHeight = height ? Math.max(30, Math.round(height * responsive.widthScale)) : responsive.tabs.pillTrackMinHeight;
  const pillBtnMinHeight = pillTrackMinHeight - 6;
  const pillRadius = pillTrackMinHeight / 2;
  const pillBtnRadius = pillBtnMinHeight / 2;
  const pillFontSize = height && height < 34 ? Math.min(10.5, responsive.tabs.pillFontSize) : responsive.tabs.pillFontSize;
  const pillBadgeSize = responsive.tabs.pillBadgeMinSize;
  const pillBadgeRadius = pillBadgeSize / 2;
  const pillBadgeFontSize = responsive.tabs.pillBadgeFontSize;
  const pillPaddingH = responsive.tabs.pillPaddingH;

  const handlePress = (key: T) => {
    if (key !== activeTab) {
      Haptics.selectionAsync().catch(() => {});
      onChange(key);
    }
  };

  const isSegmented = variant === 'segmented' || variant === 'segmented-secondary';
  const isSecondarySegmented = variant === 'segmented-secondary';

  const renderTabItem = (tab: TabItem<T>, idx: number) => {
    const itemKey = (tab.key ?? tab.id ?? String(idx)) as T;
    const isActive = itemKey === activeTab;

    if (variant === 'underline') {
      const activeColor = isDark ? colors.primary : '#111827';
      return (
        <Pressable
          key={itemKey}
          onPress={() => handlePress(itemKey)}
          style={[
            styles.underlineTabBtn,
            {
              minHeight: responsive.tabs.segmentedMinHeight,
              borderBottomColor: isActive ? activeColor : 'transparent',
              borderBottomWidth: isActive ? 2.5 : 0,
            },
            tabStyle,
          ]}
        >
          <View style={styles.contentRow}>
            {tab.icon ? (
              <Feather
                name={tab.icon}
                size={responsive.isNarrow ? 12 : 14}
                color={isActive ? activeColor : colors.mutedForeground}
              />
            ) : null}
            <Text
              style={[
                styles.underlineText,
                { color: isActive ? activeColor : colors.mutedForeground, flexShrink: 1 },
                isActive ? styles.fontBold : styles.fontSemiBold,
                textStyle,
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              maxFontSizeMultiplier={1.2}
            >
              {tab.label}
            </Text>
            {tab.count != null ? (
              <View
                style={[
                  styles.countBadge,
                  {
                    backgroundColor: isActive
                      ? '#EF4444'
                      : colors.surface,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.countText,
                    { color: isActive ? '#FFFFFF' : colors.mutedForeground },
                  ]}
                >
                  {tab.count}
                </Text>
              </View>
            ) : null}
          </View>
        </Pressable>
      );
    }

    if (variant === 'pills') {
      const glossyBacking = isDark ? '#2B3033' : '#FFFFFF';
      return (
        <Pressable
          key={itemKey}
          onPress={() => handlePress(itemKey)}
          style={[
            styles.pillTabBtn,
            {
              minHeight: pillBtnMinHeight,
              borderRadius: pillBtnRadius,
              paddingHorizontal: pillPaddingH,
              overflow: 'hidden',
            },
            !scrollable && styles.pillTabBtnFlex,
            isActive && [
              styles.pillTabBtnActive,
              {
                backgroundColor: glossyBacking,
              },
            ],
            tabStyle,
            isActive && activeTabStyle,
          ]}
        >
          {isActive && (
            <LinearGradient
              colors={FIGMA_CTA_GRADIENT_COLORS}
              start={{ x: 0.5, y: 0 }}
              end={{ x: 0.5, y: 1 }}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          )}
          <View style={[styles.contentRow, { gap: responsive.isNarrow ? 3 : 4 }]}>
            {tab.icon ? (
              <Feather
                name={tab.icon}
                size={pillTrackMinHeight >= 34 ? 12 : 11}
                color={isActive ? '#FFFFFF' : colors.mutedForeground}
              />
            ) : null}
            <Text
              style={[
                styles.pillText,
                {
                  fontSize: pillFontSize,
                  flexShrink: 1,
                  color: isActive
                    ? '#FFFFFF'
                    : colors.mutedForeground,
                },
                isActive ? styles.fontBold : styles.fontSemiBold,
                textStyle,
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              maxFontSizeMultiplier={1.15}
            >
              {tab.label}
            </Text>
            {tab.count != null ? (
              <View
                style={[
                  styles.countBadgePill,
                  {
                    minWidth: pillBadgeSize,
                    minHeight: pillBadgeSize,
                    borderRadius: pillBadgeRadius,
                    flexShrink: 0,
                    backgroundColor: isActive
                      ? colors.negative
                      : (isDark ? 'rgba(255, 255, 255, 0.12)' : '#DDE1E6'),
                  },
                ]}
              >
                <Text
                  style={[
                    styles.countTextPill,
                    {
                      fontSize: pillBadgeFontSize,
                      color: isActive
                        ? '#FFFFFF'
                        : colors.mutedForeground,
                    },
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.15}
                >
                  {tab.count}
                </Text>
              </View>
            ) : null}
          </View>
        </Pressable>
      );
    }

    if (isSegmented) {
      const activeBg = isSecondarySegmented
        ? isDark
          ? colors.surface
          : colors.background
        : isDark
          ? '#2B3033'
          : '#FFFFFF';
      const activeTextColor = isSecondarySegmented
        ? colors.foreground
        : '#FFFFFF';
      const activeBorderColor = isSecondarySegmented
        ? colors.border
        : 'transparent';

      return (
        <Pressable
          key={itemKey}
          onPress={() => handlePress(itemKey)}
          style={[
            styles.segmentedTabBtn,
            { minHeight: responsive.tabs.segmentedMinHeight, paddingHorizontal: responsive.isNarrow ? 8 : 12, overflow: 'hidden' },
            isActive && [
              isSecondarySegmented && styles.segmentedActiveCard,
              {
                backgroundColor: activeBg,
                borderColor: activeBorderColor,
              },
            ],
            tabStyle,
            isActive && activeTabStyle,
          ]}
        >
          {isActive && !isSecondarySegmented && (
            <LinearGradient
              colors={FIGMA_CTA_GRADIENT_COLORS}
              start={{ x: 0.5, y: 0 }}
              end={{ x: 0.5, y: 1 }}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          )}
          <View style={styles.contentRow}>
            {tab.icon ? (
              <Feather
                name={tab.icon}
                size={responsive.isNarrow ? 12 : 14}
                color={isActive ? activeTextColor : colors.mutedForeground}
              />
            ) : null}
            <Text
              style={[
                styles.segmentedText,
                { color: isActive ? activeTextColor : colors.mutedForeground, flexShrink: 1 },
                isActive ? styles.fontBold : styles.fontSemiBold,
                textStyle,
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              maxFontSizeMultiplier={1.18}
            >
              {tab.label}
            </Text>
            {tab.count != null ? (
              <View
                style={[
                  styles.countBadge,
                  {
                    backgroundColor: isActive
                      ? '#EF4444'
                      : colors.muted,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.countText,
                    { color: isActive ? '#FFFFFF' : colors.mutedForeground },
                  ]}
                >
                  {tab.count}
                </Text>
              </View>
            ) : null}
          </View>
        </Pressable>
      );
    }

    return null;
  };

  if (variant === 'pills') {
    if (scrollable) {
      return (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContentWrap}
          style={style}
          testID={testID}
        >
        <View
          style={[
            styles.pillTrackScrollContainer,
            {
              minHeight: pillTrackMinHeight,
              borderRadius: pillRadius,
              backgroundColor: isDark ? colors.surfaceElevated : '#ECEEF1',
              borderColor: colors.border,
            },
          ]}
        >
          {tabs.map(renderTabItem)}
        </View>
      </ScrollView>
    );
  }

  return (
    <View
      style={[
        styles.pillTrackContainer,
        {
          minHeight: pillTrackMinHeight,
          borderRadius: pillRadius,
          backgroundColor: isDark ? colors.surfaceElevated : '#ECEEF1',
          borderColor: colors.border,
        },
        style,
      ]}
      testID={testID}
    >
      {tabs.map(renderTabItem)}
    </View>
    );
  }

  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[
          isSegmented ? styles.segmentedContainer : styles.scrollContainer,
          isSegmented && { backgroundColor: colors.surface, borderColor: colors.border },
          style,
        ]}
        testID={testID}
      >
        {tabs.map(renderTabItem)}
      </ScrollView>
    );
  }

  return (
    <View
      style={[
        isSegmented ? styles.segmentedContainer : styles.flexRowContainer,
        isSegmented && { backgroundColor: colors.surface, borderColor: colors.border },
        style,
      ]}
      testID={testID}
    >
      {tabs.map(renderTabItem)}
    </View>
  );
}

const styles = StyleSheet.create({
  flexRowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 8,
  },
  scrollContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
  },
  scrollContentWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  // Segmented Variant
  segmentedContainer: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 3,
    gap: 3,
  },
  segmentedTabBtn: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  segmentedActiveCard: {
    borderWidth: 1,
  },
  segmentedText: {
    fontSize: 12,
  },

  // Underline Variant
  underlineTabBtn: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 2.5,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  underlineText: {
    fontSize: 13,
  },

  // Pill Track Container (Fully Rounded Pill, Full Width)
  pillTrackContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    minHeight: 30,
    borderRadius: 15,
    borderWidth: 1,
    padding: 2.5,
    gap: 2,
  },
  pillTrackScrollContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    minHeight: 30,
    borderRadius: 15,
    borderWidth: 1,
    padding: 2.5,
    gap: 3,
  },
  pillTabBtn: {
    minHeight: 24,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  pillTabBtnFlex: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  pillTabBtnActive: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 1,
    elevation: 0,
  },
  pillText: {
    fontSize: 10.5,
    letterSpacing: 0.1,
  },

  // Common Typography & Elements
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    maxWidth: '100%',
  },
  countBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
  },
  countText: {
    fontSize: 10.5,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  countBadgePill: {
    minWidth: 15,
    minHeight: 15,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countTextPill: {
    fontSize: 9.5,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  fontBold: {
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  fontSemiBold: {
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
});
