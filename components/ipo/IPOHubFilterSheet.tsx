import React from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Icon } from '@/components/ui/Icon';
import { IOSToggle } from '@/components/ui/IOSToggle';
import { PrimaryCTAButton } from '@/components/ui/PrimaryCTAButton';
import { ScoopedBottomSheet } from '@/components/ui/ScoopedBottomSheet';
import { DesignSystem } from '@/constants/DesignSystem';
import { useColors } from '@/hooks/useColors';
import { useColorScheme } from '@/hooks/use-color-scheme';

export type IpoHubSortOption = 'DEFAULT' | 'GMP' | 'CLOSING_SOON';
export type IpoHubMarketFilterOption = 'ALL' | 'MAINBOARD' | 'SME';

export const IPO_HUB_MARKET_OPTIONS: {
  key: IpoHubMarketFilterOption;
  label: string;
  shortLabel: string;
  icon: 'layers' | 'briefcase' | 'trending-up';
}[] = [
  { key: 'ALL', label: 'All Markets', shortLabel: 'All', icon: 'layers' },
  { key: 'MAINBOARD', label: 'Mainboard', shortLabel: 'Mainboard', icon: 'briefcase' },
  { key: 'SME', label: 'SME', shortLabel: 'SME', icon: 'trending-up' },
];

export const IPO_HUB_SORT_OPTIONS: {
  key: IpoHubSortOption;
  label: string;
  sub: string;
  icon: 'calendar' | 'bar-chart-2' | 'zap';
}[] = [
  {
    key: 'DEFAULT',
    label: 'Timeline',
    sub: 'Upcoming, live, then closed',
    icon: 'calendar',
  },
  {
    key: 'GMP',
    label: 'Highest expected GMP',
    sub: 'Top profit potential first',
    icon: 'bar-chart-2',
  },
  {
    key: 'CLOSING_SOON',
    label: 'Closing soon',
    sub: 'Nearest closing date first',
    icon: 'zap',
  },
];

export interface IPOHubFilterSheetProps {
  visible: boolean;
  onClose: () => void;
  marketFilter: IpoHubMarketFilterOption;
  onChangeMarketFilter: (value: IpoHubMarketFilterOption) => void;
  onlyActiveGmp: boolean;
  onChangeOnlyActiveGmp: (value: boolean) => void;
  onlyClosingToday: boolean;
  onChangeOnlyClosingToday: (value: boolean) => void;
  sortBy: IpoHubSortOption;
  onChangeSortBy: (value: IpoHubSortOption) => void;
  onReset: () => void;
  onApply: () => void;
  activeTabLabel: string;
  activeTabMatchCount: number;
  totalMatchCount: number;
  counts: {
    all: number;
    mainboard: number;
    sme: number;
    positiveGmp: number;
    closingToday: number;
  };
}

/**
 * Redesigned IPO Hub Filter & Sort Sheet built on IPOVault's signature ScoopedBottomSheet.
 * Features live match counts, segment-colored market cards, interactive condition rows,
 * and descriptive sort radio options.
 */
