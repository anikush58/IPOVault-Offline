import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,

  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useSQLiteContext } from 'expo-sqlite';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { useDB } from '@/context/DBContext';
import { DesignSystem } from '@/constants/DesignSystem';
import { backendSyncEmitter } from '@/services/ipo/BackendSyncEmitter';
import { useDialog } from '@/context/DialogContext';
import { formatCurrency, getResolvedLogoUrl } from '@/utils/formatters';
import { backendIpoApiService } from '@/services/ipo/BackendIpoApiService';
import { ScoopedBottomSheet } from '@/components/ui/ScoopedBottomSheet';
import { Button } from '@/components/ui/Button';
import { BackendIpo } from '@/types/backend-ipo';
import { safeRunAsync } from '@/utils/sqliteDebug';
import { startPerfTimer } from '@/utils/performanceMetrics';
import { isIpoAvailableForBulkApply } from '@/utils/bulkApplyUtils';
import { isCustomAvatarUrl } from '@/utils/avatarUtils';
import { useProGate } from '@/hooks/useProGate';
import { ProGateSheet } from '@/components/gates/ProGateSheet';

import { calculateNormalizedIPOStatus } from '@/services/ipo/statusNormalizer';
import {
  IpoCategory,
  CATEGORY_OPTIONS,
  validateCategoryBid,
  getIpoOfferCategories,
  getCategoryLotLimits,
  CategoryLotLimits,
  resolveIpoLotSize,
  isSmeIpo,
} from '@/utils/ipoCategoryUtils';

function parseDateOnly(dateStr?: string | null): string | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const clean = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  if (/^\d{4}-\d{2}-\d{2}T/.test(clean)) return clean.substring(0, 10);
  if (/^\d{2}-\d{2}-\d{4}$/.test(clean)) {
    const [d, m, y] = clean.split('-');
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const d = new Date(clean);
  if (!isNaN(d.getTime())) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  return null;
}

function isIpoCurrentlyOpen(record: {
  status?: string | null;
  lifecycle_status?: string | null;
  open_date?: string | null;
  close_date?: string | null;
  allotment_date?: string | null;
  listing_date?: string | null;
  openDate?: string | null;
  closeDate?: string | null;
  allotmentDate?: string | null;
  listingDate?: string | null;
}): boolean {
  const openDateRaw = record.open_date || record.openDate || null;
  const closeDateRaw = record.close_date || record.closeDate || null;
  const allotmentDateRaw = record.allotment_date || record.allotmentDate || null;
  const listingDateRaw = record.listing_date || record.listingDate || null;
  const statusRaw = record.status || record.lifecycle_status || null;

  const openDate = parseDateOnly(openDateRaw);
  const closeDate = parseDateOnly(closeDateRaw);
  const allotmentDate = parseDateOnly(allotmentDateRaw);
  const listingDate = parseDateOnly(listingDateRaw);

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  // 1. If close date has passed, it is closed
  if (closeDate && todayStr > closeDate) {
    return false;
  }

  // 2. If open date is in the future, bidding is not open yet
  if (openDate && todayStr < openDate) {
    return false;
  }

  // 3. Evaluate lifecycle status
  const normalizedStatus = calculateNormalizedIPOStatus({
    status: statusRaw,
    open_date: openDate || openDateRaw,
    close_date: closeDate || closeDateRaw,
    allotment_date: allotmentDate || allotmentDateRaw,
    listing_date: listingDate || listingDateRaw,
  }, todayStr);

  const rawUpper = (statusRaw || '').trim().toUpperCase();
  if (
    rawUpper.includes('CLOSED') ||
    rawUpper.includes('ALLOT') ||
    rawUpper.includes('LISTED') ||
    rawUpper.includes('UPCOMING')
  ) {
    if (normalizedStatus !== 'OPEN' && normalizedStatus !== 'CLOSING_TODAY') {
      return false;
    }
  }

  return normalizedStatus === 'OPEN' || normalizedStatus === 'CLOSING_TODAY';
}

import {
  UPI_APPS,
  resolveBankLinkedUpiApp,
} from '@/utils/bulkApplyUtils';
export { UPI_APPS, resolveBankLinkedUpiApp };

export interface BulkIPOOption {
  id: string;
  ipo_name: string;
  company_name: string;
  buy_price: number;
  quantity: number;
  open_date: string;
  close_date: string;
  listing_date?: string;
  allotment_date?: string;
  registrar?: string;
  logo_url?: string;
  issue_type?: string;
  symbol?: string;
  isBackend?: boolean;
}

type Props = {
  visible: boolean;
  onClose: () => void;
};

