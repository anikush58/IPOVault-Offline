import React from 'react';
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useResponsiveDimensions } from '@/hooks/useResponsiveDimensions';

export interface IpoStatusBadgeMeta {
  label: string;
  bg: string;
  icon: 'clock' | 'zap' | 'calendar' | 'check-circle' | 'award' | 'lock';
}

export function getIpoStatusBadgeMeta(status?: string | null): IpoStatusBadgeMeta {
  const s = (status || '').toUpperCase().trim();
  if (s === 'CLOSING_TODAY') {
    return { label: 'Closing Today', bg: '#F59E0B', icon: 'clock' };
  }
  if (s === 'OPEN' || s === 'LIVE' || s === 'LIVE NOW' || s === 'ACTIVE') {
    return { label: 'Live Now', bg: '#10B981', icon: 'zap' };
  }
  if (s === 'UPCOMING') {
    return { label: 'Upcoming', bg: '#3B82F6', icon: 'calendar' };
  }
  if (s === 'ALLOTTED_AVAILABLE' || s === 'ALLOTMENT_OUT' || s === 'ALLOTTED') {
    return { label: 'Allotment Out', bg: '#06B6D4', icon: 'check-circle' };
  }
  if (s === 'ALLOTTED_PENDING' || s === 'ALLOTMENT_PENDING' || s === 'ALLOTMENT AWAITED') {
    return { label: 'Allotment Awaited', bg: '#F97316', icon: 'clock' };
  }
  if (s === 'LISTED' || s === 'LISTING_UPCOMING') {
    return { label: 'Listed', bg: '#8B5CF6', icon: 'award' };
  }
  return { label: 'Closed', bg: '#64748B', icon: 'lock' };
}

function getCompactBadgeMetrics(card: {
  badgePaddingH: number;
  badgePaddingV: number;
  badgeFontSize: number;
}) {
  return {
    paddingHorizontal: Math.max(4, Math.round(card.badgePaddingH * 0.6)),
    paddingVertical: Number(Math.max(1.5, card.badgePaddingV * 0.54).toFixed(1)),
    fontSize: Number(Math.max(8.5, card.badgeFontSize * 0.86).toFixed(1)),
    iconSize: 9,
    borderRadius: 5,
  };
}

export function IpoSegmentBadge({
  isSme,
  style,
  textStyle,
}: {
  isSme: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}) {
  const { card } = useResponsiveDimensions();
  const isDark = useColorScheme() === 'dark';
  const categoryBaseColor = isSme ? '#EC4899' : '#4F46E5';
  const categoryStrokeAndText = isDark ? (isSme ? '#F472B6' : '#818CF8') : categoryBaseColor;
  const categoryFill = isSme ? 'rgba(236, 72, 153, 0.10)' : 'rgba(79, 70, 229, 0.10)';
  const compactMetrics = getCompactBadgeMetrics(card);

  return (
    <View
      style={[
        styles.badgePill,
        styles.segmentPill,
        {
          paddingHorizontal: compactMetrics.paddingHorizontal,
          paddingVertical: compactMetrics.paddingVertical,
          borderRadius: compactMetrics.borderRadius,
          backgroundColor: categoryFill,
          borderColor: categoryStrokeAndText,
        },
        style,
      ]}
    >
      <Text
        style={[
          styles.badgeText,
          { color: categoryStrokeAndText, fontSize: compactMetrics.fontSize },
          textStyle,
        ]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.12}
      >
        {isSme ? 'SME' : 'Mainboard'}
      </Text>
    </View>
  );
}

export function IpoStatusBadge({
  status,
  statusLabelOverride,
  compact = false,
  style,
}: {
  status?: string | null;
  statusLabelOverride?: string;
  compact?: boolean;
  style?: ViewStyle;
}) {
  const { card, isNarrow } = useResponsiveDimensions();
  const meta = getIpoStatusBadgeMeta(status);
  const label = statusLabelOverride || meta.label;
  const compactMetrics = getCompactBadgeMetrics(card);
  const padH = compact ? compactMetrics.paddingHorizontal : card.badgePaddingH;
  const padV = compact ? compactMetrics.paddingVertical : card.badgePaddingV;
  const fontSize = compact ? compactMetrics.fontSize : card.badgeFontSize;
  const iconSize = compact ? compactMetrics.iconSize : isNarrow ? 10 : 11;

  return (
    <View
      style={[
        styles.badgePill,
        styles.statusPill,
        {
          paddingHorizontal: padH,
          paddingVertical: padV,
          borderRadius: compact ? compactMetrics.borderRadius : 6,
          gap: compact ? 3 : 4,
          backgroundColor: meta.bg,
          borderColor: meta.bg,
        },
        style,
      ]}
    >
      <Feather name={meta.icon} size={iconSize} color="#FFFFFF" />
      <Text
        style={[styles.badgeText, { fontSize }]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.12}
      >
        {label}
      </Text>
    </View>
  );
}

export function IpoBadgesRow({
  isSme,
  status,
  statusLabelOverride,
  compactStatus = false,
  style,
}: {
  isSme: boolean;
  status?: string | null;
  statusLabelOverride?: string;
  compactStatus?: boolean;
  style?: ViewStyle;
}) {
  const { isNarrow } = useResponsiveDimensions();

  return (
    <View style={[styles.badgesRow, { gap: isNarrow ? 3.5 : 5 }, style]}>
      <IpoSegmentBadge isSme={isSme} />
      <IpoStatusBadge
        status={status}
        statusLabelOverride={statusLabelOverride}
        compact={compactStatus}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  badgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  badgePill: {
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentPill: {
    borderRadius: 5,
  },
  statusPill: {
    flexDirection: 'row',
    gap: 4,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
});
