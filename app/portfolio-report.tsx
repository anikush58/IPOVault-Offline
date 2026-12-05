import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  Animated,
  Image,
  Keyboard,
  Platform,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useResponsiveDimensions } from '@/hooks/useResponsiveDimensions';
import { getIpoCardLogoMetrics } from '@/utils/responsive';
import { useTheme } from '@/context/ThemeContext';
import { useDialog } from '@/context/DialogContext';
import { useAppExperience } from '@/context/AppExperienceContext';
import { useProGate } from '@/hooks/useProGate';
import { ProGateSheet } from '@/components/gates/ProGateSheet';

import { Icon } from '@/components/ui/Icon';
import { IconButton } from '@/components/ui/IconButton';
import { ProfitSummaryDonutCard } from '@/components/ProfitSummaryDonutCard';
import { FilterSheet } from '@/components/FilterSheet';
import { AnalyticsSkeleton } from '@/components/analytics/AnalyticsSkeleton';
import { Tabs } from '@/components/ui/Tabs';
import { calculateAppTaxAndNet, calcBuyValue } from '@/utils/calculations';
import { formatCurrency, getResolvedLogoUrl } from '@/utils/formatters';
import { generatePortfolioReportHtml } from '@/utils/exportUtils';
import { useDB } from '@/context/DBContext';

type TabType = 'profits' | 'holding' | 'charges';

const AnimatedSectionList = Animated.createAnimatedComponent(SectionList as any);

function CompanyAvatar({
  ipoName,
  logoUrl,
}: {
  ipoName: string;
  logoUrl?: string | null;
}) {
  const colors = useColors();
  const [imgError, setImgError] = useState(false);
  const { card } = useResponsiveDimensions();
  const logoMetrics = getIpoCardLogoMetrics(card.logoSize);
  const initials = (ipoName || 'IPO')
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || 'IPO';
  const resolvedLogo = getResolvedLogoUrl(logoUrl, undefined, ipoName);
  const hasImage = Boolean(resolvedLogo && !imgError);

  return (
    <View
      style={[
        styles.avatarWrap,
        {
          width: logoMetrics.size,
          height: logoMetrics.size,
          borderRadius: logoMetrics.radius,
          backgroundColor: hasImage ? '#FFFFFF' : colors.surface,
          borderColor: colors.border,
        },
      ]}
    >
      {hasImage ? (
        <Image
          source={{ uri: resolvedLogo! }}
          style={styles.avatarImage}
          resizeMode="contain"
          onError={() => setImgError(true)}
        />
      ) : (
        <Text
          style={[
            styles.avatarText,
            { fontSize: logoMetrics.avatarFontSize, color: colors.foreground },
          ]}
        >
          {initials}
        </Text>
      )}
    </View>
  );
}

function parseAppDate(dateStr: string | null | undefined): Date | null {
  if (!dateStr) return null;
  const str = dateStr.trim();
  const parts = str.split(/[-/ T]/);
  if (parts.length >= 3) {
    if (parts[0].length === 4) {
      const year = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const day = parseInt(parts[2], 10);
      if (!isNaN(year) && !isNaN(month) && !isNaN(day) && year > 1900 && month >= 0 && month <= 11 && day >= 1 && day <= 31) {
        return new Date(year, month, day);
      }
    } else if (parts[2].length === 4) {
      const day = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const year = parseInt(parts[2], 10);
      if (!isNaN(year) && !isNaN(month) && !isNaN(day) && year > 1900 && month >= 0 && month <= 11 && day >= 1 && day <= 31) {
        return new Date(year, month, day);
      }
    }
  }
  const d = new Date(str);
  if (!isNaN(d.getTime())) return d;
  return null;
}

