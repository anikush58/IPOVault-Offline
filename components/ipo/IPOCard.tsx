import React from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useResponsiveDimensions } from '@/hooks/useResponsiveDimensions';
import { getIpoCardLogoMetrics } from '@/utils/responsive';
import { IPOMasterRecord } from '@/services/ipo/types';
import { formatIssueSize, getResolvedLogoUrl } from '@/utils/formatters';
import { useCompare } from '@/context/CompareContext';
import { useAppExperience } from '@/context/AppExperienceContext';
import { useDB } from '@/context/DBContext';
import * as WebBrowser from 'expo-web-browser';
import { calculateNormalizedIPOStatus, getLifecycleStatusLabel } from '@/services/ipo/statusNormalizer';
import { getRegistrarConfig } from '@/services/allotment/registrarConfig';
import { PrimaryCTAButton } from '@/components/ui/PrimaryCTAButton';

const AVATAR_PALETTES: [string, string][] = [
  ['#8B5CF6', '#6D28D9'], // Purple
  ['#10B981', '#047857'], // Emerald
  ['#3B82F6', '#1D4ED8'], // Blue
  ['#F59E0B', '#B45309'], // Amber
  ['#EC4899', '#BE185D'], // Pink
  ['#6366F1', '#4338CA'], // Indigo
  ['#14B8A6', '#0F766E'], // Teal
  ['#F43F5E', '#BE123C'], // Rose
];

function getAvatarGradient(name: string): [string, string] {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % AVATAR_PALETTES.length;
  return AVATAR_PALETTES[index];
}

type Props = {
  ipo: IPOMasterRecord;
  onPress: (ipo: IPOMasterRecord) => void;
  onToggleFavorite: (id: string, isFav: boolean) => void;
  onLongPress?: (ipo: IPOMasterRecord) => void;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseDateComponents(str?: string | null): { day: number; month: string; monthIdx: number } | null {
  if (!str) return null;
  const clean = str.trim();
  if (!clean || clean.toUpperCase() === 'TBA' || clean.toUpperCase() === 'N/A') return null;

  // DD-MM-YYYY or DD/MM/YYYY
  if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(clean)) {
    const parts = clean.split(/[-/]/);
    const day = parseInt(parts[0], 10);
    const monthIdx = parseInt(parts[1], 10) - 1;
    if (!isNaN(day) && monthIdx >= 0 && monthIdx < 12) {
      return { day, month: MONTHS[monthIdx], monthIdx };
    }
  }

  // YYYY-MM-DD or ISO string
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(clean)) {
    const datePart = clean.split('T')[0];
    const parts = datePart.split(/[-/]/);
    const day = parseInt(parts[2], 10);
    const monthIdx = parseInt(parts[1], 10) - 1;
    if (!isNaN(day) && monthIdx >= 0 && monthIdx < 12) {
      return { day, month: MONTHS[monthIdx], monthIdx };
    }
  }

  const d = new Date(clean);
  if (!isNaN(d.getTime())) {
    return { day: d.getDate(), month: MONTHS[d.getMonth()], monthIdx: d.getMonth() };
  }
  return null;
}

function formatSingleDate(dateStr?: string | null): string {
  if (!dateStr) return 'TBA';
  const parsed = parseDateComponents(dateStr);
  if (parsed) {
    return `${parsed.day} ${parsed.month}`;
  }
  return dateStr.trim() || 'TBA';
}

function formatApplyDates(openDate?: string | null, closeDate?: string | null): string {
  if (!openDate && !closeDate) return 'TBA';
  const o = parseDateComponents(openDate);
  const c = parseDateComponents(closeDate);

  if (o && c) {
    if (o.monthIdx === c.monthIdx) {
      if (o.day === c.day) {
        return `${o.day} ${o.month}`;
      }
      return `${o.day} - ${c.day} ${o.month}`;
    }
    return `${o.day} ${o.month} - ${c.day} ${c.month}`;
  }
  if (o) return `${o.day} ${o.month}`;
  if (c) return `${c.day} ${c.month}`;
  return 'TBA';
}

