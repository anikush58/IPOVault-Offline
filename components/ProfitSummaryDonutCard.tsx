import React, { useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import { Feather } from '@expo/vector-icons';
import { ScoopedBottomSheet } from '@/components/ui/ScoopedBottomSheet';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { formatCurrency } from '@/utils/formatters';

type Props = {
  grossProfit: number;
  holdingProfit: number;
  totalCharges: number;
  netRealizedProfit: number;
  totalTax?: number;
  totalUserCut?: number;
  vsLastMonthPct?: number;
  isVsLastMonthUp?: boolean;
  selectedPeriod?: string;
  onPeriodChange?: (period: string) => void;
  onExportPdf?: () => void;
  exportingPdf?: boolean;
};

const PERIOD_OPTIONS = ['This Month', 'Last Month', 'This Year', 'All Time'];

export function ProfitSummaryDonutCard({
  grossProfit,
  holdingProfit,
  totalCharges,
  netRealizedProfit,
  totalTax = 0,
  totalUserCut = 0,
  vsLastMonthPct = 0,
  isVsLastMonthUp = true,
  selectedPeriod = 'This Month',
  onPeriodChange,
  onExportPdf,
  exportingPdf = false,
}: Props) {
  const colors = useColors();
  const { width: windowWidth } = useWindowDimensions();
  const svgSize = windowWidth < 360 ? 150 : (windowWidth < 390 ? 175 : 200);
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const [showPeriodModal, setShowPeriodModal] = useState(false);

  // Semantic Color Tokens
  const COLOR_GROSS = colors.positive;
  const COLOR_CHARGES = colors.negative;
  const COLOR_NET = colors.positive;

  const isEmptyState = grossProfit <= 0 && totalCharges <= 0 && netRealizedProfit <= 0 && holdingProfit <= 0;

  // Percentage Calculations
  const grossProfitVal = Math.max(0, grossProfit);
  const chargesVal = Math.max(0, totalCharges);
  const netRealizedVal = Math.max(0, netRealizedProfit);
  const holdingVal = Math.max(0, holdingProfit);

  const chargesPct = grossProfitVal > 0 ? ((chargesVal / grossProfitVal) * 100).toFixed(1) : '0.0';
  const netPct = grossProfitVal > 0 ? ((netRealizedVal / grossProfitVal) * 100).toFixed(1) : '0.0';
  const holdingPct = grossProfitVal > 0 ? ((holdingVal / grossProfitVal) * 100).toFixed(1) : '0.0';

  // SVG Geometry
  const radius = 60;
  const strokeWidth = 25;
  const circumference = 2 * Math.PI * radius; // ~376.99

  // Calculate rotation so Yellow Arc (Charges) is ALWAYS centered at 180° (9 o'clock / Left side)
  const yellowRotation = useMemo(() => {
    if (isEmptyState) return -90;
    const totalSum = chargesVal + netRealizedVal;
    if (totalSum <= 0) return -90;

    const fractionCharges = chargesVal / totalSum;
    // 180° is 9 o'clock in SVG rotation space
    return 180 - (fractionCharges * 180);
  }, [isEmptyState, chargesVal, netRealizedVal]);

  const chartArcs = useMemo(() => {
    if (isEmptyState) return [];

    const totalSum = chargesVal + netRealizedVal;
    if (totalSum <= 0) return [];

    const fractionCharges = chargesVal / totalSum;
    const fractionNet = netRealizedVal / totalSum;

    const gap = totalCharges > 0 && netRealizedProfit > 0 ? 5 : 0;

    const lenCharges = Math.max(0, fractionCharges * circumference - gap);
    const lenNet = Math.max(0, fractionNet * circumference - gap);

    const dashCharges = `${lenCharges} ${circumference - lenCharges}`;
    const dashNet = `${lenNet} ${circumference - lenNet}`;

    const offsetNet = -(fractionCharges * circumference);

    return [
      { color: COLOR_CHARGES, strokeDash: dashCharges, offset: 0 },
      { color: COLOR_NET, strokeDash: dashNet, offset: offsetNet },
    ];
  }, [isEmptyState, chargesVal, netRealizedVal, circumference, COLOR_CHARGES, COLOR_NET, totalCharges, netRealizedProfit]);

  const lineColor = colors.border;

  return (
    <View style={styles.wrapper}>
      {/* ── Main Top Card ── */}
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
          },
        ]}
      >
        {/* Card Header: Title, Export PDF Pill & Date Selector Pill */}
        <View style={styles.cardHeader}>
          <View style={{ flex: 1, marginRight: 8 }}>
            <Text style={[styles.cardTitle, { color: colors.foreground }]} numberOfLines={1}>PROFIT SUMMARY</Text>
            <Text style={[styles.cardSubtitle, { color: colors.mutedForeground }]} numberOfLines={1}>Overview of your P&L</Text>
          </View>

          <View style={styles.headerPillsRow}>
            {onExportPdf && (
              <TouchableOpacity
                activeOpacity={0.75}
                disabled={exportingPdf}
                onPress={onExportPdf}
                accessibilityLabel="Export PDF Report"
                style={[
                  styles.periodPill,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    opacity: exportingPdf ? 0.65 : 1,
                  },
                ]}
              >
                {exportingPdf ? (
                  <ActivityIndicator size="small" color={colors.foreground} />
                ) : (
                  <>
                    <Feather name="download" size={12} color={colors.foreground} />
                    <Text style={[styles.periodText, { color: colors.foreground }]}>PDF</Text>
                  </>
                )}
              </TouchableOpacity>
            )}

            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setShowPeriodModal(true)}
              style={[
                styles.periodPill,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.periodText, { color: colors.foreground }]}>{selectedPeriod}</Text>
              <Feather name="chevron-down" size={13} color={colors.mutedForeground} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Gross Profit Callout Top Center */}
        <View style={styles.grossHeaderBlock}>
          <Text style={[styles.grossLabel, { color: colors.mutedForeground }]}>GROSS PROFIT</Text>
          <Text
            style={[
              styles.grossValue,
              {
                color: grossProfit > 0 ? COLOR_GROSS : grossProfit < 0 ? colors.negative : colors.foreground,
              },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            maxFontSizeMultiplier={1.2}
          >
            {formatCurrency(grossProfit)}
          </Text>
          <View style={styles.vsRow}>
            {isEmptyState || vsLastMonthPct === 0 ? (
              <Text style={[styles.vsText, { color: colors.mutedForeground }]}>— 0.0% vs last month</Text>
            ) : (
              <Text style={[styles.vsText, { color: isVsLastMonthUp ? COLOR_GROSS : colors.negative }]}>
                {isVsLastMonthUp ? '▲' : '▼'} {vsLastMonthPct.toFixed(1)}% <Text style={{ color: colors.mutedForeground }}>vs last month</Text>
              </Text>
            )}
          </View>
        </View>

        {/* ── 3-Column Visual Layout (Left Callout | Donut SVG + Lines | Right Callout) ── */}
        <View style={styles.chartRow}>
          {/* Left Column: Charges Callout */}
          <View style={styles.leftCalloutCol}>
            <View style={styles.calloutHeaderRow}>
              <Text style={[styles.calloutTitle, { color: colors.mutedForeground }]}>CHARGES</Text>
              <View style={[styles.dot, { backgroundColor: COLOR_CHARGES }]} />
            </View>

            <Text
              style={[styles.calloutAmount, { color: COLOR_CHARGES }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              maxFontSizeMultiplier={1.2}
            >
              {formatCurrency(totalCharges)}
            </Text>

            <Text style={styles.calloutSub}>
              <Text style={[styles.pctBold, { color: COLOR_CHARGES }]}>{chargesPct}%</Text>{' '}
              <Text style={[styles.pctGray, { color: colors.mutedForeground }]}>of gross profit</Text>
            </Text>
          </View>

          {/* Center Column: SVG Donut & Stepped Pointer Lines */}
          <View style={[styles.svgContainer, { width: svgSize, height: svgSize }]}>
            <Svg width={svgSize} height={svgSize} viewBox="0 0 200 200">
              {/* 1. Background Track & Rotated Arcs (Rendered Underneath) */}
              <G rotation={yellowRotation} origin="100, 100">
                <Circle
                  cx="100"
                  cy="100"
                  r={radius}
                  stroke={isEmptyState ? (isDark ? 'rgba(255,255,255,0.08)' : '#EAEFF5') : (isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9')}
                  strokeWidth={strokeWidth}
                  fill="transparent"
                />

                {/* Populated Arcs */}
                {chartArcs.map((arc, idx) => (
                  <Circle
                    key={idx}
                    cx="100"
                    cy="100"
                    r={radius}
                    stroke={arc.color}
                    strokeWidth={strokeWidth}
                    strokeDasharray={arc.strokeDash}
                    strokeDashoffset={arc.offset}
                    strokeLinecap="round"
                    fill="transparent"
                  />
                ))}
              </G>

              {/* 2. Left Stepped Pointer Line (Charges) aligned at y = 42.5 */}
              <Path d="M 6 42.5 L 15.6 42.5 L 21.2 100 L 26.25 100" fill="none" stroke={COLOR_CHARGES} strokeWidth="1.25" />
              <Circle cx="26.25" cy="100" r="3.5" fill={COLOR_CHARGES} />

              {/* 3. Right Stepped Pointer Line (Net Profit) aligned at y = 42.5 */}
              <Path d="M 194 42.5 L 184.4 42.5 L 178.8 100 L 173.75 100" fill="none" stroke={COLOR_NET} strokeWidth="1.25" />
              <Circle cx="173.75" cy="100" r="3.5" fill={COLOR_NET} />
            </Svg>

            {/* Donut Center Overlay */}
            <View style={styles.donutCenterContent}>
              <Text
                style={[
                  styles.donutCenterValue,
                  { color: isEmptyState ? colors.mutedForeground : colors.foreground },
                ]}
              >
                {isEmptyState ? '—' : `${netPct}%`}
              </Text>
              <Text style={[styles.donutCenterLabel, { color: colors.mutedForeground }]}>
                {isEmptyState ? 'NO DATA' : 'NET'}
              </Text>
            </View>
          </View>

          {/* Right Column: Net Profit Callout */}
          <View style={styles.rightCalloutCol}>
            <View style={styles.calloutHeaderRowRight}>
              <View style={[styles.dot, { backgroundColor: COLOR_NET }]} />
              <Text style={[styles.calloutTitle, { color: colors.mutedForeground }]}>
                NET PROFIT
              </Text>
            </View>

            <Text
              style={[styles.calloutAmountRight, { color: COLOR_NET }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              maxFontSizeMultiplier={1.2}
            >
              {formatCurrency(netRealizedProfit)}
            </Text>

            <Text style={styles.calloutSubRight}>
              <Text style={[styles.pctBold, { color: COLOR_NET }]}>{netPct}%</Text>{' '}
              <Text style={[styles.pctGray, { color: colors.mutedForeground }]}>of gross profit</Text>
            </Text>
          </View>
        </View>

        {/* ── Empty State Text Block (Shifted below Donut Chart) ── */}
        {isEmptyState && (
          <View style={styles.emptyTextBlock}>
            <Text style={[styles.emptyTextTitle, { color: colors.foreground }]}>
              No sales data
            </Text>
            <Text style={[styles.emptyTextSub, { color: colors.mutedForeground }]}>
              Start investing to see your performance
            </Text>
          </View>
        )}

        {/* ── Charges Breakdown Section (Hairline separated) ── */}
        <View style={[styles.sectionDividerBlock, { borderTopColor: colors.border }]}>
          <View style={styles.chargesHeaderRow}>
            <Text style={[styles.chargesHeaderTitle, { color: colors.mutedForeground }]}>CHARGES BREAKDOWN</Text>
            <Text style={[styles.chargesTotalText, { color: COLOR_CHARGES }]}>
              Total {formatCurrency(totalCharges)}
            </Text>
          </View>

          <View style={styles.chargesSubRow}>
            <View style={styles.chargesSubCell}>
              <Text style={[styles.chargesSubLabel, { color: colors.mutedForeground }]}>STCG Tax (20%)</Text>
              <Text style={[styles.chargesSubVal, { color: colors.foreground }]}>
                {formatCurrency(totalTax)}
              </Text>
            </View>

            <View style={[styles.chargesSubDivider, { backgroundColor: colors.border }]} />

            <View style={styles.chargesSubCell}>
              <Text style={[styles.chargesSubLabel, { color: colors.mutedForeground }]}>User Cut</Text>
              <Text style={[styles.chargesSubVal, { color: colors.foreground }]}>
                {formatCurrency(totalUserCut)}
              </Text>
            </View>
          </View>
        </View>

        {/* ── Holding Section (Hairline separated) ── */}
        <View style={[styles.sectionDividerBlock, { borderTopColor: colors.border, paddingBottom: 0 }]}>
          <View style={styles.chargesHeaderRow}>
            <Text style={[styles.chargesHeaderTitle, { color: colors.mutedForeground }]}>UNREALIZED (HOLDING)</Text>
            <Text style={[styles.holdingMetaText, { color: colors.mutedForeground }]}>
              {holdingPct}% of gross
            </Text>
          </View>

          <View style={styles.holdingRow}>
            <Text
              style={[
                styles.holdingValText,
                {
                  color:
                    holdingProfit > 0
                      ? colors.positive
                      : holdingProfit < 0
                      ? colors.negative
                      : colors.foreground,
                },
              ]}
            >
              {holdingProfit > 0 ? '+' : ''}
              {formatCurrency(holdingProfit)}
            </Text>
            <Text style={[styles.holdingSubText, { color: colors.mutedForeground }]}>
              Open positions estimate
            </Text>
          </View>
        </View>
      </View>

      {/* ── Period Selector Bottom Sheet ── */}
      <ScoopedBottomSheet
        visible={showPeriodModal}
        onClose={() => setShowPeriodModal(false)}
        maxHeight="55%"
      >
        <View style={[styles.sheetHeader, { borderBottomColor: colors.border }]}>
          <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Select Period</Text>
        </View>

        <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {[
            { id: 'All Time', label: 'All Time', sub: 'Complete historical performance' },
            { id: 'This Month', label: 'This Month', sub: 'Performance for current month' },
            { id: 'Last Month', label: 'Last Month', sub: 'Performance for previous month' },
            { id: 'This Year', label: 'This Year', sub: 'Performance for current year' },
          ].map((opt, idx, arr) => {
            const isSelected = selectedPeriod === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                onPress={() => {
                  onPeriodChange?.(opt.id);
                  setShowPeriodModal(false);
                }}
                activeOpacity={0.7}
                style={[
                  styles.sheetOption,
                  {
                    borderBottomColor: colors.border,
                    borderBottomWidth: idx === arr.length - 1 ? 0 : StyleSheet.hairlineWidth,
                  },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      styles.sheetOptionTitle,
                      {
                        color: colors.foreground,
                        fontFamily: isSelected ? 'GoogleSansFlex_700Bold' : 'GoogleSansFlex_500Medium',
                      },
                    ]}
                  >
                    {opt.label}
                  </Text>
                  <Text style={[styles.sheetOptionSub, { color: colors.mutedForeground }]}>
                    {opt.sub}
                  </Text>
                </View>
                {isSelected && <Feather name="check" size={17} color={colors.foreground} />}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </ScoopedBottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 16,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  cardTitle: {
    fontSize: 16,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.2,
  },
  cardSubtitle: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 2,
  },
  headerPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  periodPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 9999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  periodText: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  grossHeaderBlock: {
    alignItems: 'center',
    marginBottom: 8,
  },
  grossLabel: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.6,
  },
  grossValue: {
    fontSize: 32,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.5,
    marginVertical: 2,
  },
  vsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  vsText: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  chartRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginTop: -2,
    marginBottom: 0,
    height: 200,
  },
  leftCalloutCol: {
    flex: 1,
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
    paddingRight: 0,
    paddingTop: 35,
  },
  rightCalloutCol: {
    flex: 1,
    justifyContent: 'flex-start',
    alignItems: 'flex-start',
    paddingLeft: 0,
    paddingTop: 35,
  },
  calloutHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 5,
  },
  calloutHeaderRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    justifyContent: 'flex-start',
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  calloutTitle: {
    fontSize: 9.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.5,
  },
  calloutLine: {
    height: 1.2,
    width: '100%',
    marginTop: 4,
    marginBottom: 6,
  },
  calloutAmount: {
    fontSize: 20,
    fontFamily: 'GoogleSansFlex_700Bold',
    marginTop: 4,
    textAlign: 'right',
  },
  calloutAmountRight: {
    fontSize: 20,
    fontFamily: 'GoogleSansFlex_700Bold',
    marginTop: 4,
    textAlign: 'left',
  },
  calloutSub: {
    marginTop: 2,
    textAlign: 'right',
  },
  calloutSubRight: {
    marginTop: 2,
    textAlign: 'left',
  },
  pctBold: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  pctGray: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_400Regular',
  },
  svgContainer: {
    width: 200,
    height: 200,
    alignItems: 'center',
    justifyContent: 'center',
  },
  donutCenterContent: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    width: 96,
  },
  donutCenterValue: {
    fontSize: 17,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.3,
  },
  donutCenterLabel: {
    fontSize: 9,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 0.7,
    marginTop: 1,
  },
  emptyTextBlock: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
    marginTop: -8,
    marginBottom: 8,
  },
  emptyTextTitle: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_700Bold',
    textAlign: 'center',
  },
  emptyTextSub: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    textAlign: 'center',
    marginTop: 2,
  },
  sectionDividerBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
    paddingBottom: 12,
  },
  chargesHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  chargesHeaderTitle: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.6,
  },
  chargesTotalText: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  holdingMetaText: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  chargesSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chargesSubCell: {
    flex: 1,
  },
  chargesSubLabel: {
    fontSize: 10.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginBottom: 2,
  },
  chargesSubVal: {
    fontSize: 13.5,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  chargesSubDivider: {
    width: StyleSheet.hairlineWidth,
    height: 24,
    marginHorizontal: 14,
  },
  holdingRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  holdingValText: {
    fontSize: 20,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.3,
  },
  holdingSubText: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
  },
  sheetHeader: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetTitle: {
    fontSize: 16,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.3,
  },
  sheetOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 20,
    gap: 12,
  },
  sheetOptionTitle: {
    fontSize: 14.5,
  },
  sheetOptionSub: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 2,
  },
});