export function IPOHubFilterSheet({
  visible,
  onClose,
  marketFilter,
  onChangeMarketFilter,
  onlyActiveGmp,
  onChangeOnlyActiveGmp,
  onlyClosingToday,
  onChangeOnlyClosingToday,
  sortBy,
  onChangeSortBy,
  onReset,
  onApply,
  activeTabLabel,
  activeTabMatchCount,
  totalMatchCount,
  counts,
}: IPOHubFilterSheetProps) {
  const colors = useColors();
  const isDark = useColorScheme() === 'dark';

  const activeFilterCount =
    (marketFilter !== 'ALL' ? 1 : 0) +
    (onlyActiveGmp ? 1 : 0) +
    (onlyClosingToday ? 1 : 0) +
    (sortBy !== 'DEFAULT' ? 1 : 0);

  const triggerSelectionHaptic = () => {
    try {
      void Haptics.selectionAsync();
    } catch {}
  };

  const getMarketAccent = (key: IpoHubMarketFilterOption) => {
    if (key === 'MAINBOARD') {
      return {
        color: isDark ? '#818CF8' : '#4F46E5',
        fill: 'rgba(79, 70, 229, 0.10)',
        iconBg: isDark ? 'rgba(129, 140, 248, 0.16)' : 'rgba(79, 70, 229, 0.12)',
        count: counts.mainboard,
      };
    }
    if (key === 'SME') {
      return {
        color: isDark ? '#F472B6' : '#EC4899',
        fill: 'rgba(236, 72, 153, 0.10)',
        iconBg: isDark ? 'rgba(244, 114, 182, 0.16)' : 'rgba(236, 72, 153, 0.12)',
        count: counts.sme,
      };
    }
    return {
      color: colors.primary,
      fill: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)',
      iconBg: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(17, 24, 39, 0.08)',
      count: counts.all,
    };
  };

  const ctaTitle =
    activeTabMatchCount === 1
      ? `Show 1 ${activeTabLabel} IPO`
      : `Show ${activeTabMatchCount} ${activeTabLabel} IPOs`;

  return (
    <ScoopedBottomSheet visible={visible} onClose={onClose} maxHeight="88%">
      {/* Sheet Header */}
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.foreground }]}>Filter & Sort</Text>

        {activeFilterCount > 0 && (
          <TouchableOpacity
            onPress={() => {
              onReset();
              try {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              } catch {}
            }}
            activeOpacity={0.75}
            hitSlop={8}
          >
            <Text style={[styles.resetLinkText, { color: colors.mutedForeground }]}>Reset</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Scrollable Sections */}
      <ScrollView
        style={{ flexShrink: 1, flexGrow: 0 }}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        bounces={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* 1. Market Segment Control */}
        <View style={styles.section}>
          <Text style={[styles.sectionEyebrow, { color: colors.mutedForeground }]}>
            SEGMENT
          </Text>
          <View
            style={[
              styles.segmentedTrack,
              {
                backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
                borderColor: colors.border,
              },
            ]}
          >
            {IPO_HUB_MARKET_OPTIONS.map((opt) => {
              const isSelected = marketFilter === opt.key;
              const accent = getMarketAccent(opt.key);
              return (
                <TouchableOpacity
                  key={opt.key}
                  activeOpacity={0.8}
                  onPress={() => {
                    onChangeMarketFilter(opt.key);
                    triggerSelectionHaptic();
                  }}
                  style={[
                    styles.segmentedTab,
                    isSelected && [
                      styles.segmentedTabActive,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                      },
                    ],
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentedLabel,
                      {
                        color: isSelected ? colors.foreground : colors.mutedForeground,
                        fontFamily: isSelected
                          ? DesignSystem.typography.fontSemiBold
                          : DesignSystem.typography.fontMedium,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {opt.label} ({accent.count})
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* 2. Quick Filters */}
        <View style={styles.section}>
          <Text style={[styles.sectionEyebrow, { color: colors.mutedForeground }]}>
            FILTERS
          </Text>
          <View
            style={[
              styles.groupedCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            {/* Positive GMP Only */}
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => {
                onChangeOnlyActiveGmp(!onlyActiveGmp);
                triggerSelectionHaptic();
              }}
              style={styles.toggleRow}
            >
              <View style={styles.rowTextCol}>
                <Text style={[styles.rowTitle, { color: colors.foreground }]}>
                  Positive GMP Only{' '}
                  <Text style={[styles.inlineCountMuted, { color: colors.mutedForeground }]}>
                    ({counts.positiveGmp})
                  </Text>
                </Text>
              </View>

              <IOSToggle
                value={onlyActiveGmp}
                onValueChange={(val) => {
                  onChangeOnlyActiveGmp(val);
                  triggerSelectionHaptic();
                }}
              />
            </TouchableOpacity>

            <View style={[styles.rowDivider, { backgroundColor: colors.border }]} />

            {/* Closing Today */}
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => {
                onChangeOnlyClosingToday(!onlyClosingToday);
                triggerSelectionHaptic();
              }}
              style={styles.toggleRow}
            >
              <View style={styles.rowTextCol}>
                <Text style={[styles.rowTitle, { color: colors.foreground }]}>
                  Closing Today{' '}
                  <Text style={[styles.inlineCountMuted, { color: colors.mutedForeground }]}>
                    ({counts.closingToday})
                  </Text>
                </Text>
              </View>

              <IOSToggle
                value={onlyClosingToday}
                onValueChange={(val) => {
                  onChangeOnlyClosingToday(val);
                  triggerSelectionHaptic();
                }}
              />
            </TouchableOpacity>
          </View>
        </View>

        {/* 3. Sort Order */}
        <View style={styles.section}>
          <Text style={[styles.sectionEyebrow, { color: colors.mutedForeground }]}>
            SORT BY
          </Text>
          <View
            style={[
              styles.groupedCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            {IPO_HUB_SORT_OPTIONS.map((opt, idx) => {
              const isSelected = sortBy === opt.key;
              return (
                <React.Fragment key={opt.key}>
                  {idx > 0 && (
                    <View style={[styles.rowDivider, { backgroundColor: colors.border }]} />
                  )}
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() => {
                      onChangeSortBy(opt.key);
                      triggerSelectionHaptic();
                    }}
                    style={styles.sortRow}
                  >
                    <View style={styles.rowTextCol}>
                      <Text
                        style={[
                          styles.rowTitle,
                          {
                            color: colors.foreground,
                            fontFamily: isSelected
                              ? DesignSystem.typography.fontSemiBold
                              : DesignSystem.typography.fontMedium,
                          },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </View>

                    {isSelected ? (
                      <Icon
                        name="check"
                        size={17}
                        color={colors.foreground}
                        strokeWidth={2.2}
                      />
                    ) : null}
                  </TouchableOpacity>
                </React.Fragment>
              );
            })}
          </View>
        </View>
      </ScrollView>

      {/* Sticky Footer CTA */}
      <View style={[styles.footer, { borderTopColor: colors.border }]}>
        <PrimaryCTAButton
          onPress={() => {
            onApply();
            try {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            } catch {}
          }}
          title={ctaTitle}
          style={{ width: '100%' }}
        />
      </View>
    </ScoopedBottomSheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: DesignSystem.spacing.xl,
    paddingTop: 2,
    paddingBottom: 12,
    gap: 12,
  },
  title: {
    fontSize: 18,
    fontFamily: DesignSystem.typography.fontSemiBold,
    letterSpacing: -0.3,
  },
  resetLinkText: {
    fontSize: 14,
    fontFamily: DesignSystem.typography.fontMedium,
  },
  scrollContent: {
    paddingHorizontal: DesignSystem.spacing.xl,
    paddingTop: 4,
    paddingBottom: 18,
    gap: 18,
  },
  section: {},
  sectionEyebrow: {
    fontSize: 11,
    fontFamily: DesignSystem.typography.fontSemiBold,
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  segmentedTrack: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  segmentedTab: {
    flex: 1,
    minHeight: 36,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  segmentedTabActive: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  segmentedLabel: {
    fontSize: 12.5,
  },
  groupedCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    minHeight: 52,
    gap: 12,
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    minHeight: 50,
    gap: 12,
  },
  rowTextCol: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: 15,
    fontFamily: DesignSystem.typography.fontMedium,
    letterSpacing: -0.1,
  },
  inlineCountMuted: {
    fontSize: 13.5,
    fontFamily: DesignSystem.typography.fontRegular,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
  },
  footer: {
    paddingHorizontal: DesignSystem.spacing.xl,
    paddingTop: 12,
    paddingBottom: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
