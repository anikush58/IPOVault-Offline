import React, { useMemo, useState, useEffect, useCallback } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';
import { useColors } from '@/hooks/useColors';
import { useResponsiveDimensions } from '@/hooks/useResponsiveDimensions';
import { getIpoCardLogoMetrics } from '@/utils/responsive';
import { useDialog } from '@/context/DialogContext';
import { useDB, User } from '@/context/DBContext';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { IPORepository } from '@/services/ipo/ipoRepository';
import { IPOMasterRecord } from '@/services/ipo/types';
import { formatCurrency, formatDate, maskPAN, getResolvedLogoUrl } from '@/utils/formatters';
import { backendIpoApiService } from '@/services/ipo/BackendIpoApiService';
import { BackendIpo } from '@/types/backend-ipo';
import { IpoSegmentBadge } from '@/components/ipo/IpoBadges';
import { backendSyncEmitter } from '@/services/ipo/BackendSyncEmitter';
import { getCustomAvatarUrl } from '@/utils/avatarUtils';
import { safeRunAsync } from '@/utils/sqliteDebug';
import { useProGate } from '@/hooks/useProGate';
import { ProGateSheet } from '@/components/gates/ProGateSheet';
import { ApplicationSuccessModal } from '@/components/ApplicationSuccessModal';
import {
  IpoCategory,
  CATEGORY_OPTIONS,
  validateCategoryBid,
  getIpoOfferCategories,
  resolveIpoLotSize,
  isSmeIpo,
} from '@/utils/ipoCategoryUtils';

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

const DEFAULT_UPI_APPS = ['HDFC UPI', 'GPay', 'PhonePe', 'BHIM', 'Paytm', 'ICICI iMobile', 'BoB ASBA', 'IDFC ASBA', 'Other'];

interface ApplicantRowItemProps {
  user: User;
  isApplied: boolean;
  isSelected: boolean;
  currentLots: number;
  lotSize: number;
  unitPrice: number;
  selectedBank: string;
  selectedUPI: string;
  selectedCategory: IpoCategory;
  isFailedAvatar: boolean;
  isDark: boolean;
  colors: ReturnType<typeof useColors>;
  onToggle: (userId: string) => void;
  onBankPress: (userId: string) => void;
  onUpiPress: (userId: string) => void;
  onLotPress: (userId: string) => void;
  onAvatarError: (userId: string) => void;
  onCategorySelect: (userId: string, category: IpoCategory) => void;
}