function PortfolioReportScreenContent() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const { applications, users, ipos, isLoading, refresh } = useDB();
  const { showError } = useDialog();
  const { isGateVisible, gatedFeature, closeGate, onRewardedSuccess, requireExportAccess } = useProGate();

  const [activeTab, setActiveTab] = useState<TabType>('profits');
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPeriod, setSelectedPeriod] = useState<string>('All Time');
  const [exportingPdf, setExportingPdf] = useState(false);

  // Filter state
  const [filterUserIds, setFilterUserIds] = useState<string[]>([]);
  const [filterIpoNames, setFilterIpoNames] = useState<string[]>([]);
  const [filterYear, setFilterYear] = useState<string | null>(null);
  const [showFilter, setShowFilter] = useState(false);

  const effectiveApplications = applications;

  // List of unique IPO names available in user portfolio
  const reportIpoNames = useMemo(() => {
    const names = new Set<string>();
    for (const a of effectiveApplications) {
      if ((a.status === 'Sold' || a.status === 'Holding') && a.ipo_name) {
        names.add(a.ipo_name);
      }
    }
    return Array.from(names).sort();
  }, [effectiveApplications]);

  // Filter applications by selected User, IPO and Year
  const baseFilteredApps = useMemo(() => {
    return effectiveApplications.filter((a) => {
      if (filterUserIds.length > 0 && !filterUserIds.includes(a.user_id)) return false;
      if (filterIpoNames.length > 0 && !filterIpoNames.includes(a.ipo_name ?? '')) return false;
      if (filterYear) {
        const dateStr = a.sale_date || (a as any).updated_at || (a as any).created_at || a.open_date || '';
        const appDate = parseAppDate(dateStr);
        if (appDate && String(appDate.getFullYear()) !== filterYear) return false;
        if (!appDate && a.open_date && (a.open_date.match(/\d{4}/)?.[0] || '') !== filterYear) return false;
      }
      return true;
    });
  }, [effectiveApplications, filterUserIds, filterIpoNames, filterYear]);

  const hasFilter = filterUserIds.length > 0 || filterIpoNames.length > 0 || filterYear !== null;

  const filterUserNames = useMemo(() => {
    return filterUserIds
      .map((uid) => users.find((u) => u.id === uid)?.name || applications.find((a) => a.user_id === uid)?.user_name)
      .filter(Boolean) as string[];
  }, [filterUserIds, users, applications]);

  const filterChipLabel = useMemo(() => {
    const parts = [...filterUserNames, ...filterIpoNames];
    if (filterYear) parts.push(filterYear);
    return parts.join(' · ');
  }, [filterUserNames, filterIpoNames, filterYear]);

  // Compute tab counts based on current period and user/ipo filters
  const tabCounts = useMemo(() => {
    let profits = 0;
    let holding = 0;
    let charges = 0;

    for (const a of baseFilteredApps) {
      if (selectedPeriod !== 'All Time') {
        const dateStr = a.sale_date || (a as any).updated_at || (a as any).created_at;
        const appDate = parseAppDate(dateStr);
        if (appDate) {
          const now = new Date();
          const currentMonth = now.getMonth();
          const currentYear = now.getFullYear();
          const lastMonthIndex = currentMonth === 0 ? 11 : currentMonth - 1;
          const lastMonthYear = currentMonth === 0 ? currentYear - 1 : currentYear;

          if (selectedPeriod === 'This Month') {
            if (appDate.getMonth() !== currentMonth || appDate.getFullYear() !== currentYear) continue;
          } else if (selectedPeriod === 'Last Month') {
            if (appDate.getMonth() !== lastMonthIndex || appDate.getFullYear() !== lastMonthYear) continue;
          } else if (selectedPeriod === 'This Year') {
            if (appDate.getFullYear() !== currentYear) continue;
          }
        }
      }

      if (a.status === 'Sold') profits++;
      if (a.status === 'Holding') holding++;

      const { tax, userCut } = calculateAppTaxAndNet(a);
      if ((tax > 0 || userCut > 0) && (a.status === 'Sold' || a.status === 'Holding')) {
        charges++;
      }
    }

    return { profits, holding, charges };
  }, [baseFilteredApps, selectedPeriod]);

  // Compute portfolio totals and vs last month comparison according to selected period and user/ipo filters
  const { totals, vsLastMonthPct, isVsLastMonthUp } = useMemo(() => {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const lastMonthIndex = currentMonth === 0 ? 11 : currentMonth - 1;
    const lastMonthYear = currentMonth === 0 ? currentYear - 1 : currentYear;
    const lastMonthEnd = new Date(lastMonthYear, lastMonthIndex + 1, 0, 23, 59, 59, 999);

    let grossProfit = 0;
    let holdingProfit = 0;
    let totalTax = 0;
    let totalUserCut = 0;
    let thisMonthGross = 0;
    let lastMonthGross = 0;

    for (const a of baseFilteredApps) {
      if (a.status === 'Sold' || a.status === 'Holding') {
        const { grossPL, tax, userCut, netPL, isHolding } = calculateAppTaxAndNet(a);

        // Date check for period filtering
        const dateStr = a.sale_date || (a as any).updated_at || (a as any).created_at || a.open_date || '';
        const appDate = parseAppDate(dateStr);

        let matchPeriod = true;
        if (selectedPeriod !== 'All Time') {
          if (appDate) {
            if (selectedPeriod === 'This Month') {
              matchPeriod = appDate.getMonth() === currentMonth && appDate.getFullYear() === currentYear;
            } else if (selectedPeriod === 'Last Month') {
              matchPeriod = appDate.getMonth() === lastMonthIndex && appDate.getFullYear() === lastMonthYear;
            } else if (selectedPeriod === 'This Year') {
              matchPeriod = appDate.getFullYear() === currentYear;
            }
          }
        }

        if (a.status === 'Sold') {
          if (appDate) {
            if (appDate.getMonth() === currentMonth && appDate.getFullYear() === currentYear) {
              thisMonthGross += grossPL;
            } else if (appDate.getMonth() === lastMonthIndex && appDate.getFullYear() === lastMonthYear) {
              lastMonthGross += grossPL;
            }
          }
        } else if (a.status === 'Holding') {
          const holdingDate = parseAppDate(a.open_date || (a as any).created_at || (a as any).updated_at);
          thisMonthGross += grossPL;
          if (!holdingDate || holdingDate.getTime() <= lastMonthEnd.getTime()) {
            lastMonthGross += grossPL;
          }
        }

        if (matchPeriod) {
          grossProfit += grossPL;
          totalTax += tax;
          totalUserCut += userCut;
          if (isHolding) {
            holdingProfit += netPL;
          }
        }
      }
    }

    const totalCharges = totalTax + totalUserCut;
    const netRealizedProfit = grossProfit - totalCharges;

    let vsPct = 0;
    let isUp = true;

    if (lastMonthGross === 0) {
      if (thisMonthGross > 0) {
        vsPct = 100;
        isUp = true;
      } else if (thisMonthGross < 0) {
        vsPct = 100;
        isUp = false;
      } else {
        vsPct = 0;
        isUp = true;
      }
    } else {
      const diff = thisMonthGross - lastMonthGross;
      vsPct = Math.round(Math.abs((diff / Math.abs(lastMonthGross)) * 100) * 10) / 10;
      isUp = diff >= 0;
    }

    return {
      totals: { grossProfit, holdingProfit, totalTax, totalUserCut, totalCharges, netRealizedProfit },
      vsLastMonthPct: vsPct,
      isVsLastMonthUp: isUp,
    };
  }, [baseFilteredApps, selectedPeriod]);

  // Filter applications by search query, period, user/ipo and tab
  const filteredApps = useMemo(() => {
    let list = baseFilteredApps.filter((a) => {
      if (selectedPeriod !== 'All Time') {
        const dateStr = a.sale_date || (a as any).updated_at || (a as any).created_at;
        const appDate = parseAppDate(dateStr);
        if (appDate) {
          const now = new Date();
          const currentMonth = now.getMonth();
          const currentYear = now.getFullYear();
          const lastMonthIndex = currentMonth === 0 ? 11 : currentMonth - 1;
          const lastMonthYear = currentMonth === 0 ? currentYear - 1 : currentYear;

          if (selectedPeriod === 'This Month') {
            if (appDate.getMonth() !== currentMonth || appDate.getFullYear() !== currentYear) return false;
          } else if (selectedPeriod === 'Last Month') {
            if (appDate.getMonth() !== lastMonthIndex || appDate.getFullYear() !== lastMonthYear) return false;
          } else if (selectedPeriod === 'This Year') {
            if (appDate.getFullYear() !== currentYear) return false;
          }
        }
      }

      if (activeTab === 'profits') return a.status === 'Sold';
      if (activeTab === 'holding') return a.status === 'Holding';
      if (activeTab === 'charges') {
        const { tax, userCut } = calculateAppTaxAndNet(a);
        return (tax > 0 || userCut > 0) && (a.status === 'Sold' || a.status === 'Holding');
      }
      return true;
    });

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (a) =>
          a.user_name.toLowerCase().includes(q) ||
          (a.user_broker ?? '').toLowerCase().includes(q) ||
          (a.ipo_name ?? '').toLowerCase().includes(q)
      );
    }

    return list.sort((a, b) => {
      const dateA = (a as any).updated_at || (a as any).created_at || '';
      const dateB = (b as any).updated_at || (b as any).created_at || '';
      if (dateA && dateB) {
        return new Date(dateB).getTime() - new Date(dateA).getTime();
      }
      return String(b.id).localeCompare(String(a.id));
    });
  }, [baseFilteredApps, activeTab, searchQuery, selectedPeriod]);

  const searchAnim = useRef(new Animated.Value(0)).current;
  const searchRef = useRef<TextInput>(null);



  const toggleSearch = () => {
    if (showSearch) {
      Keyboard.dismiss();
      searchRef.current?.blur();
      Animated.timing(searchAnim, { toValue: 0, duration: 180, useNativeDriver: false }).start();
      setShowSearch(false);
      setSearchQuery('');
    } else {
      setShowSearch(true);
      Animated.timing(searchAnim, { toValue: 1, duration: 200, useNativeDriver: false }).start();
      requestAnimationFrame(() => {
        searchRef.current?.focus();
      });
      setTimeout(() => {
        searchRef.current?.focus();
      }, 80);
    }
  };

  const searchBarHeight = searchAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 52],
  });
  const searchBarOpacity = searchAnim.interpolate({
    inputRange: [0, 0.4, 1],
    outputRange: [0, 0, 1],
  });

  const reportExportApps = useMemo(() => {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();
    const lastMonthIndex = currentMonth === 0 ? 11 : currentMonth - 1;
    const lastMonthYear = currentMonth === 0 ? currentYear - 1 : currentYear;

    let list = baseFilteredApps.filter((a) => {
      if (a.status !== 'Sold' && a.status !== 'Holding') return false;
      if (selectedPeriod !== 'All Time') {
        const dateStr = a.sale_date || (a as any).updated_at || (a as any).created_at;
        const appDate = parseAppDate(dateStr);
        if (appDate) {
          if (selectedPeriod === 'This Month') {
            if (appDate.getMonth() !== currentMonth || appDate.getFullYear() !== currentYear) return false;
          } else if (selectedPeriod === 'Last Month') {
            if (appDate.getMonth() !== lastMonthIndex || appDate.getFullYear() !== lastMonthYear) return false;
          } else if (selectedPeriod === 'This Year') {
            if (appDate.getFullYear() !== currentYear) return false;
          }
        }
      }
      return true;
    });

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (a) =>
          a.user_name.toLowerCase().includes(q) ||
          (a.user_broker ?? '').toLowerCase().includes(q) ||
          (a.ipo_name ?? '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [baseFilteredApps, selectedPeriod, searchQuery]);

  const handleExportPdf = () => {
    try {
      Haptics.selectionAsync();
    } catch {}

    requireExportAccess(async () => {
      setExportingPdf(true);
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const Print = require('expo-print');
        const html = generatePortfolioReportHtml({
          periodLabel: selectedPeriod,
          filterLabel: filterChipLabel || undefined,
          totals,
          applications: reportExportApps,
        });

        if (Platform.OS === 'web') {
          await Print.printAsync({ html });
          return;
        }

        const { uri } = await Print.printToFileAsync({ html });
        const dateStr = new Date().toISOString().slice(0, 10);
        const namedUri = `${FileSystem.cacheDirectory}ipovault_portfolio_report_${dateStr}.pdf`;
        await FileSystem.copyAsync({ from: uri, to: namedUri });

        const canShare = await Sharing.isAvailableAsync();
        if (canShare) {
          await Sharing.shareAsync(namedUri, {
            mimeType: 'application/pdf',
            UTI: '.pdf',
            dialogTitle: 'Export Portfolio Report PDF',
          });
        }
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (e: any) {
        showError('PDF Export Failed', e?.message ?? 'Could not generate portfolio PDF right now.');
      } finally {
        setExportingPdf(false);
      }
    });
  };

  const topPad = Platform.OS === 'web' ? 20 : insets.top;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Screen Header */}
      <View style={[styles.headerContainer, { paddingTop: topPad, backgroundColor: colors.background }]}>
        <View style={styles.header}>
          <IconButton name="chevron-left" variant="surface" size="md" onPress={() => router.back()} />
          
          <View style={styles.headerCenter} pointerEvents="none">
            <Text style={[styles.headerTitle, { color: colors.foreground }]}>Portfolio Report</Text>
          </View>

          <View style={styles.headerActions}>
            <IconButton
              name={showSearch ? 'x' : 'search'}
              variant={showSearch || searchQuery.length > 0 ? 'primary' : 'surface'}
              size="md"
              onPress={toggleSearch}
            />
            <IconButton
              name="sliders"
              iconSize={17}
              variant={hasFilter ? 'primary' : 'surface'}
              size="md"
              onPress={() => setShowFilter(true)}
            />
          </View>
        </View>

        {/* Expandable Search Input */}
        <Animated.View
          style={[
            styles.searchBar,
            {
              height: searchBarHeight,
              opacity: searchBarOpacity,
              backgroundColor: colors.background,
            },
          ]}
          pointerEvents={showSearch ? 'auto' : 'none'}
        >
          <View style={[styles.searchInner, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Icon name="search" size={14} color={colors.mutedForeground} />
            <TextInput
              ref={searchRef}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search by user, broker or IPO…"
              placeholderTextColor={colors.mutedForeground}
              style={[styles.searchInput, { color: colors.foreground }]}
              autoCorrect={false}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={10}>
                <Icon name="x-circle" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
            )}
          </View>
        </Animated.View>
      </View>

      {/* SectionList with Sticky Tab Pills Header */}
      {isLoading && applications.length === 0 ? (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            paddingBottom: insets.bottom + 90,
          }}
          showsVerticalScrollIndicator={false}
        >
          <AnalyticsSkeleton />
        </ScrollView>
      ) : (
        <SectionList
          style={{ flex: 1 }}
          sections={[{ title: 'Report', data: filteredApps }]}
          keyExtractor={(item: any) => item.id.toString()}
          stickySectionHeadersEnabled={true}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingBottom: insets.bottom + 90,
        }}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={refresh}
            tintColor={colors.primary}
          />
        }
        ListHeaderComponent={() => (
          <View>
            {/* Active filter chip bar */}
            {hasFilter && (
              <View style={[styles.filterBar, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Feather name="filter" size={12} color={colors.mutedForeground} />
                <Text style={[styles.filterBarText, { color: colors.foreground }]} numberOfLines={1}>
                  {filterChipLabel}
                </Text>
                <TouchableOpacity onPress={() => { setFilterUserIds([]); setFilterIpoNames([]); setFilterYear(null); }} hitSlop={8}>
                  <Feather name="x" size={14} color={colors.mutedForeground} />
                </TouchableOpacity>
              </View>
            )}

            {/* Profit Summary Donut Chart Card */}
            <View style={styles.chartSection}>
              <ProfitSummaryDonutCard
                grossProfit={totals.grossProfit}
                holdingProfit={totals.holdingProfit}
                totalCharges={totals.totalCharges}
                netRealizedProfit={totals.netRealizedProfit}
                totalTax={totals.totalTax}
                totalUserCut={totals.totalUserCut}
                vsLastMonthPct={vsLastMonthPct}
                isVsLastMonthUp={isVsLastMonthUp}
                selectedPeriod={selectedPeriod}
                onPeriodChange={setSelectedPeriod}
                onExportPdf={handleExportPdf}
                exportingPdf={exportingPdf}
              />
            </View>
          </View>
        )}
        renderSectionHeader={() => (
          <View style={[styles.chipTabContainer, { backgroundColor: colors.background }]}>
            <Tabs
              variant="pills"
              height={36}
              tabs={[
                { key: 'profits', label: 'Profits', count: tabCounts.profits },
                { key: 'holding', label: 'Holding', count: tabCounts.holding },
                { key: 'charges', label: 'Charges', count: tabCounts.charges },
              ]}
              activeTab={activeTab}
              onChange={(key) => setActiveTab(key as TabType)}
              activeTabStyle={{
                elevation: 0,
                shadowOpacity: 0.03,
              }}
            />
          </View>
        )}
        renderItem={({ item }) => {
          const { grossPL, tax, userCut, netPL } = calculateAppTaxAndNet(item);
          const buyVal = calcBuyValue(item.buy_price, item.quantity);
          const totalCharges = tax + userCut;
          const netPLPct = buyVal > 0 ? (netPL / buyVal) * 100 : 0;
          const logoUrl = item.ipo_logo_url || (item as any).logo_url;

          const isSme = ((item as any).issue_type || (item as any).marketSegment || '').toUpperCase().includes('SME');
          const issueTypeLabel = isSme ? 'SME' : 'Mainboard';

          return (
            <View
              key={item.id}
              style={[
                styles.reportCard,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                },
              ]}
            >
              {/* Top Header Row: Avatar + Title & Subtitle on Left, Status on Right */}
              <View style={styles.cardHeaderRow}>
                <View style={styles.headerLeftWrap}>
                  <CompanyAvatar
                    ipoName={item.ipo_name || 'IPO'}
                    logoUrl={logoUrl}
                  />

                  <View style={styles.titleWrap}>
                    <Text
                      style={[styles.companyTitle, { color: colors.foreground }]}
                      numberOfLines={1}
                    >
                      {item.ipo_name || 'IPO Application'}
                    </Text>
                    <Text
                      style={[styles.subtitleText, { color: colors.mutedForeground }]}
                      numberOfLines={1}
                    >
                      {item.user_name} · {issueTypeLabel} · {item.quantity} Qty
                    </Text>
                  </View>
                </View>

                {/* Subtle Status Indicator */}
                <View style={styles.statusIndicator}>
                  <View
                    style={[
                      styles.statusDot,
                      {
                        backgroundColor:
                          item.status === 'Sold'
                            ? colors.positive
                            : item.status === 'Holding'
                            ? colors.mutedForeground
                            : colors.amber,
                      },
                    ]}
                  />
                  <Text
                    style={[
                      styles.statusText,
                      {
                        color:
                          item.status === 'Sold'
                            ? colors.positive
                            : item.status === 'Holding'
                            ? colors.secondaryForeground
                            : colors.amber,
                      },
                    ]}
                  >
                    {item.status}
                  </Text>
                </View>
              </View>

              {/* Metrics Grid */}
              <View
                style={[
                  styles.innerDataCard,
                  {
                    borderTopColor: colors.border,
                  },
                ]}
              >
                {/* Row 1: Trade Details Grid (Buy Price | Sell / Est Price | Invested) */}
                <View style={styles.dataRow}>
                  <View style={styles.dataColLeft}>
                    <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                      {activeTab === 'holding' ? 'Issue Price' : 'Buy Price'}
                    </Text>
                    <Text style={[styles.dataVal, { color: colors.foreground }]} numberOfLines={1}>
                      {formatCurrency(item.buy_price || 0)}
                    </Text>
                  </View>

                  <View style={styles.dataColCenter}>
                    <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                      {activeTab === 'holding' ? 'Current Price' : 'Sell Price'}
                    </Text>
                    <Text
                      style={[
                        styles.dataVal,
                        {
                          color:
                            item.sell_price != null
                              ? item.sell_price >= (item.buy_price || 0)
                                ? colors.positive
                                : colors.negative
                              : colors.mutedForeground,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {item.sell_price != null
                        ? formatCurrency(item.sell_price)
                        : (activeTab === 'holding' ? formatCurrency(item.buy_price || 0) : '—')}
                    </Text>
                  </View>

                  <View style={styles.dataColRight}>
                    <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                      Invested
                    </Text>
                    <Text style={[styles.dataVal, { color: colors.foreground }]} numberOfLines={1}>
                      {formatCurrency(buyVal)}
                    </Text>
                  </View>
                </View>

                {/* Divider Line */}
                <View
                  style={[
                    styles.innerDivider,
                    { backgroundColor: colors.border },
                  ]}
                />

                {/* Row 2: Performance / Financial Metrics Grid */}
                <View style={styles.dataRow}>
                  {activeTab === 'charges' ? (
                    <>
                      <View style={styles.dataColLeft}>
                        <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                          Tax (STCG)
                        </Text>
                        <Text style={[styles.dataVal, { color: colors.negative }]} numberOfLines={1}>
                          {formatCurrency(tax)}
                        </Text>
                      </View>

                      <View style={styles.dataColCenter}>
                        <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                          User Cut
                        </Text>
                        <Text style={[styles.dataVal, { color: colors.negative }]} numberOfLines={1}>
                          {formatCurrency(userCut)}
                        </Text>
                      </View>

                      <View style={styles.dataColRight}>
                        <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                          Total Charges
                        </Text>
                        <Text style={[styles.dataValHighlight, { color: colors.negative }]} numberOfLines={1}>
                          {formatCurrency(totalCharges)}
                        </Text>
                      </View>
                    </>
                  ) : activeTab === 'holding' ? (
                    <>
                      <View style={styles.dataColLeft}>
                        <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                          Gross P&amp;L
                        </Text>
                        <Text
                          style={[
                            styles.dataVal,
                            { color: grossPL >= 0 ? colors.positive : colors.negative },
                          ]}
                          numberOfLines={1}
                        >
                          {grossPL >= 0 ? '+' : ''}{formatCurrency(grossPL)}
                        </Text>
                      </View>

                      <View style={styles.dataColCenter}>
                        <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                          Est. Charges
                        </Text>
                        <Text style={[styles.dataVal, { color: colors.negative }]} numberOfLines={1}>
                          {formatCurrency(totalCharges)}
                        </Text>
                      </View>

                      <View style={styles.dataColRight}>
                        <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                          Net P&amp;L (Est)
                        </Text>
                        <Text
                          style={[
                            styles.dataValHighlight,
                            { color: netPL >= 0 ? colors.positive : colors.negative },
                          ]}
                          numberOfLines={1}
                        >
                          {netPL >= 0 ? '+' : ''}{formatCurrency(netPL)} ({netPLPct >= 0 ? '+' : ''}{netPLPct.toFixed(1)}%)
                        </Text>
                      </View>
                    </>
                  ) : (
                    <>
                      <View style={styles.dataColLeft}>
                        <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                          Gross P&amp;L
                        </Text>
                        <Text
                          style={[
                            styles.dataVal,
                            { color: grossPL >= 0 ? colors.positive : colors.negative },
                          ]}
                          numberOfLines={1}
                        >
                          {grossPL >= 0 ? '+' : ''}{formatCurrency(grossPL)}
                        </Text>
                      </View>

                      <View style={styles.dataColCenter}>
                        <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                          Charges
                        </Text>
                        <Text style={[styles.dataVal, { color: colors.negative }]} numberOfLines={1}>
                          -{formatCurrency(totalCharges)}
                        </Text>
                      </View>

                      <View style={styles.dataColRight}>
                        <Text style={[styles.dataLabel, { color: colors.mutedForeground }]}>
                          Net Realized
                        </Text>
                        <Text
                          style={[
                            styles.dataValHighlight,
                            { color: netPL >= 0 ? colors.positive : colors.negative },
                          ]}
                          numberOfLines={1}
                        >
                          {netPL >= 0 ? '+' : ''}{formatCurrency(netPL)} ({netPLPct >= 0 ? '+' : ''}{netPLPct.toFixed(1)}%)
                        </Text>
                      </View>
                    </>
                  )}
                </View>
              </View>
            </View>
          );
        }}
        ListEmptyComponent={() => (
          <View style={styles.emptyPlain}>
            <Feather name="inbox" size={32} color={colors.mutedForeground} />
            <Text style={[styles.emptyTitle, { color: colors.foreground }]}>No Records Found</Text>
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
              {activeTab === 'profits'
                ? 'No sold applications recorded yet.'
                : activeTab === 'holding'
                ? 'No active holdings found.'
                : 'No tax or fee charges recorded.'}
            </Text>
          </View>
        )}
      />
      )}

      <FilterSheet
        visible={showFilter}
        filterUserIds={filterUserIds}
        filterBrokers={[]}
        filterYear={filterYear}
        filterIpoNames={filterIpoNames}
        filterBankNames={[]}
        hideBank={true}
        hideBroker={true}
        customIpoNames={reportIpoNames.length > 0 ? reportIpoNames : undefined}
        onFilterChange={(uids, _brokers, year, ipoList) => {
          setFilterUserIds(uids);
          setFilterYear(year);
          setFilterIpoNames(ipoList);
        }}
        onClose={() => setShowFilter(false)}
      />

      <ProGateSheet
        visible={isGateVisible}
        feature={gatedFeature}
        onClose={closeGate}
        onRewardedSuccess={onRewardedSuccess}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerContainer: {
    zIndex: 100,
  },
  header: {
    paddingHorizontal: 16,
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    position: 'relative',
  },
  headerCenter: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: 108,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerEyebrow: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 1,
    textTransform: 'uppercase',
    textAlign: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchBar: {
    borderBottomWidth: 0,
    justifyContent: 'center',
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  searchInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 40,
  },
  searchInput: { flex: 1, fontSize: 13, fontFamily: 'GoogleSansFlex_400Regular', paddingVertical: 0 },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
  },
  filterBarText: {
    flex: 1,
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  chartSection: { paddingHorizontal: 16, paddingTop: 14 },
  chipTabContainer: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12, zIndex: 10 },
  emptyContainer: { paddingHorizontal: 16, paddingTop: 14 },

  // Card layout
  reportCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 12,
  },

  // Header Row
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeftWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  avatarWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    backgroundColor: '#FFFFFF',
  },
  avatarImage: { width: '100%', height: '100%', resizeMode: 'contain' },
  avatarText: { fontSize: 14, fontFamily: 'GoogleSansFlex_700Bold' },

  titleWrap: {
    flex: 1,
    minWidth: 0,
  },
  companyTitle: {
    fontSize: 15.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.3,
  },
  subtitleText: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 2,
  },

  // Right Status
  statusIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },

  // Metrics section
  innerDataCard: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
    gap: 10,
  },
  dataRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dataColLeft: {
    flex: 1.1,
    alignItems: 'flex-start',
  },
  dataColCenter: {
    flex: 1.1,
    alignItems: 'center',
  },
  dataColRight: {
    flex: 1.2,
    alignItems: 'flex-end',
  },
  dataLabel: {
    fontSize: 10.5,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  dataVal: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_700Bold',
    marginTop: 2.5,
  },
  dataValHighlight: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_700Bold',
    marginTop: 2.5,
  },
  innerDivider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },

  emptyPlain: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24, gap: 6 },
  emptyTitle: { fontSize: 15, fontFamily: 'GoogleSansFlex_700Bold' },
  emptyText: { fontSize: 13, fontFamily: 'GoogleSansFlex_400Regular', textAlign: 'center' },
});

export default function PortfolioReportScreen() {
  return <PortfolioReportScreenContent />;
}