export function BulkApplySheet({ visible, onClose }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const db = useSQLiteContext();
  const { ipos, users, applications, bankAccounts, addBulkApplications } = useDB();
  const { showError } = useDialog();
  const { isGateVisible, gatedFeature, rewardStatusMessage, closeGate, onRewardedSuccess, requireApplicationCapacity } = useProGate();

  const [bulkIPOId, setBulkIPOId] = useState<string | null>(null);
  const [bulkBankName, setBulkBankName] = useState<string | null>(null);
  const [bulkUPIApp, setBulkUPIApp] = useState<string | null>(null);
  const [bulkCategory, setBulkCategory] = useState<IpoCategory>('RETAIL');
  const [bulkLots, setBulkLots] = useState<number>(1);
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(new Set());
  const [failedAvatarIds, setFailedAvatarIds] = useState<Set<string>>(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);

  const [backendIpos, setBackendIpos] = useState<BackendIpo[]>(() => {
    return backendIpoApiService.getCachedIpos() || [];
  });
  const [loadingBackendIpos, setLoadingBackendIpos] = useState(false);
  const isSubmittingRef = React.useRef(false);

  // Correlation IDs and timers for selector interactions
  const ipoPickerTimerRef = React.useRef<{ opId: string; start: number } | null>(null);
  const bankPickerTimerRef = React.useRef<{ opId: string; start: number } | null>(null);
  const upiPickerTimerRef = React.useRef<{ opId: string; start: number } | null>(null);

  // Reset selections & revalidate live open IPOs from IPO Hub whenever sheet is opened
  useEffect(() => {
    if (visible) {
      setBulkIPOId(null);
      setBulkBankName(null);
      setBulkUPIApp(null);
      setBulkCategory('RETAIL');
      setBulkLots(1);
      setSelectedUserIds(new Set());
      setBulkLoading(false);

      const cached = backendIpoApiService.getCachedIpos();
      if (cached && cached.length > 0) {
        setBackendIpos(cached);
      }

      let isMounted = true;
      const needsFetch = !cached || cached.length === 0;
      if (needsFetch) {
        setLoadingBackendIpos(true);
      }
      backendIpoApiService
        .listBackendIpos()
        .then((data) => {
          if (isMounted) {
            setBackendIpos(data);
            setLoadingBackendIpos(false);
          }
        })
        .catch(() => {
          if (isMounted) setLoadingBackendIpos(false);
        });

      return () => {
        isMounted = false;
      };
    }
  }, [visible]);

  const [showIPOPicker, setShowIPOPicker] = useState(false);
  const [showBankPicker, setShowBankPicker] = useState(false);
  const [showUPIPicker, setShowUPIPicker] = useState(false);

  const handleOpenIPOPicker = () => {
    const opId = `picker_ipo_${Date.now()}`;
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    ipoPickerTimerRef.current = { opId, start: t0 };
    console.log(`[Picker Trace:${opId}] 1. IPO selector tap registered`);
    setShowIPOPicker(true);
    const elapsed = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
    console.log(`[Picker Trace:${opId}] 2. IPO selector state update dispatched in ${elapsed.toFixed(2)}ms`);
  };

  const handleOpenBankPicker = () => {
    const opId = `picker_bank_${Date.now()}`;
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    bankPickerTimerRef.current = { opId, start: t0 };
    console.log(`[Picker Trace:${opId}] 1. Bank selector tap registered`);
    setShowBankPicker(true);
    const elapsed = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
    console.log(`[Picker Trace:${opId}] 2. Bank selector state update dispatched in ${elapsed.toFixed(2)}ms`);
  };

  const handleOpenUPIPicker = () => {
    const opId = `picker_upi_${Date.now()}`;
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    upiPickerTimerRef.current = { opId, start: t0 };
    console.log(`[Picker Trace:${opId}] 1. UPI selector tap registered`);
    setShowUPIPicker(true);
    const elapsed = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
    console.log(`[Picker Trace:${opId}] 2. UPI selector state update dispatched in ${elapsed.toFixed(2)}ms`);
  };

  const openBackendOptions = useMemo(() => {
    return backendIpos
      .filter((b) => {
        const compName = (b.company?.displayName || b.companyName || b.symbol || '').trim();
        if (!compName || compName.toUpperCase() === 'IPO') return false;
        return isIpoAvailableForBulkApply(b);
      })
      .map((b): BulkIPOOption => {
        const price = b.priceBandHigh || b.priceBandLow || 0;
        const lot = resolveIpoLotSize(b);
        const compName = (b.company?.displayName || b.companyName || b.symbol || '').trim();
        return {
          id: b.id,
          ipo_name: compName,
          company_name: compName,
          buy_price: price,
          quantity: lot,
          open_date: b.openDate || '',
          close_date: b.closeDate || '',
          listing_date: b.listingDate || '',
          allotment_date: b.allotmentDate || '',
          registrar: b.registrar || '',
          logo_url: getResolvedLogoUrl(b.logoUrl || b.company?.logoUrl) || (b.logoUrl || b.company?.logoUrl || ''),
          issue_type: b.marketSegment === 'SME' ? 'SME' : 'Mainboard',
          symbol: b.symbol || '',
          isBackend: true,
        };
      });
  }, [backendIpos]);

  const openLocalOptions = useMemo(() => {
    // Build lookup of all non-open backend IPO identifiers to prevent showing closed IPOs stored in local SQLite
    const closedBackendIdentifiers = new Set<string>();
    for (const b of backendIpos) {
      if (!isIpoAvailableForBulkApply(b)) {
        if (b.id) closedBackendIdentifiers.add(b.id.toLowerCase());
        if (b.symbol) closedBackendIdentifiers.add(b.symbol.toLowerCase().trim());
        const compName = (b.company?.displayName || b.companyName || '').toLowerCase().trim();
        if (compName) closedBackendIdentifiers.add(compName);
      }
    }

    return ipos
      .filter((i) => {
        if (i.archived === 1) return false;
        const name = (i.ipo_name || i.company_name || '').trim();
        if (!name || name.toUpperCase() === 'IPO' || name.toLowerCase().includes('test')) return false;

        const cleanName = name.toLowerCase();
        const cleanSymbol = (i.symbol || '').toLowerCase().trim();
        if (
          closedBackendIdentifiers.has(i.id.toLowerCase()) ||
          (i.backend_ipo_id && closedBackendIdentifiers.has(i.backend_ipo_id.toLowerCase())) ||
          (cleanSymbol && closedBackendIdentifiers.has(cleanSymbol)) ||
          closedBackendIdentifiers.has(cleanName)
        ) {
          return false;
        }

        return isIpoAvailableForBulkApply(i);
      })
      .map((i): BulkIPOOption => ({
        id: i.id,
        ipo_name: i.ipo_name || i.company_name || 'IPO',
        company_name: i.company_name || i.ipo_name || 'IPO',
        buy_price: i.buy_price,
        quantity: i.quantity,
        open_date: i.open_date,
        close_date: i.close_date,
        listing_date: i.listing_date,
        allotment_date: i.allotment_date,
        registrar: i.registrar,
        logo_url: getResolvedLogoUrl(i.logo_url) || i.logo_url,
        issue_type: i.issue_type,
        symbol: i.symbol,
        isBackend: false,
      }));
  }, [ipos, backendIpos]);

  const activeIPOs = useMemo(() => {
    if (openBackendOptions.length === 0) return openLocalOptions;
    if (openLocalOptions.length === 0) return openBackendOptions;
    const list: BulkIPOOption[] = [...openBackendOptions];
    const seenNames = new Set(openBackendOptions.map((b) => b.ipo_name.toLowerCase().trim()));
    const seenIds = new Set(openBackendOptions.map((b) => b.id));
    for (const loc of openLocalOptions) {
      const locName = loc.ipo_name.toLowerCase().trim();
      if (!seenIds.has(loc.id) && !seenNames.has(locName)) {
        list.push(loc);
        seenNames.add(locName);
        seenIds.add(loc.id);
      }
    }
    return list;
  }, [openBackendOptions, openLocalOptions]);

  const activeUsers = useMemo(() => users.filter((u) => u.archived === 0), [users]);
  const selectedIPO = useMemo(() => activeIPOs.find((i) => i.id === bulkIPOId), [activeIPOs, bulkIPOId]);

  const availableBankNames = useMemo(() => {
    const list: string[] = [];
    for (const b of bankAccounts) {
      if (b.bank_name && !list.includes(b.bank_name)) {
        list.push(b.bank_name);
      }
    }
    return list;
  }, [bankAccounts]);

  // Trace when picker modal overlay becomes visible
  useEffect(() => {
    if (showIPOPicker && ipoPickerTimerRef.current) {
      const { opId, start } = ipoPickerTimerRef.current;
      const duration = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - start;
      console.log(`[Picker Trace:${opId}] 3. IPO modal visible & ${activeIPOs.length} option(s) available in ${duration.toFixed(2)}ms`);
      ipoPickerTimerRef.current = null;
    }
  }, [showIPOPicker, activeIPOs.length]);

  useEffect(() => {
    if (showBankPicker && bankPickerTimerRef.current) {
      const { opId, start } = bankPickerTimerRef.current;
      const duration = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - start;
      console.log(`[Picker Trace:${opId}] 3. Bank modal visible & ${availableBankNames.length} bank(s) available in ${duration.toFixed(2)}ms`);
      bankPickerTimerRef.current = null;
    }
  }, [showBankPicker, availableBankNames.length]);

  useEffect(() => {
    if (showUPIPicker && upiPickerTimerRef.current) {
      const { opId, start } = upiPickerTimerRef.current;
      const duration = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - start;
      console.log(`[Picker Trace:${opId}] 3. UPI modal visible & ${UPI_APPS.length} option(s) available in ${duration.toFixed(2)}ms`);
      upiPickerTimerRef.current = null;
    }
  }, [showUPIPicker]);

  // Filtered users for selected IPO (excluding users who already have an active application in this category)
  const filteredUsers = useMemo(() => {
    if (!bulkIPOId) return activeUsers;
    const matchingIpoIds = new Set<string>([bulkIPOId]);
    if (selectedIPO) {
      if (selectedIPO.id) matchingIpoIds.add(selectedIPO.id);
      if ((selectedIPO as any).backend_ipo_id) matchingIpoIds.add((selectedIPO as any).backend_ipo_id);
    }
    for (const loc of ipos) {
      if (loc.id === bulkIPOId || (loc.backend_ipo_id && loc.backend_ipo_id === bulkIPOId)) {
        matchingIpoIds.add(loc.id);
        if (loc.backend_ipo_id) matchingIpoIds.add(loc.backend_ipo_id);
      }
    }

    const existingUserIds = new Set(
      applications
        .filter(
          (a) =>
            matchingIpoIds.has(a.ipo_id) &&
            a.status !== 'Cancelled' &&
            (a.category || 'RETAIL') === bulkCategory
        )
        .map((a) => a.user_id)
    );
    return activeUsers.filter((u) => !existingUserIds.has(u.id));
  }, [activeUsers, applications, bulkIPOId, bulkCategory, selectedIPO, ipos]);

  const toggleUser = (userId: string) => {
    setSelectedUserIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  // Offer categories & dynamic lot limits for selected IPO
  const offerCategories = useMemo(() => {
    if (!selectedIPO) return [];
    return getIpoOfferCategories((selectedIPO as any).backendData || selectedIPO);
  }, [selectedIPO]);

  const currentCategoryConfig = useMemo(() => {
    return offerCategories.find(
      (c) => (c.category || '').toUpperCase().trim() === bulkCategory
    );
  }, [offerCategories, bulkCategory]);

  const lotLimits: CategoryLotLimits = useMemo(() => {
    if (!selectedIPO) {
      return getCategoryLotLimits({
        category: bulkCategory,
        unitPrice: 0,
        lotSize: 0,
        isSme: false,
      });
    }
    return getCategoryLotLimits({
      category: bulkCategory,
      unitPrice: selectedIPO.buy_price,
      lotSize: resolveIpoLotSize(selectedIPO, bulkCategory),
      isSme: isSmeIpo(selectedIPO),
      categoryConfig: currentCategoryConfig,
    });
  }, [selectedIPO, bulkCategory, currentCategoryConfig]);

  // Whenever selected IPO or category changes, pre-select default lots
  useEffect(() => {
    if (lotLimits.defaultLots) {
      setBulkLots(lotLimits.defaultLots);
    }
  }, [bulkIPOId, bulkCategory, lotLimits.defaultLots]);

  // Financial calculations
  const singleAppLots = bulkLots;
  const singleAppShares = selectedIPO ? resolveIpoLotSize(selectedIPO, bulkCategory) * singleAppLots : 0;
  const singleAppAmount = selectedIPO ? selectedIPO.buy_price * singleAppShares : 0;
  const totalLots = singleAppLots * selectedUserIds.size;
  const totalShares = singleAppShares * selectedUserIds.size;
  const totalBlockedAmount = singleAppAmount * selectedUserIds.size;

  const toggleSelectAllUsers = () => {
    if (selectedUserIds.size === filteredUsers.length && filteredUsers.length > 0) {
      setSelectedUserIds(new Set());
    } else {
      setSelectedUserIds(new Set(filteredUsers.map((u) => u.id)));
    }
  };

  const handleBulkCreate = async () => {
    if (bulkLoading || isSubmittingRef.current) return;
    if (!bulkIPOId || !selectedIPO) {
      showError('', 'Please select an IPO first.');
      return;
    }
    if (selectedUserIds.size === 0) {
      showError('', 'Please select at least one user.');
      return;
    }

    if (!lotLimits.hasValidLotData) {
      showError('Invalid IPO Data', lotLimits.errorMessage || 'Lot size or price band is missing for this IPO.');
      return;
    }

    // Validate bid parameters for the chosen category
    const unitPrice = selectedIPO.buy_price;
    const lotQty = resolveIpoLotSize(selectedIPO, bulkCategory);
    const isSme = isSmeIpo(selectedIPO);
    const val = validateCategoryBid({
      category: bulkCategory,
      lots: bulkLots,
      unitPrice,
      lotSize: lotQty,
      isSme,
      categoryConfig: currentCategoryConfig,
    });
    if (!val.valid) {
      showError('Invalid Application', val.error || `Invalid bid for ${CATEGORY_OPTIONS[bulkCategory].shortLabel} category.`);
      return;
    }

    const executeBulkCreate = async () => {
      if (isSubmittingRef.current) return;
      const opId = `bulk_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      console.log(`[BulkApply Trace:${opId}] 1. Submit button registered (${selectedUserIds.size} applicant(s), IPO: ${selectedIPO.ipo_name || selectedIPO.id}, Category: ${bulkCategory}, Lots: ${bulkLots})`);

      isSubmittingRef.current = true;
      setBulkLoading(true);
      const totalSubmitTimer = startPerfTimer('BulkApplySheet.handleBulkCreate', {
        applicantCount: selectedUserIds.size,
        ipoId: selectedIPO.id,
        category: bulkCategory,
        lots: bulkLots,
        opId,
      });

      try {
        // 1. Add bulk applications with complete IPO metadata directly in one unified persistence call
        const tAddStart = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
        try {
          await addBulkApplications(
            selectedIPO.id,
            Array.from(selectedUserIds),
            bulkBankName ?? undefined,
            bulkUPIApp ?? undefined,
            bulkLots,
            selectedIPO,
            bulkCategory
          );
        } finally {
          const addDuration = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - tAddStart;
          console.log(`[BulkApply Trace:${opId}] 2. Local SQLite database save completed in ${addDuration.toFixed(1)}ms`);
        }

        // 2. Dispatch event to subscribers
        const tEvtStart = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
        try {
          backendSyncEmitter.notifyChange('applications');
        } finally {
          const evtDuration = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - tEvtStart;
          console.log(`[BulkApply Trace:${opId}] 3. Scoped event dispatch completed in ${evtDuration.toFixed(1)}ms`);
        }

        // 3. Trigger Haptics and close the sheet immediately
        const tCloseStart = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
        try {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          totalSubmitTimer({ status: 'success' });
          onClose();
        } finally {
          const closeDuration = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - tCloseStart;
          const totalDuration = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
          console.log(`[BulkApply Trace:${opId}] 4. Sheet-close triggered in ${closeDuration.toFixed(1)}ms`);
          console.log(`[BulkApply Trace:${opId}] 5. Total submit-to-close elapsed time: ${totalDuration.toFixed(1)}ms`);
        }
      } catch (e: any) {
        const errDuration = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
        totalSubmitTimer({ status: 'error', error: e?.message, durationMs: errDuration });
        console.error(`[BulkApply Trace:${opId}] Submit failed after ${errDuration.toFixed(1)}ms:`, e?.message || e);
        showError('Error', e?.message || 'Failed to create bulk applications.');
      } finally {
        isSubmittingRef.current = false;
        setBulkLoading(false);
      }
    };

    const batchCount = selectedUserIds.size;
    requireApplicationCapacity(() => {
      void executeBulkCreate();
    }, batchCount);
  };

  const renderPickerOverlay = () => {
    if (showIPOPicker) {
      return (
        <Pressable style={styles.centerModalOverlay} onPress={() => setShowIPOPicker(false)}>
          <Pressable style={[styles.pickerModalCard, { backgroundColor: colors.card, borderColor: colors.border }]} onPress={() => {}}>
            <View style={[styles.pickerModalHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Select Active IPO</Text>
              <TouchableOpacity onPress={() => setShowIPOPicker(false)} style={styles.closeBtn} hitSlop={8}>
                <Feather name="x" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled">
              {loadingBackendIpos && activeIPOs.length === 0 ? (
                <View style={{ padding: 24, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={{ marginTop: 8, fontSize: 13, color: colors.mutedForeground }}>
                    Loading Open IPOs from IPO Hub…
                  </Text>
                </View>
              ) : activeIPOs.length === 0 ? (
                <Text style={{ padding: 20, fontStyle: 'italic', color: colors.mutedForeground, textAlign: 'center' }}>
                  No open IPOs available currently.
                </Text>
              ) : (
                activeIPOs.map((ipo) => (
                  <TouchableOpacity
                    key={ipo.id}
                    onPress={() => {
                      setBulkIPOId(ipo.id);
                      setShowIPOPicker(false);
                    }}
                    style={[styles.pickerRow, { borderBottomColor: colors.border, backgroundColor: bulkIPOId === ipo.id ? (isDark ? colors.surfaceElevated : '#F1F5F9') : 'transparent' }]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.pickerRowName, { color: colors.foreground }]}>{ipo.ipo_name}</Text>
                      <Text style={{ fontSize: 12, color: colors.mutedForeground, marginTop: 2 }}>
                        {formatCurrency(ipo.buy_price)} × {ipo.quantity * (ipo.issue_type === 'SME' ? 2 : 1)} {ipo.issue_type === 'SME' ? '(2 Lots)' : '(1 Lot)'} = {formatCurrency(ipo.buy_price * ipo.quantity * (ipo.issue_type === 'SME' ? 2 : 1))}
                      </Text>
                    </View>
                    {bulkIPOId === ipo.id && <Feather name="check" size={16} color={colors.foreground} />}
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      );
    }

    if (showBankPicker) {
      return (
        <Pressable style={styles.centerModalOverlay} onPress={() => setShowBankPicker(false)}>
          <Pressable style={[styles.pickerModalCard, { backgroundColor: colors.card, borderColor: colors.border }]} onPress={() => {}}>
            <View style={[styles.pickerModalHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Select Bank Account</Text>
              <TouchableOpacity onPress={() => setShowBankPicker(false)} style={styles.closeBtn} hitSlop={8}>
                <Feather name="x" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled">
              <TouchableOpacity
                onPress={() => {
                  setBulkBankName(null);
                  setShowBankPicker(false);
                }}
                style={[styles.pickerRow, { borderBottomColor: colors.border, backgroundColor: !bulkBankName ? (isDark ? colors.surfaceElevated : '#F1F5F9') : 'transparent' }]}
              >
                <Text style={[styles.pickerRowName, { color: !bulkBankName ? colors.foreground : colors.mutedForeground }]}>None (Optional)</Text>
                {!bulkBankName && <Feather name="check" size={16} color={colors.foreground} />}
              </TouchableOpacity>
              {availableBankNames.length === 0 ? (
                <Text style={{ padding: 20, fontStyle: 'italic', color: colors.mutedForeground, textAlign: 'center' }}>No bank accounts added yet. Bank selection is optional.</Text>
              ) : (
                availableBankNames.map((bName) => (
                  <TouchableOpacity
                    key={bName}
                    onPress={() => {
                      setBulkBankName(bName);
                      const mappedUpi = resolveBankLinkedUpiApp(bName, bankAccounts, UPI_APPS);
                      if (mappedUpi) {
                        setBulkUPIApp(mappedUpi);
                      }
                      setShowBankPicker(false);
                    }}
                    style={[styles.pickerRow, { borderBottomColor: colors.border, backgroundColor: bulkBankName === bName ? (isDark ? colors.surfaceElevated : '#F1F5F9') : 'transparent' }]}
                  >
                    <Text style={[styles.pickerRowName, { color: colors.foreground }]}>{bName}</Text>
                    {bulkBankName === bName && <Feather name="check" size={16} color={colors.foreground} />}
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      );
    }

    if (showUPIPicker) {
      return (
        <Pressable style={styles.centerModalOverlay} onPress={() => setShowUPIPicker(false)}>
          <Pressable style={[styles.pickerModalCard, { backgroundColor: colors.card, borderColor: colors.border }]} onPress={() => {}}>
            <View style={[styles.pickerModalHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Select UPI App / ASBA</Text>
              <TouchableOpacity onPress={() => setShowUPIPicker(false)} style={styles.closeBtn} hitSlop={8}>
                <Feather name="x" size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled">
              <TouchableOpacity
                onPress={() => {
                  setBulkUPIApp(null);
                  setShowUPIPicker(false);
                }}
                style={[styles.pickerRow, { borderBottomColor: colors.border, backgroundColor: !bulkUPIApp ? (isDark ? colors.surfaceElevated : '#F1F5F9') : 'transparent' }]}
              >
                <Text style={[styles.pickerRowName, { color: !bulkUPIApp ? colors.foreground : colors.mutedForeground }]}>None (Optional)</Text>
                {!bulkUPIApp && <Feather name="check" size={16} color={colors.foreground} />}
              </TouchableOpacity>
              {UPI_APPS.map((app) => (
                <TouchableOpacity
                  key={app}
                  onPress={() => {
                    setBulkUPIApp(app);
                    setShowUPIPicker(false);
                  }}
                  style={[styles.pickerRow, { borderBottomColor: colors.border, backgroundColor: bulkUPIApp === app ? (isDark ? colors.surfaceElevated : '#F1F5F9') : 'transparent' }]}
                >
                  <Text style={[styles.pickerRowName, { color: colors.foreground }]}>{app}</Text>
                  {bulkUPIApp === app && <Feather name="check" size={16} color={colors.foreground} />}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      );
    }

    return null;
  };

  if (!visible) return null;

  return (
    <>
      <ScoopedBottomSheet
      visible={visible}
      onClose={onClose}
      maxHeight="92%"
      overlay={renderPickerOverlay()}
    >
        {/* Sheet Header */}
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Bulk Apply</Text>
        </View>

        <View style={{ flexShrink: 1, flexGrow: 0, minHeight: 0 }}>
          <ScrollView
            style={{ flexShrink: 1, flexGrow: 0 }}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={true}
            keyboardShouldPersistTaps="handled"
          >
            {/* SELECT IPO */}
            <View>
              <TouchableOpacity
                onPress={handleOpenIPOPicker}
                style={[
                  styles.pickerTrigger,
                  {
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                  },
                ]}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.pickerTriggerText,
                    { color: selectedIPO ? colors.foreground : colors.mutedForeground },
                  ]}
                  numberOfLines={1}
                >
                  {selectedIPO
                    ? `${selectedIPO.ipo_name} — ${formatCurrency(singleAppAmount)} (${bulkLots} ${bulkLots === 1 ? 'Lot' : 'Lots'})`
                    : 'Choose Active IPO…'}
                </Text>
                <Feather name="chevron-down" size={16} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>

            {/* CATEGORY & LOT SIZE SELECTION */}
            <View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <Text style={[styles.stepLabel, { color: colors.mutedForeground, marginBottom: 0 }]}>
                  CATEGORY & LOT SIZE
                </Text>
                {selectedIPO && lotLimits.hasValidLotData && (
                  <Text style={{ fontSize: 11, fontFamily: 'GoogleSansFlex_600SemiBold', color: colors.mutedForeground }}>
                    {singleAppShares} sh @ {formatCurrency(selectedIPO.buy_price)}
                  </Text>
                )}
              </View>

              <View style={[styles.lotCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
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
                    const isCatActive = bulkCategory === catKey;
                    const info = CATEGORY_OPTIONS[catKey];
                    return (
                      <TouchableOpacity
                        key={catKey}
                        onPress={() => setBulkCategory(catKey)}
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

                <View style={[styles.combinedSectionDivider, { backgroundColor: colors.border }]} />

                {!selectedIPO ? (
                  <Text style={[styles.lotPlaceholderText, { color: colors.mutedForeground }]}>
                    Choose an open IPO above to configure lot size.
                  </Text>
                ) : !lotLimits.hasValidLotData ? (
                  <View style={[styles.lotErrorBanner, { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.08)' : '#FEF2F2', borderColor: isDark ? 'rgba(239, 68, 68, 0.3)' : '#FCA5A5' }]}>
                    <Text style={[styles.lotErrorTitle, { color: isDark ? '#FCA5A5' : '#B91C1C' }]}>
                      Lot Data Unavailable
                    </Text>
                    <Text style={[styles.lotErrorSub, { color: isDark ? '#FECACA' : '#7F1D1D' }]}>
                      {lotLimits.errorMessage || 'This IPO does not have defined lot size or price band data.'}
                    </Text>
                  </View>
                ) : (
                  <>
                    {/* Stepper */}
                    <View style={styles.stepperContainer}>
                      <TouchableOpacity
                        onPress={() => {
                          if (bulkLots > lotLimits.minLots) {
                            setBulkLots((prev) => Math.max(lotLimits.minLots, prev - 1));
                            try {
                              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            } catch {}
                          }
                        }}
                        disabled={bulkLots <= lotLimits.minLots}
                        activeOpacity={0.7}
                        style={[
                          styles.stepperBtn,
                          {
                            borderColor: colors.border,
                            backgroundColor: colors.card,
                            opacity: bulkLots <= lotLimits.minLots ? 0.35 : 1,
                          },
                        ]}
                        hitSlop={8}
                      >
                        <Feather name="minus" size={16} color={colors.foreground} />
                      </TouchableOpacity>

                      <View style={styles.stepperDisplay}>
                        <Text style={[styles.stepperNumber, { color: colors.foreground }]}>
                          {bulkLots} {bulkLots === 1 ? 'Lot' : 'Lots'}
                        </Text>
                        <Text style={[styles.stepperSubtext, { color: colors.mutedForeground }]}>
                          {singleAppShares} Shares · {formatCurrency(singleAppAmount)} / applicant
                        </Text>
                      </View>

                      <TouchableOpacity
                        onPress={() => {
                          if (bulkLots < lotLimits.maxLots) {
                            setBulkLots((prev) => Math.min(lotLimits.maxLots, prev + 1));
                            try {
                              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            } catch {}
                          }
                        }}
                        disabled={bulkLots >= lotLimits.maxLots}
                        activeOpacity={0.7}
                        style={[
                          styles.stepperBtn,
                          {
                            borderColor: colors.border,
                            backgroundColor: colors.card,
                            opacity: bulkLots >= lotLimits.maxLots ? 0.35 : 1,
                          },
                        ]}
                        hitSlop={8}
                      >
                        <Feather name="plus" size={16} color={colors.foreground} />
                      </TouchableOpacity>
                    </View>

                    {/* Quick Select Chips */}
                    {lotLimits.options.length > 1 && (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.quickChipsRow}
                      >
                        {lotLimits.options.map((optionLots) => {
                          const isActive = bulkLots === optionLots;
                          return (
                            <TouchableOpacity
                              key={optionLots}
                              onPress={() => {
                                setBulkLots(optionLots);
                                try {
                                  Haptics.selectionAsync();
                                } catch {}
                              }}
                              activeOpacity={0.7}
                              style={[
                                styles.quickChip,
                                {
                                  backgroundColor: isActive ? colors.primary : colors.card,
                                  borderColor: isActive ? colors.primary : colors.border,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.quickChipText,
                                  {
                                    color: isActive ? colors.primaryForeground : colors.foreground,
                                    fontWeight: isActive ? '700' : '500',
                                  },
                                ]}
                              >
                                {optionLots} {optionLots === 1 ? 'Lot' : 'Lots'}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                    )}

                    <Text style={[styles.lotGuidanceText, { color: colors.mutedForeground }]}>
                      {bulkCategory === 'HNI'
                        ? `HNI: Min ${lotLimits.minLots} lots (> ₹2,00,000), max ${lotLimits.maxLots} lots`
                        : bulkCategory === 'SHAREHOLDER'
                        ? `Shareholder: Min ${lotLimits.minLots} lot${lotLimits.minLots > 1 ? 's' : ''}, max ${lotLimits.maxLots} lots (up to ${formatCurrency(lotLimits.maxAmount)})`
                        : selectedIPO.issue_type === 'SME'
                        ? `SME: Min 2 lots (${selectedIPO.quantity * 2} shares), max ${lotLimits.maxLots} lots`
                        : `Retail: Min 1 lot, max ${lotLimits.maxLots} lots (₹2,00,000 ceiling)`}
                    </Text>
                  </>
                )}
              </View>
            </View>

            {/* PAYMENT */}
            <View>
              <Text style={[styles.stepLabel, { color: colors.mutedForeground }]}>PAYMENT (OPTIONAL)</Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  onPress={handleOpenBankPicker}
                  style={[
                    styles.pickerTrigger,
                    {
                      flex: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                    },
                  ]}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.pickerTriggerText,
                      { color: bulkBankName ? colors.foreground : colors.mutedForeground },
                    ]}
                    numberOfLines={1}
                  >
                    {bulkBankName || 'Bank (Optional)'}
                  </Text>
                  <Feather name="chevron-down" size={14} color={colors.mutedForeground} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleOpenUPIPicker}
                  style={[
                    styles.pickerTrigger,
                    {
                      flex: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                    },
                  ]}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.pickerTriggerText,
                      { color: bulkUPIApp ? colors.foreground : colors.mutedForeground },
                    ]}
                    numberOfLines={1}
                  >
                    {bulkUPIApp || 'UPI (Optional)'}
                  </Text>
                  <Feather name="chevron-down" size={14} color={colors.mutedForeground} />
                </TouchableOpacity>
              </View>
            </View>

            {/* SELECT APPLICANTS */}
            <View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <Text style={[styles.stepLabel, { color: colors.mutedForeground, marginBottom: 0 }]}>
                  SELECT APPLICANTS ({selectedUserIds.size} Selected)
                </Text>
                <TouchableOpacity onPress={toggleSelectAllUsers} activeOpacity={0.7} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
                  <Text style={{ fontSize: 13, fontFamily: 'GoogleSansFlex_700Bold', color: colors.foreground }}>
                    {selectedUserIds.size === filteredUsers.length && filteredUsers.length > 0 ? 'Deselect All' : 'Select All'}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={{ paddingVertical: 4 }}>
                {filteredUsers.length === 0 ? (
                  <Text style={[styles.chipEmptyText, { color: colors.mutedForeground }]}>
                    No eligible users. Manage profiles in Users.
                  </Text>
                ) : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {filteredUsers.map((u) => {
                      const isChecked = selectedUserIds.has(u.id);
                      const customAvatar = (u.avatar_url || (u as any).avatarUrl || (u as any).avatar || '').trim();
                      const canLoadImage = isCustomAvatarUrl(customAvatar) && !failedAvatarIds.has(u.id);

                      return (
                        <TouchableOpacity
                          key={u.id}
                          onPress={() => toggleUser(u.id)}
                          style={[
                            styles.chipItem,
                            {
                              borderColor: isChecked ? colors.foreground : colors.border,
                              backgroundColor: isChecked ? colors.surface : colors.card,
                            },
                          ]}
                          activeOpacity={0.75}
                        >
                          <View
                            style={[
                              styles.checkbox,
                              {
                                borderColor: isChecked ? colors.foreground : colors.mutedForeground,
                                backgroundColor: isChecked ? colors.foreground : 'transparent',
                              },
                            ]}
                          >
                            {isChecked && <Feather name="check" size={10} color={colors.background} />}
                          </View>
                          {canLoadImage ? (
                            <Image
                              source={{ uri: customAvatar }}
                              style={styles.chipAvatar}
                              contentFit="cover"
                              cachePolicy="memory-disk"
                              priority="high"
                              onError={() => setFailedAvatarIds((prev) => new Set(prev).add(u.id))}
                            />
                          ) : (
                            <View style={[styles.chipAvatarFallback, { backgroundColor: colors.primary + '20' }]}>
                              <Text style={[styles.chipAvatarText, { color: colors.primary }]}>
                                {u.name ? u.name.charAt(0).toUpperCase() : 'U'}
                              </Text>
                            </View>
                          )}
                          <Text style={[styles.chipText, { color: colors.foreground }]}>{u.name}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </View>
            </View>
          </ScrollView>
        </View>

        {/* Sticky Bottom Footer CTA with Summary */}
        <View
          style={[
            styles.footer,
            {
              borderTopColor: colors.border,
              paddingBottom: 12,
            },
          ]}
        >
          <View style={styles.footerSummaryRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.footerSummaryKey, { color: colors.mutedForeground }]}>
                TOTAL INVESTMENT
              </Text>
              <Text style={[styles.footerSummaryVal, { color: colors.foreground }]}>
                {formatCurrency(
                  selectedIPO && lotLimits.hasValidLotData ? totalBlockedAmount : 0
                )}
              </Text>
              <Text
                style={[styles.footerSummarySub, { color: colors.mutedForeground }]}
                numberOfLines={1}
              >
                {selectedUserIds.size} Applicant{selectedUserIds.size !== 1 ? 's' : ''} ·{' '}
                {selectedIPO && lotLimits.hasValidLotData ? totalLots : 0} Lot
                {(selectedIPO && lotLimits.hasValidLotData ? totalLots : 0) !== 1 ? 's' : ''} (
                {selectedIPO && lotLimits.hasValidLotData ? totalShares : 0} Shares)
              </Text>
            </View>

            <Button
              variant="primary"
              size="md"
              title={
                !bulkIPOId
                  ? 'Select IPO'
                  : selectedUserIds.size === 0
                  ? 'Select Users'
                  : 'Submit Bids'
              }
              loading={bulkLoading}
              disabled={bulkLoading || !bulkIPOId || selectedUserIds.size === 0 || !lotLimits.hasValidLotData}
              onPress={handleBulkCreate}
            />
          </View>
        </View>
      </ScoopedBottomSheet>

      <ProGateSheet
        visible={isGateVisible}
        feature={gatedFeature}
        statusMessage={rewardStatusMessage}
        onClose={closeGate}
        onRewardedSuccess={onRewardedSuccess}
      />
    </>
  );
}

const styles = StyleSheet.create({
  centerModalOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    zIndex: 999,
    elevation: 20,
  },
  pickerModalCard: { width: '92%', maxWidth: 400, borderRadius: 22, borderWidth: 1, maxHeight: '85%', overflow: 'hidden', elevation: 6 },
  pickerModalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  headerIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetTitle: { fontSize: 17, fontFamily: 'GoogleSansFlex_700Bold', letterSpacing: -0.3, textAlign: 'left' },
  sheetSubtitle: { fontSize: 12, fontFamily: 'GoogleSansFlex_400Regular', marginTop: 2, lineHeight: 16 },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 20,
    gap: 16,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    backgroundColor: 'transparent',
  },
  footerSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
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
  closeBtn: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  stepLabel: { fontSize: 10, fontFamily: 'GoogleSansFlex_700Bold', letterSpacing: 1.1, textTransform: 'uppercase', marginBottom: 6 },
  pickerTrigger: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 },
  pickerTriggerText: { fontSize: 13, fontFamily: 'GoogleSansFlex_400Regular', flex: 1, marginRight: 8 },
  chipItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
  },
  chipAvatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    overflow: 'hidden',
  },
  chipAvatarFallback: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipAvatarText: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  chipText: { fontSize: 13, fontFamily: 'GoogleSansFlex_500Medium' },
  chipEmptyText: { fontSize: 12, fontFamily: 'GoogleSansFlex_400Regular', fontStyle: 'italic', paddingVertical: 8 },
  checkbox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  goldBtn: { backgroundColor: '#0F172A', borderRadius: 9999, minHeight: 52, alignItems: 'center', justifyContent: 'center' },
  goldBtnDisabled: { backgroundColor: '#E2E8F0', borderRadius: 9999, minHeight: 52, alignItems: 'center', justifyContent: 'center' },
  goldBtnText: { color: '#FFFFFF', fontSize: 16, fontFamily: 'GoogleSansFlex_700Bold', letterSpacing: 0.1 },
  goldBtnTextDisabled: { color: '#A0AEC0', fontSize: 16, fontFamily: 'GoogleSansFlex_700Bold', letterSpacing: 0.1 },
  pickerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14, paddingHorizontal: 18, borderBottomWidth: 1 },
  pickerRowName: { fontSize: 14, fontFamily: 'GoogleSansFlex_600SemiBold' },
  categoryTrack: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  categoryPill: {
    flex: 1,
    minHeight: 34,
    borderRadius: 9,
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
    marginTop: 6,
  },
  categoryNoticeText: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_400Regular',
    flex: 1,
  },
  lotCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  combinedSectionDivider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  lotErrorBanner: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 4,
  },
  lotPlaceholderText: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    fontStyle: 'italic',
    textAlign: 'center',
    paddingVertical: 6,
  },
  lotErrorTitle: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  lotErrorSub: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 15,
  },
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  stepperBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperDisplay: {
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
  },
  stepperNumber: {
    fontSize: 20,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.3,
  },
  stepperSubtext: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_500Medium',
    marginTop: 2,
  },
  quickChipsRow: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 2,
  },
  quickChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickChipText: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  lotGuidanceText: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_400Regular',
    paddingTop: 2,
  },
});