const ApplicantRowItem = React.memo(function ApplicantRowItem({
  user,
  isApplied,
  isSelected,
  currentLots,
  lotSize,
  unitPrice,
  selectedBank,
  selectedUPI,
  selectedCategory,
  isFailedAvatar,
  isDark,
  colors,
  onToggle,
  onBankPress,
  onUpiPress,
  onLotPress,
  onAvatarError,
  onCategorySelect,
}: ApplicantRowItemProps) {
  const totalShares = currentLots * lotSize;
  const totalAmt = totalShares * unitPrice;
  const dematVal = user.client_id || (user as any).demat || (user as any).dp_id || (user as any).client_number || '';
  const customAvatar = getCustomAvatarUrl(user);

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => onToggle(user.id)}
      disabled={isApplied}
      style={[
        styles.applicantCard,
        {
          backgroundColor: colors.card,
          borderColor: isSelected ? colors.foreground : colors.border,
          borderWidth: isSelected ? 1.5 : 1,
          opacity: isApplied ? 0.65 : 1,
        },
      ]}
    >
      {/* Applicant Header */}
      <View style={styles.applicantHeader}>
        <View style={styles.applicantAvatarRow}>
          {customAvatar && !isFailedAvatar ? (
            <Image
              source={{ uri: customAvatar }}
              style={[styles.avatarImage, { backgroundColor: colors.surface }]}
              contentFit="cover"
              cachePolicy="memory-disk"
              priority="high"
              onError={() => onAvatarError(user.id)}
            />
          ) : (
            <LinearGradient
              colors={getAvatarGradient(user.name || 'User')}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.avatarCircle}
            >
              <Text style={[styles.avatarText, { color: '#FFFFFF' }]}>
                {user.name ? user.name.slice(0, 1).toUpperCase() : 'U'}
              </Text>
            </LinearGradient>
          )}
          <View>
            <Text style={[styles.applicantName, { color: colors.foreground }]}>{user.name}</Text>
            <Text style={[styles.applicantMeta, { color: colors.mutedForeground }]}>
              {user.pan_number ? maskPAN(user.pan_number) : '-'}{dematVal ? ` · ${dematVal}` : ''}
            </Text>
          </View>
        </View>

        <View style={styles.applicantHeaderRight}>
          <View style={[styles.brokerBadge, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.brokerText, { color: colors.mutedForeground }]}>
              {user.broker ? user.broker.toUpperCase() : 'CDSL'}
            </Text>
          </View>
          {isSelected && (
            <View style={[styles.selectedCheckBadge, { backgroundColor: colors.foreground }]}>
              <Feather name="check" size={11} color={colors.background} />
            </View>
          )}
        </View>
      </View>

      {/* Category Segmented Control */}
      <View
        style={[
          styles.categoryTrack,
          {
            backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
            borderColor: colors.border,
          },
        ]}
      >
        {(['RETAIL', 'SHAREHOLDER', 'HNI'] as IpoCategory[]).map((catKey) => {
          const isCatActive = selectedCategory === catKey;
          const info = CATEGORY_OPTIONS[catKey];
          return (
            <TouchableOpacity
              key={catKey}
              onPress={(e) => {
                e.stopPropagation();
                onCategorySelect(user.id, catKey);
              }}
              activeOpacity={0.75}
              style={[
                styles.categoryPill,
                isCatActive && {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.categoryPillText,
                  {
                    color: isCatActive ? colors.foreground : colors.mutedForeground,
                    fontFamily: isCatActive ? 'GoogleSansFlex_600SemiBold' : 'GoogleSansFlex_500Medium',
                  },
                ]}
              >
                {info.shortLabel}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {selectedCategory === 'SHAREHOLDER' && (
        <Text style={[styles.categoryNoticeText, { color: colors.mutedForeground }]}>
          Requires parent company shares held on record date (max ₹2L)
        </Text>
      )}

      {/* Account & Mandate Config Row */}
      <View style={[styles.configRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <TouchableOpacity
          onPress={() => onBankPress(user.id)}
          style={styles.configItem}
          activeOpacity={0.7}
        >
          <Feather name="credit-card" size={12} color={colors.mutedForeground} />
          <Text style={[styles.configText, { color: selectedBank ? colors.foreground : colors.mutedForeground }]} numberOfLines={1}>
            {selectedBank || 'Bank (Optional)'}
          </Text>
          <Feather name="chevron-down" size={12} color={colors.mutedForeground} />
        </TouchableOpacity>

        <View style={[styles.configDivider, { backgroundColor: colors.border }]} />

        <TouchableOpacity
          onPress={() => onUpiPress(user.id)}
          style={styles.configItem}
          activeOpacity={0.7}
        >
          <Feather name="smartphone" size={12} color={colors.mutedForeground} />
          <Text style={[styles.configText, { color: selectedUPI ? colors.foreground : colors.mutedForeground }]} numberOfLines={1}>
            {selectedUPI || 'UPI (Optional)'}
          </Text>
          <Feather name="chevron-down" size={12} color={colors.mutedForeground} />
        </TouchableOpacity>
      </View>

      {/* Lot Selection Row */}
      {isApplied ? (
        <View style={[styles.appliedNoticeRow, { borderTopColor: colors.border }]}>
          <Feather name="check-circle" size={14} color={isDark ? '#34D399' : '#059669'} />
          <Text style={[styles.appliedNoticeText, { color: isDark ? '#34D399' : '#059669' }]}>
            Already submitted ({CATEGORY_OPTIONS[selectedCategory].shortLabel})
          </Text>
        </View>
      ) : (
        <View style={[styles.lotSelectionRow, { borderTopColor: colors.border }]}>
          <View style={styles.lotSelectLeftCol}>
            <Text style={[styles.lotSelectKey, { color: colors.mutedForeground }]}>
              BID QUANTITY
            </Text>
            {currentLots > 0 ? (
              <Text style={[styles.lotSelectSub, { color: colors.foreground }]}>
                {totalShares} Shares · {formatCurrency(totalAmt)}
              </Text>
            ) : null}
          </View>

          <TouchableOpacity
            onPress={() => onLotPress(user.id)}
            activeOpacity={0.8}
            style={[
              styles.lotSelectTrigger,
              {
                borderColor: currentLots > 0 ? colors.foreground : colors.border,
                backgroundColor: currentLots > 0 ? colors.surface : 'transparent',
              },
            ]}
          >
            <Text
              style={[
                styles.lotSelectVal,
                { color: currentLots > 0 ? colors.foreground : colors.mutedForeground },
              ]}
            >
              {currentLots > 0 ? `${currentLots} Lot${currentLots > 1 ? 's' : ''}` : 'Select Lots'}
            </Text>
            <Feather
              name="chevron-right"
              size={14}
              color={currentLots > 0 ? colors.foreground : colors.mutedForeground}
            />
          </TouchableOpacity>
        </View>
      )}
    </TouchableOpacity>
  );
});

function ApplyIPOScreenContent() {
  const colors = useColors();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { card } = useResponsiveDimensions();
  const logoMetrics = getIpoCardLogoMetrics(card.logoSize);

  const db = useSQLiteContext();
  const params = useLocalSearchParams<{
    ipoId?: string;
    id?: string;
    name?: string;
    ipo_name?: string;
    company_name?: string;
    symbol?: string;
    item?: string;
    priceBandLow?: string;
    priceBandHigh?: string;
    buy_price?: string;
    lotSize?: string;
    closeDate?: string;
    openDate?: string;
    logoUrl?: string;
    issueType?: string;
  }>();
  const { showSuccess, showError } = useDialog();
  const { users, ipos, applications, bankAccounts, addBulkApplications } = useDB();
  const { isGateVisible, gatedFeature, rewardStatusMessage, closeGate, onRewardedSuccess, requireApplicationCapacity } = useProGate();

  const topPad = Platform.OS === 'web' ? 20 : insets.top;

  const targetParamId = params.ipoId || params.id || params.name || params.ipo_name || params.company_name || null;
  const [selectedIpoId, setSelectedIpoId] = useState<string | null>(targetParamId);
  const [masterRecord, setMasterRecord] = useState<IPOMasterRecord | null>(null);

  const parsedItem: BackendIpo | null = useMemo(() => {
    if (params.item) {
      try {
        return typeof params.item === 'string' ? JSON.parse(params.item) : (params.item as any);
      } catch (e) {
        if (__DEV__) console.warn('[ApplyIPO] Failed to parse params.item', e);
      }
    }
    return null;
  }, [params.item]);

  const [backendIpoRecord, setBackendIpoRecord] = useState<BackendIpo | null>(parsedItem);
  const [userLotQuantities, setUserLotQuantities] = useState<Record<string, number>>({});
  const [userSelectedBank, setUserSelectedBank] = useState<Record<string, string>>({});
  const [userSelectedUPI, setUserSelectedUPI] = useState<Record<string, string>>({});
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(new Set());
  const [userSelectedCategory, setUserSelectedCategory] = useState<Record<string, IpoCategory>>({});
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const isSubmittingRef = React.useRef(false);

  useEffect(() => {
    if (parsedItem) {
      setBackendIpoRecord(parsedItem);
    }
  }, [parsedItem]);

  // Pickers State
  const [hasManualIpoSelection] = useState(false);
  const [activeLotPickerUserId, setActiveLotPickerUserId] = useState<string | null>(null);
  const [activeBankPickerUserId, setActiveBankPickerUserId] = useState<string | null>(null);
  const [activeUpiPickerUserId, setActiveUpiPickerUserId] = useState<string | null>(null);

  // Success Modal State
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [submittedCount, setSubmittedCount] = useState(0);
  const [submittedIpoName, setSubmittedIpoName] = useState('');
  const [submittedLots, setSubmittedLots] = useState(0);
  const [submittedAmount, setSubmittedAmount] = useState(0);

  const repo = useMemo(() => new IPORepository(db), [db]);
  const activeUsers = useMemo(() => users.filter((u) => u.archived !== 1), [users]);
  const activeIPOs = useMemo(() => {
    return ipos.filter((ipo) => {
      if (ipo.archived !== 0) return false;
      const name = (ipo.ipo_name || ipo.company_name || '').trim();
      if (!name || name.toUpperCase() === 'IPO' || name.toLowerCase().includes('test')) return false;
      const st = ((ipo as any).status || (ipo as any).lifecycle_status || '').toUpperCase();
      return !st.includes('CLOSED') && !st.includes('ALLOT') && !st.includes('LIST');
    });
  }, [ipos]);

  // Fetch record from ipo_master or backend API if selectedIpoId is passed
  useEffect(() => {
    async function resolveMaster() {
      if (!selectedIpoId) return;
      if (!hasManualIpoSelection && (backendIpoRecord || parsedItem)) return;
      try {
        const found = await repo.getById(selectedIpoId);
        if (found) {
          setMasterRecord(found);
        } else {
          const searchResults = await repo.search(selectedIpoId);
          if (searchResults && searchResults.length > 0) {
            setMasterRecord(searchResults[0]);
          } else {
            const bIpo = await backendIpoApiService.getBackendIpoDetail(selectedIpoId);
            if (bIpo) {
              setBackendIpoRecord(bIpo);
            }
          }
        }
      } catch (err) {
        if (__DEV__) console.warn('[ApplyIPO] Could not fetch master/backend IPO record', err);
      }
    }
    resolveMaster();
  }, [selectedIpoId, repo, backendIpoRecord, parsedItem, hasManualIpoSelection]);

  // Match selected IPO by id, company_name, or ipo_name from master or local listings
  const selectedIPO = useMemo(() => {
    if (!selectedIpoId) return undefined;
    const target = selectedIpoId.toLowerCase().trim();

    // 1. Check backend IPO record (from passed params or API fetch)
    const bIpo = hasManualIpoSelection ? backendIpoRecord : (backendIpoRecord || parsedItem);
    if (
      bIpo &&
      (bIpo.id?.toLowerCase() === target ||
        bIpo.symbol?.toLowerCase() === target ||
        (bIpo.company?.displayName || bIpo.companyName)?.toLowerCase().trim() === target ||
        target === params.ipoId?.toLowerCase() ||
        target === params.id?.toLowerCase())
    ) {
      const priceHigh =
        bIpo.priceBandHigh != null
          ? Number(bIpo.priceBandHigh)
          : (bIpo as any).price_band_max != null
          ? Number((bIpo as any).price_band_max)
          : null;
      const priceLow =
        bIpo.priceBandLow != null
          ? Number(bIpo.priceBandLow)
          : (bIpo as any).price_band_min != null
          ? Number((bIpo as any).price_band_min)
          : null;
      const price =
        priceHigh ||
        priceLow ||
        (bIpo.issuePriceInr != null
          ? Number(bIpo.issuePriceInr)
          : (bIpo as any).buy_price != null
          ? Number((bIpo as any).buy_price)
          : (params.buy_price ? parseFloat(params.buy_price) : 0));
      const compName =
        bIpo.company?.displayName || bIpo.companyName || bIpo.symbol || params.name || params.company_name || 'IPO';
      return {
        id: bIpo.id || selectedIpoId,
        company_name: compName,
        ipo_name: compName,
        buy_price: typeof price === 'string' ? parseFloat(price) : (price || 0),
        quantity: resolveIpoLotSize(bIpo) || (params.lotSize ? parseInt(params.lotSize, 10) : 1),
        issue_type: (bIpo.marketSegment === 'SME' || (bIpo as any).issue_type === 'SME' || (bIpo as any).issueType === 'SME' || params.issueType === 'SME') ? 'SME' : 'Mainboard',
        exchange: bIpo.exchange || 'NSE, BSE',
        close_date: bIpo.closeDate || params.closeDate || '',
        open_date: bIpo.openDate || params.openDate || '',
      };
    }

    // 2. Check master record fetched from ipo_master
    if (masterRecord && masterRecord.id?.toLowerCase() === target) {
      const price = masterRecord.price_band_max || masterRecord.price_band_min || 0;
      return {
        id: masterRecord.id,
        company_name: masterRecord.company_name || masterRecord.ipo_name,
        ipo_name: masterRecord.company_name || masterRecord.ipo_name,
        buy_price: price,
        quantity: masterRecord.lot_size || 1,
        issue_type: masterRecord.issue_type || 'Mainboard',
        exchange: masterRecord.exchange || 'NSE, BSE',
        close_date: masterRecord.close_date || '',
        open_date: masterRecord.open_date || '',
        logo_url: masterRecord.logo_url || '',
      };
    }

    // 3. Check local ipo_listings from useDB()
    const fromListings = ipos.find(
      (i) =>
        i.id?.toLowerCase() === target ||
        (i as any).company_name?.toLowerCase().trim() === target ||
        i.ipo_name?.toLowerCase().trim() === target
    );
    if (fromListings) {
      return {
        id: fromListings.id,
        company_name: fromListings.ipo_name,
        ipo_name: fromListings.ipo_name,
        buy_price: fromListings.buy_price,
        quantity: fromListings.quantity,
        issue_type: fromListings.issue_type,
        exchange: fromListings.exchange,
        close_date: fromListings.close_date,
        open_date: fromListings.open_date,
        logo_url: fromListings.logo_url || '',
      };
    }

    // 4. Fallback to passed params (when opened directly from an IPO card)
    if (!hasManualIpoSelection && (params.name || params.company_name || params.ipo_name)) {
      const compName = params.company_name || params.ipo_name || params.name || 'IPO';
      const p = params.buy_price
        ? parseFloat(params.buy_price)
        : params.priceBandHigh
        ? parseFloat(params.priceBandHigh)
        : params.priceBandLow
        ? parseFloat(params.priceBandLow)
        : 0;
      return {
        id: selectedIpoId,
        company_name: compName,
        ipo_name: compName,
        buy_price: p,
        quantity: params.lotSize ? parseInt(params.lotSize, 10) : 1,
        issue_type: params.issueType || 'Mainboard',
        exchange: 'NSE, BSE',
        close_date: params.closeDate || '',
        open_date: params.openDate || '',
      };
    }

    return undefined;
  }, [ipos, selectedIpoId, masterRecord, backendIpoRecord, parsedItem, params, hasManualIpoSelection]);

  const isSme = useMemo(() => {
    const bIpo = backendIpoRecord || parsedItem;
    return (
      isSmeIpo(selectedIPO) ||
      isSmeIpo(bIpo as any) ||
      isSmeIpo(masterRecord) ||
      (params.issueType || '').toUpperCase().includes('SME')
    );
  }, [selectedIPO, backendIpoRecord, parsedItem, masterRecord, params.issueType]);
  const defaultLotCount = isSme ? 2 : 1;

  // Ensure any selected applicant defaults to at least 2 lots when an SME IPO is active
  React.useEffect(() => {
    if (!isSme || selectedUserIds.size === 0) return;
    setUserLotQuantities((prev) => {
      let changed = false;
      const next = { ...prev };
      selectedUserIds.forEach((uid) => {
        if ((next[uid] ?? 1) < 2) {
          next[uid] = 2;
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [isSme, selectedIpoId, selectedUserIds]);

  React.useEffect(() => {
    if (params.ipoId) {
      setSelectedIpoId(params.ipoId);
    } else if (!selectedIpoId && activeIPOs.length > 0) {
      setSelectedIpoId(activeIPOs[0].id);
    }
  }, [params.ipoId, activeIPOs]);

  // Reset selections when target IPO changes
  React.useEffect(() => {
    setSelectedUserIds(new Set());
    setUserLotQuantities({});
  }, [selectedIpoId]);

  // Aggregate Order Summary Calculation
  const orderSummary = useMemo(() => {
    let totalLots = 0;
    let totalShares = 0;
    let totalAmount = 0;
    const lotSize = resolveIpoLotSize(selectedIPO) || selectedIPO?.quantity || 1;
    const unitPrice = selectedIPO?.buy_price || 0;

    selectedUserIds.forEach((uid) => {
      const lots = userLotQuantities[uid] || defaultLotCount;
      totalLots += lots;
      totalShares += lots * lotSize;
      totalAmount += lots * lotSize * unitPrice;
    });

    return {
      applicantCount: selectedUserIds.size,
      totalLots,
      totalShares,
      totalAmount,
    };
  }, [selectedUserIds, userLotQuantities, selectedIPO, defaultLotCount]);

  // Precompute set of already applied user ID + category combinations for selected IPO
  const appliedUserCategorySet = useMemo(() => {
    if (!selectedIpoId) return new Set<string>();
    const set = new Set<string>();
    for (const a of applications) {
      if (a.ipo_id === selectedIpoId && a.status !== 'Cancelled') {
        const cat = (a.category || 'RETAIL').toUpperCase().trim();
        set.add(`${a.user_id}_${cat}`);
      }
    }
    return set;
  }, [applications, selectedIpoId]);

  const toggleApplicantSelection = useCallback((userId: string) => {
    const cat = userSelectedCategory[userId] || 'RETAIL';
    if (appliedUserCategorySet.has(`${userId}_${cat}`)) return;

    const isSelected = selectedUserIds.has(userId);

    if (isSelected) {
      setUserLotQuantities((prev) => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });
      setSelectedUserIds((prev) => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    } else {
      setUserLotQuantities((prev) => ({
        ...prev,
        [userId]: prev[userId] && prev[userId] >= defaultLotCount ? prev[userId] : defaultLotCount,
      }));
      setSelectedUserIds((prev) => {
        const next = new Set(prev);
        next.add(userId);
        return next;
      });
    }
    Haptics.selectionAsync();
  }, [appliedUserCategorySet, defaultLotCount, selectedUserIds, userSelectedCategory]);

  const handleCategorySelect = useCallback((userId: string, category: IpoCategory) => {
    setUserSelectedCategory((prev) => ({ ...prev, [userId]: category }));
    const isAlreadyApplied = appliedUserCategorySet.has(`${userId}_${category}`);
    if (isAlreadyApplied) {
      setSelectedUserIds((prev) => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    }
    Haptics.selectionAsync();
  }, [appliedUserCategorySet]);

  const handleSelectAllApplicants = useCallback(() => {
    const eligibleUsers = activeUsers.filter((u) => {
      const cat = userSelectedCategory[u.id] || 'RETAIL';
      return !appliedUserCategorySet.has(`${u.id}_${cat}`);
    });
    const allSelected = eligibleUsers.length > 0 && eligibleUsers.every((u) => selectedUserIds.has(u.id));

    if (allSelected) {
      // Deselect all
      setSelectedUserIds(new Set());
      setUserLotQuantities({});
    } else {
      // Select all eligible
      const next = new Set(selectedUserIds);
      const nextLots = { ...userLotQuantities };
      eligibleUsers.forEach((u) => {
        next.add(u.id);
        if (!nextLots[u.id] || nextLots[u.id] < defaultLotCount) {
          nextLots[u.id] = defaultLotCount;
        }
      });
      setSelectedUserIds(next);
      setUserLotQuantities(nextLots);
    }
    Haptics.selectionAsync();
  }, [activeUsers, appliedUserCategorySet, defaultLotCount, selectedUserIds, userLotQuantities, userSelectedCategory]);

  const handleBankPress = useCallback((userId: string) => {
    setActiveBankPickerUserId(userId);
  }, []);

  const handleUpiPress = useCallback((userId: string) => {
    setActiveUpiPickerUserId(userId);
  }, []);

  const handleLotPress = useCallback((userId: string) => {
    setActiveLotPickerUserId(userId);
  }, []);

  const handleAvatarError = useCallback((userId: string) => {
    setFailedAvatars((prev) => ({ ...prev, [userId]: true }));
  }, []);

  const handleBulkSubmit = async () => {
    if (loading || isSubmittingRef.current) return;
    if (!selectedIpoId) {
      showError('IPO Required', 'Please select an IPO first.');
      return;
    }
    if (selectedUserIds.size === 0) {
      showError('Applicants Required', 'Please select at least one applicant.');
      return;
    }

    const bIpo = backendIpoRecord || parsedItem;
    const unitPrice =
      (bIpo?.priceBandHigh && Number(bIpo.priceBandHigh) > 0)
        ? Number(bIpo.priceBandHigh)
        : ((bIpo as any)?.price_band_max && Number((bIpo as any).price_band_max) > 0)
        ? Number((bIpo as any).price_band_max)
        : (bIpo?.priceBandLow && Number(bIpo.priceBandLow) > 0)
        ? Number(bIpo.priceBandLow)
        : ((bIpo as any)?.price_band_min && Number((bIpo as any).price_band_min) > 0)
        ? Number((bIpo as any).price_band_min)
        : (selectedIPO?.buy_price && selectedIPO.buy_price > 0)
        ? selectedIPO.buy_price
        : 0;
    const lotQty = resolveIpoLotSize(selectedIPO || bIpo) || selectedIPO?.quantity || 1;
    const offerCats = getIpoOfferCategories(bIpo || selectedIPO);

    // Bid validation before execution against selected category rules
    for (const uid of Array.from(selectedUserIds)) {
      const cat = userSelectedCategory[uid] || 'RETAIL';
      const lots = userLotQuantities[uid] ?? defaultLotCount;
      const catConfig = offerCats.find(
        (c) => (c.category || '').toUpperCase().trim() === cat
      );
      const val = validateCategoryBid({
        category: cat,
        lots,
        unitPrice,
        lotSize: lotQty,
        isSme,
        categoryConfig: catConfig,
      });
      if (!val.valid) {
        showError('Invalid Application', val.error || `Invalid bid for ${CATEGORY_OPTIONS[cat].shortLabel} category.`);
        return;
      }
    }

    const executeBulkSubmit = async () => {
      if (isSubmittingRef.current) return;
      isSubmittingRef.current = true;
      setLoading(true);
      try {
        const bankNameMap: Record<string, string> = {};
        const upiAppMap: Record<string, string> = {};
        Array.from(selectedUserIds).forEach((uid) => {
          const u = users.find((usr) => usr.id === uid);
          const selectedBank = userSelectedBank[uid] !== undefined ? userSelectedBank[uid] : (u?.bank_name || '');
          const selectedUPI = userSelectedUPI[uid] !== undefined ? userSelectedUPI[uid] : (u?.upi_id || u?.upi_app || '');
          if (selectedBank) bankNameMap[uid] = selectedBank;
          if (selectedUPI) upiAppMap[uid] = selectedUPI;
        });

        const count = selectedUserIds.size;
        const targetIpoName =
          selectedIPO?.company_name ||
          selectedIPO?.ipo_name ||
          masterRecord?.company_name ||
          backendIpoRecord?.company?.displayName ||
          backendIpoRecord?.companyName ||
          params.name ||
          params.company_name ||
          'IPO';
        const lotsCount = orderSummary.totalLots;
        const amountVal = orderSummary.totalAmount;

        // Ensure local SQLite listing has the complete enriched record before adding applications
        const now = new Date().toISOString();
        const cDate = selectedIPO?.close_date || bIpo?.closeDate || params.closeDate || '';
        const oDate = selectedIPO?.open_date || bIpo?.openDate || params.openDate || '';
        const sym = bIpo?.symbol || params.symbol || '';
        const logo = bIpo?.company?.logoUrl || bIpo?.logoUrl || params.logoUrl || '';

        await safeRunAsync(
          db,
          `INSERT INTO ipo_listings (
            id, ipo_name, company_name, symbol, buy_price, quantity, open_date, close_date, listing_date, allotment_date,
            registrar, exchange, issue_type, archived, is_favorite, logo_url, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', '', '', 'NSE, BSE', 'Mainboard', 0, 0, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            ipo_name = COALESCE(NULLIF(excluded.ipo_name, ''), ipo_listings.ipo_name),
            company_name = COALESCE(NULLIF(excluded.company_name, ''), ipo_listings.company_name),
            symbol = COALESCE(NULLIF(excluded.symbol, ''), ipo_listings.symbol),
            buy_price = CASE WHEN excluded.buy_price > 0 THEN excluded.buy_price ELSE ipo_listings.buy_price END,
            quantity = CASE WHEN excluded.quantity > 0 THEN excluded.quantity ELSE ipo_listings.quantity END,
            open_date = COALESCE(NULLIF(excluded.open_date, ''), ipo_listings.open_date),
            close_date = COALESCE(NULLIF(excluded.close_date, ''), ipo_listings.close_date),
            logo_url = COALESCE(NULLIF(excluded.logo_url, ''), ipo_listings.logo_url),
            updated_at = excluded.updated_at`,
          [selectedIpoId, targetIpoName, targetIpoName, sym, unitPrice, lotQty, oDate, cDate, logo, now, now],
          'applyIpo.upsertListing'
        );

        await addBulkApplications(
          selectedIpoId,
          Array.from(selectedUserIds),
          bankNameMap,
          upiAppMap,
          userLotQuantities,
          undefined,
          userSelectedCategory
        );
        backendSyncEmitter.notifyChange('applications');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

        setSubmittedCount(count);
        setSubmittedIpoName(targetIpoName);
        setSubmittedLots(lotsCount);
        setSubmittedAmount(amountVal);
        setShowSuccessModal(true);
      } catch (err: any) {
        if (__DEV__) console.error('[ApplyIPO] Bulk application submission error:', err);
        showError('Submission Error', 'Failed to submit IPO applications. Please try again.');
      } finally {
        isSubmittingRef.current = false;
        setLoading(false);
      }
    };

    const batchCount = selectedUserIds.size || 1;
    requireApplicationCapacity(() => {
      void executeBulkSubmit();
    }, batchCount);
  };

  const handleSuccessDone = () => {
    setShowSuccessModal(false);
    if (router.canGoBack()) {
      router.back();
    } else {
      if (typeof (router as any).navigate === 'function') {
        (router as any).navigate('/(tabs)/ipos');
      } else {
        router.replace('/(tabs)/ipos');
      }
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* ── App Bar Header ── */}
      <ScreenHeader
        title="Apply IPO"
        centerTitle
        showBack
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: topPad + 60 + 12,
            paddingBottom: insets.bottom + 120,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Selected IPO Showcase Card ── */}
        <View
          style={[styles.ipoShowcaseCard, { backgroundColor: colors.card, borderColor: colors.border }]}
        >
          <View style={[styles.ipoShowcaseTop, { gap: 10 }]}>
            {/* Logo / Avatar */}
            {(() => {
              const bIpo = hasManualIpoSelection ? backendIpoRecord : (backendIpoRecord || parsedItem);
              const logoUrl =
                (selectedIPO as any)?.logo_url ||
                bIpo?.company?.logoUrl ||
                bIpo?.logoUrl ||
                (bIpo as any)?.logo_url ||
                (masterRecord?.id?.toLowerCase() === selectedIpoId?.toLowerCase().trim() ? masterRecord?.logo_url : undefined) ||
                (!hasManualIpoSelection ? params.logoUrl : undefined);
              const ipoName =
                selectedIPO?.company_name ||
                selectedIPO?.ipo_name ||
                bIpo?.company?.displayName ||
                bIpo?.companyName ||
                bIpo?.symbol ||
                (!hasManualIpoSelection ? (params.name || params.company_name) : '') ||
                '';
              const initials = ipoName
                .replace(/[^a-zA-Z0-9\s]/g, '')
                .split(' ')
                .slice(0, 2)
                .map((w: string) => w[0])
                .join('')
                .toUpperCase();
              return logoUrl ? (
                <View
                  style={[
                    styles.showcaseLogoWrap,
                    {
                      width: logoMetrics.size,
                      height: logoMetrics.size,
                      borderRadius: logoMetrics.radius,
                      borderColor: isDark ? '#334155' : '#E2E8F0',
                      backgroundColor: '#FFFFFF',
                    },
                  ]}
                >
                  <Image source={{ uri: getResolvedLogoUrl(logoUrl) || logoUrl }} style={styles.showcaseLogo} resizeMode="contain" />
                </View>
              ) : ipoName ? (
                <View
                  style={[
                    styles.showcaseLogoWrap,
                    {
                      width: logoMetrics.size,
                      height: logoMetrics.size,
                      borderRadius: logoMetrics.radius,
                      borderColor: isDark ? '#334155' : '#E5E7EB',
                      backgroundColor: '#FFFFFF',
                    },
                  ]}
                >
                  <LinearGradient
                    colors={getAvatarGradient(ipoName)}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={styles.showcaseAvatar}
                  >
                    <Text style={[styles.showcaseAvatarText, { fontSize: logoMetrics.avatarFontSize }]}>{initials || '?'}</Text>
                  </LinearGradient>
                </View>
              ) : null;
            })()}

            <View style={{ flex: 1, minWidth: 0, paddingLeft: 2, paddingRight: 4 }}>
              <Text style={[styles.ipoShowcaseTitle, { color: colors.foreground }]} numberOfLines={1}>
                {selectedIPO?.company_name ||
                  selectedIPO?.ipo_name ||
                  (!hasManualIpoSelection ? (backendIpoRecord?.company?.displayName || backendIpoRecord?.companyName || params.name || params.company_name) : undefined) ||
                  'No IPO Selected'}
              </Text>
              <IpoSegmentBadge
                isSme={isSme}
                style={{ marginTop: 5, alignSelf: 'flex-start' }}
              />
            </View>
          </View>

          <View style={[styles.metricsBar, { borderTopColor: colors.border }]}>
            <View style={styles.metricCell}>
              <Text style={[styles.metricKey, { color: colors.mutedForeground }]}>PRICE BAND</Text>
              <Text style={[styles.metricVal, { color: colors.foreground }]}>
                {(() => {
                  const bIpo = hasManualIpoSelection ? backendIpoRecord : (backendIpoRecord || parsedItem);
                  const activeMaster =
                    masterRecord?.id?.toLowerCase() === selectedIpoId?.toLowerCase().trim()
                      ? masterRecord
                      : null;
                  const high =
                    bIpo?.priceBandHigh != null
                      ? Number(bIpo.priceBandHigh)
                      : (bIpo as any)?.price_band_max != null
                      ? Number((bIpo as any).price_band_max)
                      : activeMaster?.price_band_max != null
                      ? Number(activeMaster.price_band_max)
                      : !hasManualIpoSelection && params.priceBandHigh
                      ? Number(params.priceBandHigh)
                      : null;
                  const low =
                    bIpo?.priceBandLow != null
                      ? Number(bIpo.priceBandLow)
                      : (bIpo as any)?.price_band_min != null
                      ? Number((bIpo as any).price_band_min)
                      : activeMaster?.price_band_min != null
                      ? Number(activeMaster.price_band_min)
                      : !hasManualIpoSelection && params.priceBandLow
                      ? Number(params.priceBandLow)
                      : null;

                  if (low && high) {
                    return low === high ? `₹${high}` : `₹${low} - ₹${high}`;
                  }
                  if (high) return `₹${high}`;
                  if (low) return `₹${low}`;
                  if (selectedIPO?.buy_price) return `₹${selectedIPO.buy_price}`;
                  return 'TBA';
                })()}
              </Text>
            </View>

            <View style={[styles.metricDivider, { backgroundColor: colors.border }]} />

            <View style={styles.metricCell}>
              <Text style={[styles.metricKey, { color: colors.mutedForeground }]}>LOT SIZE</Text>
              <Text style={[styles.metricVal, { color: colors.foreground }]}>
                {(() => {
                  const bIpo = hasManualIpoSelection ? backendIpoRecord : (backendIpoRecord || parsedItem);
                  const activeMaster =
                    masterRecord?.id?.toLowerCase() === selectedIpoId?.toLowerCase().trim()
                      ? masterRecord
                      : null;
                  const lot =
                    selectedIPO?.quantity ||
                    bIpo?.lotSize ||
                    activeMaster?.lot_size ||
                    (!hasManualIpoSelection && params.lotSize ? parseInt(params.lotSize, 10) : null);
                  return lot ? `${lot} Shares` : '1 Lot';
                })()}
              </Text>
            </View>

            <View style={[styles.metricDivider, { backgroundColor: colors.border }]} />

            <View style={styles.metricCell}>
              <Text style={[styles.metricKey, { color: colors.mutedForeground }]}>CLOSING DATE</Text>
              <Text style={[styles.metricVal, { color: isDark ? '#F87171' : '#DC2626' }]}>
                {(() => {
                  const bIpo = hasManualIpoSelection ? backendIpoRecord : (backendIpoRecord || parsedItem);
                  const activeMaster =
                    masterRecord?.id?.toLowerCase() === selectedIpoId?.toLowerCase().trim()
                      ? masterRecord
                      : null;
                  const cDate =
                    selectedIPO?.close_date ||
                    bIpo?.closeDate ||
                    activeMaster?.close_date ||
                    (!hasManualIpoSelection ? params.closeDate : undefined);
                  if (cDate && cDate.trim() && cDate.toLowerCase() !== 'open') {
                    const formatted = formatDate(cDate);
                    return formatted !== 'N/A' ? formatted : cDate;
                  }
                  return 'Closing Soon';
                })()}
              </Text>
            </View>
          </View>
        </View>

        {/* ── Applicants List ── */}
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>
            APPLICANTS ({selectedUserIds.size} SELECTED)
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {activeUsers.length > 0 && (
              <TouchableOpacity onPress={handleSelectAllApplicants}>
                <Text style={[styles.changeIpoText, { color: colors.primary }]}>
                  {activeUsers
                    .filter((u) => !applications.some((a) => a.ipo_id === selectedIpoId && a.user_id === u.id && a.status !== 'Cancelled'))
                    .every((u) => selectedUserIds.has(u.id)) && selectedUserIds.size > 0
                    ? 'Deselect All'
                    : 'Select All'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {activeUsers.length === 0 ? (
          <View style={[styles.emptyBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Feather name="users" size={24} color={colors.mutedForeground} />
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
              No investor profiles found. Create user profiles to apply.
            </Text>
          </View>
        ) : (
          activeUsers.map((u) => {
            const userCategory = userSelectedCategory[u.id] || 'RETAIL';
            const isApplied = appliedUserCategorySet.has(`${u.id}_${userCategory}`);
            const isSelected = selectedUserIds.has(u.id) && !isApplied;
            const currentLots = isSelected ? (userLotQuantities[u.id] || defaultLotCount) : 0;
            const selectedBank = userSelectedBank[u.id] !== undefined ? userSelectedBank[u.id] : (u.bank_name || '');
            const selectedUPI = userSelectedUPI[u.id] !== undefined ? userSelectedUPI[u.id] : (u.upi_id || u.upi_app || '');

            return (
              <ApplicantRowItem
                key={u.id}
                user={u}
                isApplied={isApplied}
                isSelected={isSelected}
                currentLots={currentLots}
                lotSize={selectedIPO?.quantity || 1}
                unitPrice={selectedIPO?.buy_price || 0}
                selectedBank={selectedBank}
                selectedUPI={selectedUPI}
                selectedCategory={userCategory}
                isFailedAvatar={Boolean(failedAvatars[u.id])}
                isDark={isDark}
                colors={colors}
                onToggle={toggleApplicantSelection}
                onBankPress={handleBankPress}
                onUpiPress={handleUpiPress}
                onLotPress={handleLotPress}
                onAvatarError={handleAvatarError}
                onCategorySelect={handleCategorySelect}
              />
            );
          })
        )}

      </ScrollView>

      {/* ── Sticky Order Summary Footer ── */}
      <View
        style={[
          styles.stickyFooter,
          {
            backgroundColor: colors.card,
            borderTopColor: colors.border,
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
      >
        <View style={styles.footerSummaryRow}>
          <View>
            <Text style={[styles.footerSummaryKey, { color: colors.mutedForeground }]}>TOTAL INVESTMENT</Text>
            <Text style={[styles.footerSummaryVal, { color: colors.foreground }]}>
              {formatCurrency(orderSummary.totalAmount)}
            </Text>
            <Text style={[styles.footerSummarySub, { color: colors.mutedForeground }]}>
              {orderSummary.applicantCount} Applicant{orderSummary.applicantCount !== 1 ? 's' : ''} · {orderSummary.totalLots} Lots ({orderSummary.totalShares} Shares)
            </Text>
          </View>

          <Button
            variant="primary"
            size="md"
            title="Submit Bids"
            loading={loading}
            disabled={loading || !selectedIpoId || selectedUserIds.size === 0}
            onPress={handleBulkSubmit}
          />
        </View>
      </View>

      {/* ── Lot Selector Modal ── */}
      <Modal visible={Boolean(activeLotPickerUserId)} transparent animationType="fade" onRequestClose={() => setActiveLotPickerUserId(null)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setActiveLotPickerUserId(null)}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border, maxHeight: 420, padding: 0 }]}>
            <ScrollView keyboardShouldPersistTaps="handled">
              {(isSme
                ? [0, ...Array.from({ length: 19 }, (_, i) => i + 2)]
                : Array.from({ length: 20 }, (_, i) => i)
              ).map((lotCount) => {
                const lotSize = selectedIPO?.quantity || 1;
                const unitPrice = selectedIPO?.buy_price || 0;
                const totalShares = lotCount * lotSize;
                const totalCost = totalShares * unitPrice;
                const userId = activeLotPickerUserId;
                const isSelected = userId ? (userLotQuantities[userId] || 0) === lotCount : false;

                return (
                  <TouchableOpacity
                    key={lotCount}
                    onPress={() => {
                      if (userId) {
                        setUserLotQuantities((prev) => ({ ...prev, [userId]: lotCount }));
                        setSelectedUserIds((prev) => {
                          const n = new Set(prev);
                          if (lotCount > 0) n.add(userId);
                          else n.delete(userId);
                          return n;
                        });
                      }
                      setActiveLotPickerUserId(null);
                    }}
                    style={[
                      styles.modalOptionRow,
                      { borderBottomColor: colors.border, backgroundColor: isSelected ? colors.surface : 'transparent' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.lotOptionText,
                        { color: isSelected ? colors.primary : colors.foreground },
                        isSelected && { fontFamily: 'GoogleSansFlex_700Bold' },
                      ]}
                    >
                      {lotCount === 0 ? '0 Lots (Remove)' : `${lotCount} Lot${lotCount > 1 ? 's' : ''} (${totalShares} Shares) · ${formatCurrency(totalCost)}`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Bank Selector Modal ── */}
      <Modal visible={Boolean(activeBankPickerUserId)} transparent animationType="fade" onRequestClose={() => setActiveBankPickerUserId(null)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setActiveBankPickerUserId(null)}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Select ASBA Bank Account</Text>
              <TouchableOpacity onPress={() => setActiveBankPickerUserId(null)} hitSlop={8}>
                <Feather name="x" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled">
              {(() => {
                const currentBank = activeBankPickerUserId
                  ? (userSelectedBank[activeBankPickerUserId] !== undefined
                      ? userSelectedBank[activeBankPickerUserId]
                      : (users.find((u) => u.id === activeBankPickerUserId)?.bank_name || ''))
                  : '';
                return (
                  <TouchableOpacity
                    onPress={() => {
                      if (activeBankPickerUserId) {
                        setUserSelectedBank((prev) => ({ ...prev, [activeBankPickerUserId]: '' }));
                        Haptics.selectionAsync();
                      }
                      setActiveBankPickerUserId(null);
                    }}
                    style={[
                      styles.modalOptionRow,
                      {
                        borderBottomColor: colors.border,
                        backgroundColor: currentBank === '' ? colors.surface : 'transparent',
                        justifyContent: 'space-between',
                      },
                    ]}
                  >
                    <Text style={[styles.modalOptionName, { color: currentBank === '' ? colors.primary : colors.mutedForeground }]}>
                      None (Optional)
                    </Text>
                    {currentBank === '' && <Feather name="check" size={16} color={colors.primary} />}
                  </TouchableOpacity>
                );
              })()}
              {bankAccounts.length === 0 ? (
                <Text style={[styles.modalEmptyText, { color: colors.mutedForeground }]}>
                  No bank accounts added yet. Bank selection is optional.
                </Text>
              ) : (
                bankAccounts.map((b) => {
                  const currentBank = activeBankPickerUserId
                    ? (userSelectedBank[activeBankPickerUserId] !== undefined
                        ? userSelectedBank[activeBankPickerUserId]
                        : (users.find((u) => u.id === activeBankPickerUserId)?.bank_name || ''))
                    : '';
                  const isSelected = currentBank === b.bank_name;
                  return (
                    <TouchableOpacity
                      key={b.id}
                      onPress={() => {
                        if (activeBankPickerUserId) {
                          setUserSelectedBank((prev) => ({ ...prev, [activeBankPickerUserId]: b.bank_name }));
                          Haptics.selectionAsync();
                        }
                        setActiveBankPickerUserId(null);
                      }}
                      style={[
                        styles.modalOptionRow,
                        {
                          borderBottomColor: colors.border,
                          backgroundColor: isSelected ? colors.surface : 'transparent',
                          justifyContent: 'space-between',
                        },
                      ]}
                    >
                      <Text style={[styles.modalOptionName, { color: isSelected ? colors.primary : colors.foreground }]}>
                        {b.bank_name}
                      </Text>
                      {isSelected && <Feather name="check" size={16} color={colors.primary} />}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── UPI App Selector Modal ── */}
      <Modal visible={Boolean(activeUpiPickerUserId)} transparent animationType="fade" onRequestClose={() => setActiveUpiPickerUserId(null)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setActiveUpiPickerUserId(null)}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Select UPI App</Text>
              <TouchableOpacity onPress={() => setActiveUpiPickerUserId(null)} hitSlop={8}>
                <Feather name="x" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled">
              {(() => {
                const currentUpi = activeUpiPickerUserId
                  ? (userSelectedUPI[activeUpiPickerUserId] !== undefined
                      ? userSelectedUPI[activeUpiPickerUserId]
                      : (users.find((u) => u.id === activeUpiPickerUserId)?.upi_id ||
                         users.find((u) => u.id === activeUpiPickerUserId)?.upi_app ||
                         ''))
                  : '';
                return (
                  <TouchableOpacity
                    onPress={() => {
                      if (activeUpiPickerUserId) {
                        setUserSelectedUPI((prev) => ({ ...prev, [activeUpiPickerUserId]: '' }));
                        Haptics.selectionAsync();
                      }
                      setActiveUpiPickerUserId(null);
                    }}
                    style={[
                      styles.modalOptionRow,
                      {
                        borderBottomColor: colors.border,
                        backgroundColor: currentUpi === '' ? colors.surface : 'transparent',
                        justifyContent: 'space-between',
                      },
                    ]}
                  >
                    <Text style={[styles.modalOptionName, { color: currentUpi === '' ? colors.primary : colors.mutedForeground }]}>
                      None (Optional)
                    </Text>
                    {currentUpi === '' && <Feather name="check" size={16} color={colors.primary} />}
                  </TouchableOpacity>
                );
              })()}
              {DEFAULT_UPI_APPS.map((app) => {
                const currentUpi = activeUpiPickerUserId
                  ? (userSelectedUPI[activeUpiPickerUserId] !== undefined
                      ? userSelectedUPI[activeUpiPickerUserId]
                      : (users.find((u) => u.id === activeUpiPickerUserId)?.upi_id ||
                         users.find((u) => u.id === activeUpiPickerUserId)?.upi_app ||
                         ''))
                  : '';
                const isSelected = currentUpi === app;
                return (
                  <TouchableOpacity
                    key={app}
                    onPress={() => {
                      if (activeUpiPickerUserId) {
                        setUserSelectedUPI((prev) => ({ ...prev, [activeUpiPickerUserId]: app }));
                        Haptics.selectionAsync();
                      }
                      setActiveUpiPickerUserId(null);
                    }}
                    style={[
                      styles.modalOptionRow,
                      {
                        borderBottomColor: colors.border,
                        backgroundColor: isSelected ? colors.surface : 'transparent',
                        justifyContent: 'space-between',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.modalOptionName,
                        { color: isSelected ? colors.primary : colors.foreground },
                      ]}
                    >
                      {app}
                    </Text>
                    {isSelected && <Feather name="check" size={16} color={colors.primary} />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Submission Success Modal ── */}
      <ApplicationSuccessModal
        visible={showSuccessModal}
        submittedCount={submittedCount}
        submittedIpoName={submittedIpoName}
        submittedLots={submittedLots}
        submittedAmount={submittedAmount}
        onDone={handleSuccessDone}
      />

      <ProGateSheet
        visible={isGateVisible}
        feature={gatedFeature}
        statusMessage={rewardStatusMessage}
        onClose={closeGate}
        onRewardedSuccess={onRewardedSuccess}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerEyebrow: {
    fontSize: 9,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.8,
  },
  headerTitle: {
    fontSize: 17,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  headerLinkText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  scrollContent: {
    padding: 16,
    gap: 16,
  },

  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.8,
  },
  changeIpoText: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },

  // IPO Showcase Card
  ipoShowcaseCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  ipoShowcaseTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ipoShowcaseTitle: {
    fontSize: 17,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.3,
  },
  showcaseLogoWrap: {
    width: 44,
    height: 44,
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
  showcaseLogo: {
    ...StyleSheet.absoluteFillObject,
    resizeMode: 'contain',
  },
  showcaseAvatar: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  showcaseAvatarText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  metricsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
  },
  metricCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricKey: {
    fontSize: 8,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  metricVal: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  metricDivider: {
    width: 1,
    height: 24,
  },

  emptyBox: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_400Regular',
    textAlign: 'center',
  },

  // Applicant Card
  applicantCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  applicantHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  applicantAvatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatarImage: {
    width: 38,
    height: 38,
    borderRadius: 19,
    overflow: 'hidden',
  },
  avatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  applicantName: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  applicantMeta: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 1,
  },
  applicantHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  selectedCheckBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brokerBadge: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  brokerText: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_700Bold',
  },

  categoryTrack: {
    flexDirection: 'row',
    borderRadius: 11,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  categoryPill: {
    flex: 1,
    minHeight: 32,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryPillText: {
    fontSize: 12,
  },
  categoryNoticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  categoryNoticeText: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_400Regular',
    flex: 1,
  },

  configRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  configItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  configText: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    flex: 1,
  },
  configDivider: {
    width: 1,
    height: 18,
    marginHorizontal: 8,
  },

  appliedNoticeRow: {
    borderTopWidth: 1,
    paddingTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  appliedNoticeText: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_700Bold',
  },

  lotSelectionRow: {
    borderTopWidth: 1,
    paddingTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lotSelectLeftCol: {
    flex: 1,
    gap: 2,
  },
  lotSelectKey: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.5,
  },
  lotSelectSub: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  lotSelectTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  lotSelectVal: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_700Bold',
  },

  bottomShortcuts: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginTop: 4,
  },
  shortcutText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    textDecorationLine: 'underline',
  },

  // Sticky Summary Footer
  stickyFooter: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  footerSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerSummaryKey: {
    fontSize: 9,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: 0.8,
  },
  footerSummaryVal: {
    fontSize: 18,
    fontFamily: 'GoogleSansFlex_700Bold',
    marginTop: 1,
  },
  footerSummarySub: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 1,
  },

  submitGoldBtn: {
    height: 48,
    borderRadius: 9999,
    paddingHorizontal: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitGoldBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  modalTitle: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  modalEmptyText: {
    padding: 20,
    textAlign: 'center',
    fontStyle: 'italic',
    fontSize: 13,
  },
  modalOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  modalOptionName: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  lotOptionText: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
});

export default function ApplyIPOScreen() {
  return <ApplyIPOScreenContent />;
}