export const IPOCard = React.memo(function IPOCard({ ipo, onPress, onToggleFavorite, onLongPress }: Props) {
  const colors = useColors();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const responsive = useResponsiveDimensions();
  const { card, isNarrow } = responsive;
  const router = useRouter();
  const { isInCompare, toggleCompare } = useCompare();
  const { isPro } = useAppExperience();
  const { applications } = useDB();
  const [logoError, setLogoError] = React.useState(false);

  React.useEffect(() => {
    setLogoError(false);
  }, [ipo.logo_url]);

  const isFav = ipo.is_favorite === 1;
  const isCompared = isInCompare(ipo.id);

  const companyNameStr = ipo.company_name || ipo.ipo_name || 'IPO';
  const avatarGradient = getAvatarGradient(companyNameStr);
  const resolvedLogo = getResolvedLogoUrl(ipo.logo_url, ipo.website, companyNameStr);

  const ipoSymbol = (ipo.symbol || '').trim().toUpperCase();
  const ipoCompName = (companyNameStr || '').trim().toLowerCase();
  const ipoId = ipo.id;

  const ipoApps = React.useMemo(() => {
    return (applications || []).filter((a) => {
      if (a.status === 'Cancelled') return false;
      if (ipoId && a.ipo_id === ipoId) return true;
      if (ipoSymbol && (a as any).symbol && String((a as any).symbol).trim().toUpperCase() === ipoSymbol) return true;
      if (ipoCompName && a.ipo_name && a.ipo_name.trim().toLowerCase() === ipoCompName) return true;
      return false;
    });
  }, [applications, ipoId, ipoSymbol, ipoCompName]);

  const appliedCount = ipoApps.length;
  const allottedCount = React.useMemo(() => {
    return ipoApps.filter(
      (a) =>
        a.status === 'Allotted' ||
        a.status === 'Partially Allotted' ||
        a.status === 'Holding' ||
        a.status === 'Sold'
    ).length;
  }, [ipoApps]);

  // Format Price Band
  const priceBandText = React.useMemo(() => {
    const formatIntVal = (v: any) => {
      if (v == null || v === '') return null;
      const n = typeof v === 'number' ? v : parseFloat(String(v));
      if (isNaN(n)) return null;
      return Math.round(n);
    };
    const low = formatIntVal(ipo.price_band_min);
    const high = formatIntVal(ipo.price_band_max);
    if (low && high) {
      if (low === high) {
        return `₹${high}`;
      }
      return `₹${low} - ₹${high}`;
    }
    if (high) return `₹${high}`;
    if (low) return `₹${low}`;
    return 'TBA';
  }, [ipo.price_band_min, ipo.price_band_max]);

  // Issue Type (SME vs Mainboard)
  const isSme = (ipo.issue_type || '').toUpperCase().includes('SME');
  const issueTypeLabel = isSme ? 'SME' : 'Mainboard';
  const logoMetrics = getIpoCardLogoMetrics(card.logoSize);
  const categoryBaseColor = isSme ? '#EC4899' : '#4F46E5';
  const categoryStrokeAndText = isDark ? (isSme ? '#F472B6' : '#818CF8') : categoryBaseColor;
  const categoryFill = isSme ? 'rgba(236, 72, 153, 0.10)' : 'rgba(79, 70, 229, 0.10)';
  const categoryPadH = Math.max(4, Math.round(card.badgePaddingH * 0.6));
  const categoryPadV = Number(Math.max(1.5, card.badgePaddingV * 0.54).toFixed(1));
  const categoryFontSize = Number(Math.max(8.5, card.badgeFontSize * 0.86).toFixed(1));

  // Calculated min investment amount
  const lotValue = React.useMemo(() => {
    const p = ipo.price_band_max || ipo.price_band_min;
    if (p && ipo.lot_size) {
      return p * ipo.lot_size;
    }
    return null;
  }, [ipo.price_band_max, ipo.price_band_min, ipo.lot_size]);

  // Fallback Initials
  const initials = companyNameStr
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  const handleFavoritePress = (e: any) => {
    e.stopPropagation?.();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onToggleFavorite(ipo.id, !isFav);
  };

  const handleLongPressCard = () => {
    if (onLongPress) {
      onLongPress(ipo);
    } else {
      toggleCompare(ipo.id);
    }
  };

  // Status computation
  const normStatus = calculateNormalizedIPOStatus(ipo);
  const isClosingToday = normStatus === 'CLOSING_TODAY';
  const isOpen = normStatus === 'OPEN';
  const isAllotmentOut = normStatus === 'ALLOTTED_AVAILABLE';
  const isListed = normStatus === 'LISTED' || normStatus === 'LISTING_UPCOMING';
  const isAllotmentPending = normStatus === 'ALLOTTED_PENDING';
  const isClosed = normStatus === 'CLOSED' || isAllotmentPending;
  const isUpcoming = normStatus === 'UPCOMING';

  // GMP Text & Calculation
  const gmpAmt = ipo.gmp_amount != null ? Math.round(ipo.gmp_amount) : null;
  const gmpPct = ipo.gmp_percent != null ? ipo.gmp_percent : null;
  const hasGmp = gmpAmt != null || gmpPct != null;

  const gmpDisplay = React.useMemo(() => {
    if (gmpAmt != null) {
      const pctStr = gmpPct != null ? ` (${gmpPct > 0 ? '' : ''}${Math.round(gmpPct)}%)` : '';
      return `₹${gmpAmt}${pctStr}`;
    }
    if (gmpPct != null) {
      return `${gmpPct > 0 ? '+' : ''}${Math.round(gmpPct)}%`;
    }
    return '—';
  }, [gmpAmt, gmpPct]);

  const gmpColor = hasGmp ? ((gmpAmt || gmpPct || 0) >= 0 ? '#10B981' : '#EF4444') : colors.mutedForeground;

  // Subscription Display
  const subDisplay = React.useMemo(() => {
    const sub = ipo.total_sub != null ? ipo.total_sub : ipo.qib_sub;
    if (sub != null && !isNaN(Number(sub))) {
      return `${Number(sub).toFixed(2)}x`;
    }
    return '—';
  }, [ipo.total_sub, ipo.qib_sub]);

  // Dynamic Dates and Labels
  let dateColLabel = 'Apply Dates';
  let dateColValue = formatApplyDates(ipo.open_date, ipo.close_date);
  let dateColColor = colors.foreground;

  if (isListed) {
    const showTracking = isPro || appliedCount > 0;
    dateColLabel = showTracking ? 'Allotted' : 'Listing Date';
    dateColValue = showTracking ? `${allottedCount}` : formatSingleDate(ipo.listing_date);
    if (showTracking && allottedCount > 0) {
      dateColColor = '#10B981';
    }
  } else if (isClosed) {
    const showTracking = isPro || appliedCount > 0;
    dateColLabel = showTracking ? 'Applied' : 'Allotment Date';
    dateColValue = showTracking ? `${appliedCount}` : formatSingleDate(ipo.allotment_date);
  }

  // Button Label & Action
  const buttonLabel = React.useMemo(() => {
    if (isAllotmentOut) return 'Check';
    if (isAllotmentPending) return 'Registrar';
    if (isListed) return 'Details';
    if (isClosed) return 'Details';
    if (isUpcoming) return 'View';
    return 'Apply Now';
  }, [isAllotmentOut, isAllotmentPending, isListed, isClosed, isUpcoming]);

  const handleButtonPress = (e: any) => {
    e.stopPropagation?.();
    if (isAllotmentOut) {
      router.push({
        pathname: '/allotment-checker',
        params: { ipoId: ipo.id },
      } as any);
    } else if (isAllotmentPending) {
      const config = getRegistrarConfig(ipo.registrar || ipo.ipo_name);
      void WebBrowser.openBrowserAsync(config.url, {
        showTitle: true,
        enableBarCollapsing: true,
      });
    } else {
      onPress(ipo);
    }
  };

  return (
    <TouchableOpacity
      onPress={() => onPress(ipo)}
      onLongPress={handleLongPressCard}
      delayLongPress={250}
      activeOpacity={0.88}
      style={[
        styles.card,
        {
          marginHorizontal: card.marginHorizontal,
          marginBottom: card.marginBottom,
          backgroundColor: colors.card,
          borderColor: isCompared ? colors.primary : colors.border,
        },
        isCompared && { borderWidth: 1.5 },
      ]}
    >
      {/* Top Header: Logo + (Title & Status on top, Category badge below) */}
      <View style={[styles.cardHeaderRow, { paddingHorizontal: isNarrow ? 7 : 9 }]}>
        <View
          style={[
            styles.logoWrap,
            {
              width: logoMetrics.size,
              height: logoMetrics.size,
              borderRadius: logoMetrics.radius,
              marginRight: isNarrow ? 9 : 11,
              backgroundColor: '#FFFFFF',
              borderColor: isDark ? '#334155' : '#E2E8F0',
            },
          ]}
        >
          {resolvedLogo && !logoError ? (
            <Image
              source={{ uri: resolvedLogo }}
              style={styles.logoImage}
              resizeMode="contain"
              onError={() => setLogoError(true)}
            />
          ) : (
            <LinearGradient
              colors={avatarGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.avatar}
            >
              <Text style={[styles.avatarText, { fontSize: logoMetrics.avatarFontSize }]}>{initials}</Text>
            </LinearGradient>
          )}
        </View>

        <View style={styles.titleAndPriceWrap}>
          <View style={styles.titleAndBadgesRow}>
            <Text
              style={[styles.companyTitle, { color: colors.foreground, fontSize: card.titleFontSize }]}
              numberOfLines={1}
              ellipsizeMode="tail"
              maxFontSizeMultiplier={1.2}
            >
              {companyNameStr}
            </Text>

            {/* Right Status Badge */}
            <View style={[styles.badgesRow, { gap: isNarrow ? 3.5 : 5 }]}>
              {/* Status Pill */}
              <View
                style={[
                  styles.statusPill,
                  {
                    paddingHorizontal: card.badgePaddingH,
                    paddingVertical: card.badgePaddingV,
                  },
                  isClosingToday
                    ? {
                        backgroundColor: '#F59E0B',
                        borderColor: '#F59E0B',
                      }
                    : isOpen
                    ? {
                        backgroundColor: '#10B981',
                        borderColor: '#10B981',
                      }
                    : isUpcoming
                    ? {
                        backgroundColor: '#3B82F6',
                        borderColor: '#3B82F6',
                      }
                    : isAllotmentOut
                    ? {
                        backgroundColor: '#06B6D4',
                        borderColor: '#06B6D4',
                      }
                    : isListed
                    ? {
                        backgroundColor: '#8B5CF6',
                        borderColor: '#8B5CF6',
                      }
                    : isAllotmentPending
                    ? {
                        backgroundColor: '#F97316',
                        borderColor: '#F97316',
                      }
                    : {
                        backgroundColor: '#64748B',
                        borderColor: '#64748B',
                      },
                ]}
              >
                {isClosingToday && (
                  <Feather
                    name="clock"
                    size={isNarrow ? 10 : 11}
                    color="#FFFFFF"
                    style={{ marginRight: 2 }}
                  />
                )}
                {isOpen && (
                  <Feather
                    name="zap"
                    size={isNarrow ? 10 : 11}
                    color="#FFFFFF"
                    style={{ marginRight: 2 }}
                  />
                )}
                {isUpcoming && (
                  <Feather
                    name="calendar"
                    size={isNarrow ? 10 : 11}
                    color="#FFFFFF"
                    style={{ marginRight: 2 }}
                  />
                )}
                {isAllotmentOut && (
                  <Feather
                    name="check-circle"
                    size={isNarrow ? 10 : 11}
                    color="#FFFFFF"
                    style={{ marginRight: 2 }}
                  />
                )}
                {isListed && (
                  <Feather
                    name="award"
                    size={isNarrow ? 10 : 11}
                    color="#FFFFFF"
                    style={{ marginRight: 2 }}
                  />
                )}
                {isAllotmentPending && (
                  <Feather
                    name="clock"
                    size={isNarrow ? 10 : 11}
                    color="#FFFFFF"
                    style={{ marginRight: 2 }}
                  />
                )}
                <Text
                  style={[
                    styles.statusText,
                    {
                      color: '#FFFFFF',
                      fontSize: card.badgeFontSize,
                    },
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.12}
                >
                  {getLifecycleStatusLabel(normStatus)}
                </Text>
              </View>
            </View>
          </View>

          {/* Issue Type Pill below IPO name */}
          <View style={styles.segmentBadgeRow}>
            <View
              style={[
                styles.issueTypePill,
                {
                  paddingHorizontal: categoryPadH,
                  paddingVertical: categoryPadV,
                  backgroundColor: categoryFill,
                  borderColor: categoryStrokeAndText,
                },
              ]}
            >
              <Text
                style={[
                  styles.issueTypeText,
                  { color: categoryStrokeAndText, fontSize: categoryFontSize },
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.12}
              >
                {issueTypeLabel}
              </Text>
            </View>
          </View>
        </View>
      </View>

      {/* Inner Data Card */}
      <View
        style={[
          styles.innerDataCard,
          {
            paddingVertical: card.innerPadV,
            paddingHorizontal: card.innerPadH,
            backgroundColor: colors.cardAlt,
            borderColor: colors.border,
          },
        ]}
      >
        {/* Row 1: Bid Price | Min Investment | Lot Size | Issue Size */}
        <View style={[styles.dataRow, { gap: card.colGap }]}>
          <View style={styles.dataColFirst}>
            <Text
              style={[styles.dataLabel, { fontSize: card.dataLabelSize, color: isDark ? '#94A3B8' : '#64748B' }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              Bid Price
            </Text>
            <Text
              style={[styles.dataVal, { fontSize: card.dataValSize, color: colors.foreground }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              {priceBandText}
            </Text>
          </View>

          <View style={styles.dataColMiddle}>
            <Text
              style={[styles.dataLabel, { fontSize: card.dataLabelSize, color: isDark ? '#94A3B8' : '#64748B' }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              Min Investment
            </Text>
            <Text
              style={[styles.dataVal, { fontSize: card.dataValSize, color: colors.foreground }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              {lotValue ? `₹${lotValue.toLocaleString('en-IN')}` : '—'}
            </Text>
          </View>

          <View style={styles.dataColLot}>
            <Text
              style={[styles.dataLabel, { fontSize: card.dataLabelSize, color: isDark ? '#94A3B8' : '#64748B' }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              Lot Size
            </Text>
            <Text
              style={[styles.dataVal, { fontSize: card.dataValSize, color: colors.foreground }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              {ipo.lot_size ? `${ipo.lot_size}` : '—'}
            </Text>
          </View>

          <View style={styles.dataColLast}>
            <Text
              style={[styles.dataLabel, { fontSize: card.dataLabelSize, color: isDark ? '#94A3B8' : '#64748B', textAlign: 'right' }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              Issue Size
            </Text>
            <Text
              style={[styles.dataVal, { fontSize: card.dataValSize, color: colors.foreground, textAlign: 'right' }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              {formatIssueSize(ipo.issue_size ?? (ipo as any).issueSize ?? (ipo as any).total_issue_size)}
            </Text>
          </View>
        </View>

        {/* Row 2: Expt. GMP | Apply Dates | Subscription | Action Button */}
        <View style={[styles.dataRow, { marginTop: card.rowGap, gap: card.colGap, alignItems: 'center' }]}>
          <View style={styles.dataColFirst}>
            <Text
              style={[styles.dataLabel, { fontSize: card.dataLabelSize, color: isDark ? '#94A3B8' : '#64748B' }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              Expt. GMP
            </Text>
            <Text
              style={[styles.dataVal, { fontSize: card.dataValSize, color: gmpColor }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              {gmpDisplay}
            </Text>
          </View>

          <View style={styles.dataColMiddle}>
            <Text
              style={[styles.dataLabel, { fontSize: card.dataLabelSize, color: isDark ? '#94A3B8' : '#64748B' }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              {dateColLabel}
            </Text>
            <Text
              style={[styles.dataVal, { fontSize: card.dataValSize, color: dateColColor }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              {dateColValue}
            </Text>
          </View>

          <View style={styles.dataColLot}>
            <Text
              style={[styles.dataLabel, { fontSize: card.dataLabelSize, color: isDark ? '#94A3B8' : '#64748B' }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              Subscription
            </Text>
            <Text
              style={[styles.dataVal, { fontSize: card.dataValSize, color: colors.foreground }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.15}
            >
              {subDisplay}
            </Text>
          </View>

          <View style={styles.dataColLastBtn}>
            <PrimaryCTAButton
              onPress={handleButtonPress}
              title={buttonLabel}
              style={{ width: '100%' }}
              contentStyle={{ minHeight: card.ctaMinHeight, paddingHorizontal: isNarrow ? 6 : 10, paddingVertical: 5 }}
              textStyle={[styles.applyBtnText, { fontSize: isNarrow ? 11 : 12 }]}
            />
          </View>
        </View>
      </View>
    </TouchableOpacity>
  );
});

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginBottom: 14,
    borderRadius: 16,
    borderWidth: 1,
    paddingTop: 14,
    paddingLeft: 5,
    paddingRight: 5,
    paddingBottom: 5,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    alignItems: 'center',
    marginBottom: 12,
    paddingHorizontal: 9,
  },
  logoWrap: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    padding: 0,
    margin: 0,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    flexShrink: 0,
  },
  logoImage: {
    ...StyleSheet.absoluteFillObject,
    resizeMode: 'contain',
  },
  avatar: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
    color: '#FFFFFF',
  },
  titleAndPriceWrap: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  titleAndBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 4,
  },
  segmentBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  companyTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 17,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.2,
  },
  badgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 6,
  },
  issueTypePill: {
    borderRadius: 5,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 1.8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  issueTypeText: {
    fontSize: 9,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 6,
    borderWidth: 1,
    paddingHorizontal: 7.5,
    paddingVertical: 3.5,
  },
  statusText: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  innerDataCard: {
    borderRadius: 11,
    borderWidth: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
  },
  dataRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  dataColFirst: {
    flex: 1.05,
    minWidth: 0,
  },
  dataColMiddle: {
    flex: 1.25,
    minWidth: 0,
  },
  dataColLot: {
    flex: 0.9,
    minWidth: 0,
  },
  dataColLast: {
    flex: 1.0,
    minWidth: 0,
    alignItems: 'flex-end',
  },
  dataColLastBtn: {
    flex: 1.0,
    minWidth: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  dataLabel: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginBottom: 3.5,
  },
  dataVal: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  applyBtn: {
    width: '100%',
    borderRadius: 9999,
    paddingVertical: 7.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyBtnText: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.1,
  },
});
