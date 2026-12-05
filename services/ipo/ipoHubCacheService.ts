import { SQLiteDatabase } from 'expo-sqlite';
import { BackendIpo } from '../../types/backend-ipo';
import {
  safeGetAllAsync,
  safeGetFirstAsync,
  safeRunAsync,
  safeExecAsync,
  runWithTransaction,
  isDatabaseOpen,
  isClosedResourceError,
} from '../../utils/sqliteDebug';
import { IPORepository } from './ipoRepository';
import { IPOMasterRecord } from './types';
import { ENDPOINTS } from '../api/Endpoints';
import {
  backendIpoApiService,
  BackendIpoApiService,
  BackendIpoListFilter,
} from './BackendIpoApiService';
import { safeAsyncStorage } from '../../utils/safeAsyncStorage';
import { backendSyncEmitter } from './BackendSyncEmitter';

export const MARKET_HOURS_REFRESH_TTL_MS = 3 * 60 * 1000;
export const OFF_HOURS_REFRESH_TTL_MS = 15 * 60 * 1000;

export interface HttpCacheMetadata {
  cacheKey: string;
  endpoint: string;
  etag: string | null;
  lastCheckedAt: number;
  updatedAt: string;
}

/**
 * Maps a local SQLite `ipo_master` database row to a `BackendIpo` object.
 * Preserves high-fidelity field mappings needed by IPO Hub and child screens.
 */
export function mapSqliteRowToBackendIpo(row: any): BackendIpo {
  if (!row) return row;

  const isSme =
    (row.issue_type || '').toUpperCase().includes('SME') ||
    (row.market_segment || '').toUpperCase().includes('SME');
  const marketSegment: 'MAINBOARD' | 'SME' = isSme ? 'SME' : 'MAINBOARD';
  const companyName = row.company_name || row.ipo_name || row.symbol || 'IPO';

  // Fallback: treat empty, null, and case-insensitive 'Unknown'/'null' lifecycle status as unavailable.
  // Fall back to normalized status, then to established default 'UPCOMING'.
  const rawLifecycle = (row.lifecycle_status || '').trim().toUpperCase();
  const rawStatus = (row.status || '').trim().toUpperCase();
  const isLifecycleValid = rawLifecycle && rawLifecycle !== 'UNKNOWN' && rawLifecycle !== 'NULL';
  const isStatusValid = rawStatus && rawStatus !== 'UNKNOWN' && rawStatus !== 'NULL';
  const status = isLifecycleValid ? rawLifecycle : (isStatusValid ? rawStatus : 'UPCOMING');

  let participants: any[] = [];
  if (row.participants_json) {
    try {
      participants = JSON.parse(row.participants_json);
    } catch {}
  }

  let financials: any[] = [];
  if (row.financials_json) {
    try {
      financials = JSON.parse(row.financials_json);
    } catch {}
  }

  let documents: any[] = [];
  if (row.documents_json) {
    try {
      documents = JSON.parse(row.documents_json);
    } catch {}
  }

  let anchorDetails: any = null;
  if (row.anchor_details_json) {
    try {
      anchorDetails = JSON.parse(row.anchor_details_json);
    } catch {}
  }

  const gmpAmount = row.gmp_amount != null ? Number(row.gmp_amount) : null;
  const gmpPercent = row.gmp_percent != null ? Number(row.gmp_percent) : null;
  const hasGmp = gmpAmount !== null || gmpPercent !== null;

  const currentGmp = hasGmp
    ? {
        gmpAmount: gmpAmount ?? 0,
        gmpPercentage: gmpPercent,
        estProfitPerLot: row.profit_per_lot != null ? Number(row.profit_per_lot) : null,
        observedAt: row.gmp_updated_at || null,
      }
    : null;

  const currentSubscription =
    row.total_sub != null || row.retail_sub != null || row.qib_sub != null || row.nii_sub != null
      ? {
          totalSubscriptionMultiple: row.total_sub != null ? row.total_sub : null,
          categories: [
            ...(row.retail_sub != null ? [{ category: 'Retail', subscriptionMultiple: row.retail_sub }] : []),
            ...(row.qib_sub != null ? [{ category: 'QIB', subscriptionMultiple: row.qib_sub }] : []),
            ...(row.nii_sub != null ? [{ category: 'NII', subscriptionMultiple: row.nii_sub }] : []),
          ],
          observedAt: row.subscription_timestamp || null,
        }
      : null;

  const priceLow = row.price_band_min != null ? Number(row.price_band_min) : null;
  const priceHigh = row.price_band_max != null ? Number(row.price_band_max) : null;
  const issuePrice = priceHigh || priceLow || null;

  return {
    id: String(row.id),
    symbol: row.symbol || '',
    status,
    marketSegment,
    exchange: row.exchange || undefined,
    issuePriceInr: issuePrice,
    priceBandLow: priceLow,
    priceBandHigh: priceHigh,
    lotSize: row.lot_size != null ? Number(row.lot_size) : null,
    issueSize: row.issue_size != null ? Number(row.issue_size) : null,
    freshIssueSize: row.fresh_issue_size != null ? Number(row.fresh_issue_size) : null,
    ofsSize: row.ofs_size != null ? Number(row.ofs_size) : null,
    listingPrice: row.listing_price != null ? Number(row.listing_price) : null,
    listingGainPct: row.listing_gain_percent != null ? Number(row.listing_gain_percent) : null,
    profitAmount: row.profit_per_lot != null ? Number(row.profit_per_lot) : null,
    openDate: row.open_date || null,
    closeDate: row.close_date || null,
    allotmentDate: row.allotment_date || null,
    refundDate: row.refund_date || null,
    listingDate: row.listing_date || null,
    registrar: row.registrar || null,
    logoUrl: row.logo_url || null,
    companyName,
    company: {
      displayName: companyName,
      legalName: row.company_name || companyName,
      logoUrl: row.logo_url || undefined,
      website: row.website || null,
      sector: row.sector || null,
      aboutDescription: row.description || null,
      financials,
    },
    lifecycle: {
      openDate: row.open_date || null,
      closeDate: row.close_date || null,
      listingDate: row.listing_date || null,
      basisOfAllotmentDate: row.allotment_date || null,
      refundInitiationDate: row.refund_date || null,
      dematCreditDate: row.demat_credit_date || null,
    },
    allotment: {
      registrar: row.registrar || null,
      expectedDate: row.allotment_date || null,
      allotmentSourceUrl: row.allotment_link || null,
    },
    currentGmp,
    currentSubscription,
    total_sub: row.total_sub != null ? Number(row.total_sub) : undefined,
    qib_sub: row.qib_sub != null ? Number(row.qib_sub) : undefined,
    issue_type: row.issue_type || undefined,
    participants,
    documents,
    anchorDetails,
    lead_manager: row.lead_manager || undefined,
    sector: row.sector || undefined,
    createdAt: row.created_at || undefined,
    updatedAt: row.updated_at || undefined,
  } as BackendIpo;
}

/**
 * Loads cached IPO records from local SQLite `ipo_master` table.
 * Returns fast, offline-first records mapped to `BackendIpo[]`.
 * Ensures deterministic ordering with stable tie-breakers.
 */
export async function getCachedBackendIpos(
  db: SQLiteDatabase,
  searchQuery?: string
): Promise<BackendIpo[]> {
  try {
    let sql = `
      SELECT * FROM ipo_master
      WHERE deleted_at IS NULL
    `;
    const params: string[] = [];

    if (searchQuery && searchQuery.trim()) {
      const q = `%${searchQuery.trim().toLowerCase()}%`;
      sql += ` AND (LOWER(company_name) LIKE ? OR LOWER(ipo_name) LIKE ? OR LOWER(symbol) LIKE ?)`;
      params.push(q, q, q);
    }

    sql += ` ORDER BY
      CASE
        WHEN UPPER(COALESCE(NULLIF(lifecycle_status, 'Unknown'), status, '')) IN ('OPEN', 'ACTIVE', 'LIVE', 'CLOSING_TODAY') THEN 1
        WHEN UPPER(COALESCE(NULLIF(lifecycle_status, 'Unknown'), status, '')) = 'UPCOMING' THEN 2
        WHEN UPPER(COALESCE(NULLIF(lifecycle_status, 'Unknown'), status, '')) IN ('ALLOTMENT_COMPLETED', 'ALLOTMENT_OUT', 'ALLOTTED', 'ALLOTTED_AVAILABLE') THEN 3
        WHEN UPPER(COALESCE(NULLIF(lifecycle_status, 'Unknown'), status, '')) IN ('CLOSED', 'ALLOTMENT_PENDING', 'ALLOTTED_PENDING', 'ALLOTMENT_AWAITED', 'ALLOTMENT_AWAITING') THEN 4
        ELSE 5
      END,
      CASE
        WHEN open_date IS NULL OR open_date = '' OR UPPER(open_date) IN ('TBA', 'N/A') THEN 1
        ELSE 0
      END ASC,
      open_date DESC,
      company_name ASC,
      id ASC
    `;

    const rows = await safeGetAllAsync<any>(db, sql, params, 'ipoHubCacheService.getCachedBackendIpos');
    if (!rows || rows.length === 0) {
      return [];
    }

    return rows.map(mapSqliteRowToBackendIpo);
  } catch (err) {
    if (__DEV__) {
      console.warn('[ipoHubCacheService] Failed to read cached IPOs from SQLite:', err);
    }
    return [];
  }
}

/**
 * Maps a `BackendIpo` payload to `Partial<IPOMasterRecord>` for SQLite persistence.
 */
export function mapBackendIpoToRecord(item: BackendIpo): Partial<IPOMasterRecord> {
  const gmpAmt = item.currentGmp?.gmpAmount != null ? Number(item.currentGmp.gmpAmount) : null;
  const gmpPct = item.currentGmp?.gmpPercentage != null ? Number(item.currentGmp.gmpPercentage) : null;
  const profitLot = item.currentGmp?.estProfitPerLot != null
    ? Number(item.currentGmp.estProfitPerLot)
    : (item.profitAmount != null ? Number(item.profitAmount) : null);

  const financialsJson = (item as any).financials_json || (item.company?.financials ? JSON.stringify(item.company.financials) : null);
  const participantsJson = (item as any).participants_json || (item.participants ? JSON.stringify(item.participants) : null);
  const documentsJson = (item as any).documents_json || (item.documents ? JSON.stringify(item.documents) : null);
  const anchorDetailsJson = (item as any).anchor_details_json || (item.anchorDetails ? JSON.stringify(item.anchorDetails) : null);

  return {
    id: item.id,
    company_name: item.company?.displayName || item.companyName || item.symbol || '',
    ipo_name: item.company?.displayName || item.companyName || item.symbol || '',
    symbol: item.symbol || '',
    exchange: item.exchange || 'BSE / NSE',
    issue_type: item.marketSegment === 'SME' ? 'SME' : ((item as any).issue_type || 'Mainboard'),
    price_band_min: item.priceBandLow ?? null,
    price_band_max: item.priceBandHigh ?? item.issuePriceInr ?? null,
    lot_size: item.lotSize ?? null,
    issue_size: item.issueSize != null ? Number(item.issueSize) : null,
    listing_date: item.listingDate || item.lifecycle?.listingDate || null,
    open_date: item.openDate || item.lifecycle?.openDate || null,
    close_date: item.closeDate || item.lifecycle?.closeDate || null,
    allotment_date: item.allotmentDate || item.lifecycle?.basisOfAllotmentDate || null,
    refund_date: item.refundDate || item.lifecycle?.refundInitiationDate || null,
    demat_credit_date: item.lifecycle?.dematCreditDate || null,
    registrar: item.registrar || item.allotment?.registrar || '',
    lead_manager: (item as any).lead_manager || (item as any).leadManager || '',
    status: item.status || 'UPCOMING',
    lifecycle_status: item.status || 'UPCOMING',
    logo_url: item.company?.logoUrl || item.logoUrl || (item as any).logo_url || '',
    sector: item.company?.sector || '',
    description: item.company?.aboutDescription || '',
    website: item.company?.website || '',
    gmp_amount: gmpAmt,
    gmp_percent: gmpPct,
    profit_per_lot: profitLot,
    gmp_updated_at: item.currentGmp?.observedAt || null,
    total_sub: (item as any).total_sub ?? (item.currentSubscription?.totalSubscriptionMultiple != null ? Number(item.currentSubscription.totalSubscriptionMultiple) : null),
    listing_price: item.listingPrice ?? null,
    listing_gain_percent: item.listingGainPct ?? null,
    financials_json: financialsJson,
    participants_json: participantsJson,
    documents_json: documentsJson,
    anchor_details_json: anchorDetailsJson,
    source_type: 'SERVER',
    created_at: (item as any).createdAt || (item as any).created_at || undefined,
    updated_at: item.updatedAt || undefined,
  };
}

/**
 * Checks whether an incoming record differs meaningfully from an existing SQLite record.
 * Avoids rewriting unchanged rows or altering timestamps unnecessarily.
 */
export function isRecordDifferent(existing: any, incoming: Partial<IPOMasterRecord>): boolean {
  if (!existing) return true;

  const numDiff = (a: any, b: any) => {
    const na = a != null && a !== '' ? Number(a) : null;
    const nb = b != null && b !== '' ? Number(b) : null;
    if (na === null && nb === null) return false;
    if (na === null || nb === null) return true;
    return Math.abs(na - nb) > 0.0001;
  };

  const strDiff = (a: any, b: any) => {
    const sa = (a != null ? String(a) : '').trim();
    const sb = (b != null ? String(b) : '').trim();
    return sa !== sb;
  };

  const dateDiff = (a: any, b: any) => {
    const sa = (a != null ? String(a) : '').trim();
    const sb = (b != null ? String(b) : '').trim();
    if (sa === sb) return false;
    if (!sa && !sb) return false;
    if (!sa || !sb) return true;
    const tA = new Date(sa).getTime();
    const tB = new Date(sb).getTime();
    if (!isNaN(tA) && !isNaN(tB)) {
      return Math.abs(tA - tB) > 1000;
    }
    return sa !== sb;
  };

  const jsonDiff = (a: any, b: any) => {
    const sa = (a != null ? String(a) : '').trim();
    const sb = (b != null ? String(b) : '').trim();
    if (sa === sb) return false;
    const isEmptyA = !sa || sa === '[]' || sa === '{}' || sa === 'null';
    const isEmptyB = !sb || sb === '[]' || sb === '{}' || sb === 'null';
    if (isEmptyA && isEmptyB) return false;
    if (isEmptyA !== isEmptyB) return true;
    try {
      const objA = JSON.parse(sa);
      const objB = JSON.parse(sb);
      return JSON.stringify(objA) !== JSON.stringify(objB);
    } catch {
      return sa !== sb;
    }
  };

  const statusDiff = (a: any, b: any) => {
    const sa = (a != null ? String(a) : '').trim().toUpperCase();
    const sb = (b != null ? String(b) : '').trim().toUpperCase();
    return sa !== sb;
  };

  // Status & Lifecycle Status (compare against existing effective status matching mapSqliteRowToBackendIpo)
  const existingEffectiveStatus = (existing.lifecycle_status && existing.lifecycle_status !== 'Unknown' && existing.lifecycle_status !== 'NULL')
    ? existing.lifecycle_status
    : existing.status;
  if (incoming.status && statusDiff(existingEffectiveStatus, incoming.status)) return true;

  // Dates (only if incoming has non-empty date)
  if (incoming.open_date && dateDiff(existing.open_date, incoming.open_date)) return true;
  if (incoming.close_date && dateDiff(existing.close_date, incoming.close_date)) return true;
  if (incoming.allotment_date && dateDiff(existing.allotment_date, incoming.allotment_date)) return true;
  if (incoming.listing_date && dateDiff(existing.listing_date, incoming.listing_date)) return true;
  if (incoming.refund_date && dateDiff(existing.refund_date, incoming.refund_date)) return true;
  if (incoming.demat_credit_date && dateDiff(existing.demat_credit_date, incoming.demat_credit_date)) return true;

  // Price & Lots
  if (incoming.price_band_min != null && numDiff(existing.price_band_min, incoming.price_band_min)) return true;
  if (incoming.price_band_max != null && numDiff(existing.price_band_max, incoming.price_band_max)) return true;
  if (incoming.lot_size != null && numDiff(existing.lot_size, incoming.lot_size)) return true;
  if (incoming.issue_size != null && numDiff(existing.issue_size, incoming.issue_size)) return true;

  // GMP
  if (incoming.gmp_amount != null && numDiff(existing.gmp_amount, incoming.gmp_amount)) return true;
  if (incoming.gmp_percent != null && numDiff(existing.gmp_percent, incoming.gmp_percent)) return true;
  if (incoming.profit_per_lot != null && numDiff(existing.profit_per_lot, incoming.profit_per_lot)) return true;
  if (incoming.gmp_updated_at && dateDiff(existing.gmp_updated_at, incoming.gmp_updated_at)) return true;

  // Subscription
  if (incoming.total_sub != null && numDiff(existing.total_sub, incoming.total_sub)) return true;

  // Listing performance
  if (incoming.listing_price != null && numDiff(existing.listing_price, incoming.listing_price)) return true;
  if (incoming.listing_gain_percent != null && numDiff(existing.listing_gain_percent, incoming.listing_gain_percent)) return true;

  // Identity / Text fields (only if incoming provides a non-empty string)
  if (incoming.company_name && strDiff(existing.company_name, incoming.company_name)) return true;
  if (incoming.symbol && strDiff(existing.symbol, incoming.symbol)) return true;
  if (incoming.registrar && strDiff(existing.registrar, incoming.registrar)) return true;
  if (incoming.lead_manager && strDiff(existing.lead_manager, incoming.lead_manager)) return true;
  if (incoming.logo_url) {
    const normA = (existing.logo_url || '').replace(/\/image\/upload\/(e_trim\/)?/, '/image/upload/');
    const normB = (incoming.logo_url || '').replace(/\/image\/upload\/(e_trim\/)?/, '/image/upload/');
    if (strDiff(normA, normB)) return true;
  }

  // Structured JSON fields (only if incoming provides non-empty JSON that differs)
  if (incoming.financials_json && jsonDiff(existing.financials_json, incoming.financials_json)) return true;
  if (incoming.documents_json && jsonDiff(existing.documents_json, incoming.documents_json)) return true;
  if (incoming.participants_json && jsonDiff(existing.participants_json, incoming.participants_json)) return true;
  if (incoming.anchor_details_json && jsonDiff(existing.anchor_details_json, incoming.anchor_details_json)) return true;

  return false;
}

export interface CacheReconciliationResult {
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  prunedCount?: number;
  hasChanges: boolean;
}

export interface ReconcileOptions {
  pruneStaleServerRows?: boolean;
}

/**
 * Reconciles incoming BackendIpo items against local SQLite data.
 * Persists ONLY genuine new inserts and changed rows (and optional safe pruning of stale SERVER rows).
 * Preserves user-owned local fields (`is_favorite`, custom notes/descriptions, linked listings/applications).
 */
export async function reconcileBackendIposWithCache(
  db: SQLiteDatabase,
  ipos: BackendIpo[],
  options?: ReconcileOptions,
): Promise<CacheReconciliationResult> {
  if (!db || !isDatabaseOpen(db) || !ipos || ipos.length === 0) {
    return { insertedCount: 0, updatedCount: 0, unchangedCount: 0, prunedCount: 0, hasChanges: false };
  }

  try {
    const existingRows = await safeGetAllAsync<any>(
      db,
      'SELECT * FROM ipo_master WHERE deleted_at IS NULL',
      [],
      'ipoHubCacheService.reconcileBackendIposWithCache.getExisting'
    );
    const existingMap = new Map<string, any>();
    for (const row of existingRows || []) {
      if (row.id) existingMap.set(row.id, row);
    }

    const recordsToInsert: Partial<IPOMasterRecord>[] = [];
    const recordsToUpdate: Partial<IPOMasterRecord>[] = [];
    const activeIds: string[] = [];
    let unchangedCount = 0;

    for (const item of ipos) {
      if (!item || !item.id) continue;
      activeIds.push(item.id);
      const existing = existingMap.get(item.id);
      const mapped = mapBackendIpoToRecord(item);

      if (!existing) {
        // Genuine new record
        mapped.updated_at = mapped.updated_at || new Date().toISOString();
        recordsToInsert.push(mapped);
      } else {
        if (isRecordDifferent(existing, mapped)) {
          // Genuinely changed record
          mapped.updated_at = mapped.updated_at || new Date().toISOString();
          recordsToUpdate.push(mapped);
        } else {
          unchangedCount++;
        }
      }
    }

    let staleIdsToPrune: string[] = [];
    if (options?.pruneStaleServerRows && activeIds.length > 0) {
      const activeIdSet = new Set(activeIds);
      const candidateIds = (existingRows || [])
        .filter((row: any) => {
          const isServer = !row.source_type || row.source_type === 'SERVER';
          const isFav = Number(row.is_favorite || 0) === 1;
          return row.id && isServer && !isFav && !activeIdSet.has(row.id);
        })
        .map((row: any) => String(row.id));

      if (candidateIds.length > 0) {
        let protectedIds = new Set<string>();
        try {
          const linkedListings = await safeGetAllAsync<{ backend_ipo_id: string }>(
            db,
            'SELECT backend_ipo_id FROM ipo_listings WHERE backend_ipo_id IS NOT NULL AND deleted_at IS NULL',
            [],
            'ipoHubCacheService.reconcile.linkedListings',
          );
          for (const row of linkedListings || []) {
            if (row.backend_ipo_id) protectedIds.add(String(row.backend_ipo_id));
          }
        } catch {
          // Table may not exist in lightweight unit tests
        }
        try {
          const linkedApps = await safeGetAllAsync<{ ipo_id: string }>(
            db,
            'SELECT ipo_id FROM ipo_applications WHERE deleted_at IS NULL',
            [],
            'ipoHubCacheService.reconcile.linkedApps',
          );
          for (const row of linkedApps || []) {
            if (row.ipo_id) protectedIds.add(String(row.ipo_id));
          }
        } catch {
          // Table may not exist in lightweight unit tests
        }

        staleIdsToPrune = candidateIds.filter((id) => !protectedIds.has(id));
      }
    }

    const hasChanges =
      recordsToInsert.length > 0 ||
      recordsToUpdate.length > 0 ||
      staleIdsToPrune.length > 0;
    if (!hasChanges) {
      return {
        insertedCount: 0,
        updatedCount: 0,
        unchangedCount,
        prunedCount: 0,
        hasChanges: false,
      };
    }

    const recordsToPersist = [...recordsToInsert, ...recordsToUpdate];
    await runWithTransaction(
      db,
      async () => {
        if (recordsToPersist.length > 0) {
          const repo = new IPORepository(db);
          await repo.upsertBatch(recordsToPersist, false);
        }
        if (staleIdsToPrune.length > 0) {
          const placeholders = staleIdsToPrune.map(() => '?').join(',');
          await safeRunAsync(
            db,
            `DELETE FROM ipo_master WHERE id IN (${placeholders}) AND COALESCE(is_favorite, 0) = 0 AND (source_type = 'SERVER' OR source_type IS NULL OR source_type = '')`,
            staleIdsToPrune,
            'ipoHubCacheService.reconcile.pruneStale',
          );
        }
      },
      'ipoHubCacheService.reconcileBackendIposWithCache',
    );

    return {
      insertedCount: recordsToInsert.length,
      updatedCount: recordsToUpdate.length,
      unchangedCount,
      prunedCount: staleIdsToPrune.length,
      hasChanges: true,
    };
  } catch (err: any) {
    if (isClosedResourceError(err)) {
      return { insertedCount: 0, updatedCount: 0, unchangedCount: 0, prunedCount: 0, hasChanges: false };
    }
    if (__DEV__) {
      console.warn('[ipoHubCacheService] Failed to reconcile BackendIpos to SQLite:', err);
    }
    return { insertedCount: 0, updatedCount: 0, unchangedCount: 0, prunedCount: 0, hasChanges: false };
  }
}

/**
 * Persists freshly fetched BackendIpo records into local SQLite `ipo_master`.
 * Enables subsequent launches to render without waiting on network.
 * Note: uses isAuthoritative: false to ensure rich existing records (financials,
 * documents, intelligence, lead managers, etc.) are NOT wiped out by shallow responses.
 * Reconciles before writing to skip unchanged records and prevent needless timestamp updates.
 */
export async function saveBackendIposToCache(
  db: SQLiteDatabase,
  ipos: BackendIpo[]
): Promise<number> {
  const result = await reconcileBackendIposWithCache(db, ipos);
  return result.insertedCount + result.updatedCount;
}

/**
 * Returns true during Indian equity market hours (Mon-Fri, 09:15-15:30 IST), timezone-independent.
 */
export function isIndianMarketHours(now: Date | number = Date.now()): boolean {
  const utcMs = typeof now === 'number' ? now : now.getTime();
  // IST is fixed at UTC+05:30 (+330 minutes)
  const istDate = new Date(utcMs + 330 * 60 * 1000);
  const day = istDate.getUTCDay();
  if (day === 0 || day === 6) return false;
  const minutesSinceMidnight = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
  return minutesSinceMidnight >= 9 * 60 + 15 && minutesSinceMidnight <= 15 * 60 + 30;
}

export function getIpoHubRefreshTtlMs(now: Date | number = Date.now()): number {
  return isIndianMarketHours(now) ? MARKET_HOURS_REFRESH_TTL_MS : OFF_HOURS_REFRESH_TTL_MS;
}

export function shouldThrottleIpoHubRefresh(
  lastCheckedAt: number,
  options?: { force?: boolean; nowMs?: number },
): boolean {
  if (options?.force) return false;
  if (!lastCheckedAt || lastCheckedAt <= 0) return false;
  const nowMs = options?.nowMs ?? Date.now();
  const elapsed = nowMs - lastCheckedAt;
  if (elapsed < 0) return false;
  return elapsed < getIpoHubRefreshTtlMs(nowMs);
}

export function buildIpoHubCacheKey(
  endpoint: string = ENDPOINTS.IPOS,
  filter?: BackendIpoListFilter,
): string {
  const normalizedFilter: Record<string, string | number | string[] | undefined> = {
    limit: 100,
    ...(filter as Record<string, string | number | string[] | undefined>),
  };
  const keys = Object.keys(normalizedFilter)
    .filter((k) => {
      const val = normalizedFilter[k];
      if (val === undefined || val === null) return false;
      if (typeof val === 'string') return val.trim().length > 0;
      if (Array.isArray(val)) return val.length > 0;
      return true;
    })
    .sort();
  const query = keys
    .map((k) => {
      const val = normalizedFilter[k];
      const serialized = Array.isArray(val)
        ? [...val].map((v) => String(v).trim()).filter(Boolean).sort().join(',')
        : typeof val === 'string'
        ? val.trim()
        : String(val);
      return `${encodeURIComponent(k)}=${encodeURIComponent(serialized)}`;
    })
    .join('&');
  return query ? `GET:${endpoint}?${query}` : `GET:${endpoint}`;
}

async function ensureHttpCacheMetadataTable(db: SQLiteDatabase): Promise<void> {
  await safeExecAsync(
    db,
    `CREATE TABLE IF NOT EXISTS http_cache_metadata (
      cache_key TEXT PRIMARY KEY,
      endpoint TEXT NOT NULL,
      etag TEXT DEFAULT NULL,
      last_checked_at INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );`,
    'ipoHubCacheService.ensureHttpCacheMetadataTable',
  );
}

export async function getHttpCacheMetadata(
  db: SQLiteDatabase,
  cacheKey: string,
): Promise<HttpCacheMetadata | null> {
  if (!db || !isDatabaseOpen(db) || !cacheKey) return null;
  try {
    await ensureHttpCacheMetadataTable(db);
    const row = await safeGetFirstAsync<any>(
      db,
      'SELECT cache_key, endpoint, etag, last_checked_at, updated_at FROM http_cache_metadata WHERE cache_key = ?',
      [cacheKey],
      'ipoHubCacheService.getHttpCacheMetadata',
    );
    if (!row) return null;
    return {
      cacheKey: String(row.cache_key),
      endpoint: String(row.endpoint),
      etag: row.etag ? String(row.etag) : null,
      lastCheckedAt: Number(row.last_checked_at || 0),
      updatedAt: String(row.updated_at || ''),
    };
  } catch (err) {
    if (__DEV__) console.warn('[ipoHubCacheService] getHttpCacheMetadata error:', err);
    return null;
  }
}

export async function saveHttpCacheMetadata(
  db: SQLiteDatabase,
  params: {
    cacheKey: string;
    endpoint: string;
    etag: string | null;
    lastCheckedAt: number;
  },
): Promise<void> {
  if (!db || !isDatabaseOpen(db) || !params.cacheKey) return;
  await ensureHttpCacheMetadataTable(db);
  const updatedAt = new Date(params.lastCheckedAt).toISOString();
  await safeRunAsync(
    db,
    `INSERT INTO http_cache_metadata (cache_key, endpoint, etag, last_checked_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       endpoint = excluded.endpoint,
       etag = excluded.etag,
       last_checked_at = excluded.last_checked_at,
       updated_at = excluded.updated_at`,
    [params.cacheKey, params.endpoint, params.etag, params.lastCheckedAt, updatedAt],
    'ipoHubCacheService.saveHttpCacheMetadata',
  );
}

export async function touchHttpCacheLastChecked(
  db: SQLiteDatabase,
  cacheKey: string,
  endpoint: string,
  etag: string | null,
  lastCheckedAt: number,
): Promise<void> {
  if (!db || !isDatabaseOpen(db) || !cacheKey) return;
  await ensureHttpCacheMetadataTable(db);
  const updatedAt = new Date(lastCheckedAt).toISOString();
  await safeRunAsync(
    db,
    `INSERT INTO http_cache_metadata (cache_key, endpoint, etag, last_checked_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       etag = COALESCE(excluded.etag, http_cache_metadata.etag),
       last_checked_at = excluded.last_checked_at,
       updated_at = excluded.updated_at`,
    [cacheKey, endpoint, etag, lastCheckedAt, updatedAt],
    'ipoHubCacheService.touchHttpCacheLastChecked',
  );
}

export interface IpoHubSyncOptions {
  db: SQLiteDatabase;
  apiService?: Pick<BackendIpoApiService, 'listBackendIposConditional'>;
  filter?: BackendIpoListFilter;
  force?: boolean;
  fullCatalog?: boolean;
  nowMs?: number;
  onFirstPageReady?: (items: BackendIpo[]) => void;
}

export interface IpoHubSyncResult {
  status: 'throttled' | 'not_modified' | 'updated';
  etag: string | null;
  lastCheckedAt: number;
  didWrite: boolean;
  insertedCount: number;
  updatedCount: number;
  prunedCount: number;
  items: BackendIpo[];
}

const CATALOG_SERVER_TOTAL_KEY = 'ipo_catalog_server_total';
let isBackfillingFullCatalog = false;

function scheduleBackgroundCatalogBackfill(
  db: SQLiteDatabase,
  api: Pick<BackendIpoApiService, 'listBackendIposConditional'>,
  filter: BackendIpoListFilter | undefined,
): void {
  if (isBackfillingFullCatalog) return;
  isBackfillingFullCatalog = true;
  api
    .listBackendIposConditional(filter)
    .then(async (fullRes) => {
      if (typeof fullRes.totalCount === 'number' && fullRes.totalCount > 0) {
        safeAsyncStorage
          .setItem(CATALOG_SERVER_TOTAL_KEY, String(fullRes.totalCount))
          .catch(() => {});
      }
      if (!fullRes.notModified && fullRes.items.length > 0 && isDatabaseOpen(db)) {
        const fullReconcile = await reconcileBackendIposWithCache(db, fullRes.items, {
          pruneStaleServerRows: true,
        });
        if (fullReconcile?.hasChanges) {
          backendSyncEmitter.notifyChange('master_catalog');
        }
        return fullReconcile;
      }
      return null;
    })
    .catch(() => {})
    .finally(() => {
      isBackfillingFullCatalog = false;
    });
}

/**
 * Executes a local-first stale-while-revalidate conditional ETag refresh for IPO Hub:
 * - Skips network fetch when within market-hours (3m) or off-hours (15m) TTL unless `force: true`.
 * - Sends `If-None-Match` with stored ETag from `http_cache_metadata`.
 * - On 304 Not Modified: updates ONLY `last_checked_at` (zero `ipo_master` SQLite writes).
 * - On 200 OK: runs non-destructive transactional upsert and saves new ETag + `last_checked_at`.
 */
export async function syncIpoHubCatalog(
  options: IpoHubSyncOptions,
): Promise<IpoHubSyncResult> {
  const { db, filter, force = false, fullCatalog = false, onFirstPageReady } = options;
  const nowMs = options.nowMs ?? Date.now();
  const api = options.apiService ?? backendIpoApiService;
  const cacheKey = buildIpoHubCacheKey(ENDPOINTS.IPOS, filter);

  const meta = await getHttpCacheMetadata(db, cacheKey);
  if (
    shouldThrottleIpoHubRefresh(meta?.lastCheckedAt ?? 0, {
      force,
      nowMs,
    })
  ) {
    return {
      status: 'throttled',
      etag: meta?.etag ?? null,
      lastCheckedAt: meta?.lastCheckedAt ?? 0,
      didWrite: false,
      insertedCount: 0,
      updatedCount: 0,
      prunedCount: 0,
      items: [],
    };
  }

  const isUnfilteredCatalog =
    !filter ||
    (!filter.q &&
      !filter.status &&
      !filter.marketSegment &&
      !filter.exchange &&
      !filter.page);

  let cachedServerCount = 0;
  let lastKnownServerTotal: number | null = null;
  if (isUnfilteredCatalog && db && isDatabaseOpen(db)) {
    try {
      const [countRow, totalStr] = await Promise.all([
        safeGetFirstAsync<{ cnt: number }>(
          db,
          `SELECT COUNT(*) AS cnt FROM ipo_master WHERE deleted_at IS NULL AND (source_type = 'SERVER' OR source_type IS NULL OR source_type = '')`,
          [],
          'ipoHubCacheService.syncIpoHubCatalog.countCached',
        ),
        safeAsyncStorage.getItem(CATALOG_SERVER_TOTAL_KEY),
      ]);
      cachedServerCount = Number(countRow?.cnt || 0);
      const parsedTotal = totalStr ? Number(totalStr) : NaN;
      if (Number.isFinite(parsedTotal) && parsedTotal > 0) {
        lastKnownServerTotal = parsedTotal;
      }
    } catch {
      cachedServerCount = 0;
      lastKnownServerTotal = null;
    }
  }

  const isLocalCatalogIncomplete =
    lastKnownServerTotal !== null && cachedServerCount + 5 < lastKnownServerTotal;

  // When full historical catalog is already cached locally (> 100 server rows), refresh Page 1 only
  // (active + latest listed IPOs) unless caller explicitly requested `fullCatalog: true`.
  const usePage1FastRefresh =
    isUnfilteredCatalog &&
    !fullCatalog &&
    cachedServerCount > 100 &&
    !isLocalCatalogIncomplete;

  // Bypass If-None-Match when pulling a full catalog backfill so Page 1 returning 304
  // does not abort pagination of historical Page 2+ IPOs.
  const conditional = await api.listBackendIposConditional(filter, {
    etag: fullCatalog ? null : meta?.etag ?? null,
    onFirstPageReady,
    ...(usePage1FastRefresh ? { maxPages: 1 } : {}),
  });

  if (conditional.notModified) {
    const effectiveEtag = conditional.etag ?? meta?.etag ?? null;
    await touchHttpCacheLastChecked(
      db,
      cacheKey,
      ENDPOINTS.IPOS,
      effectiveEtag,
      nowMs,
    );
    if (isUnfilteredCatalog && isLocalCatalogIncomplete) {
      scheduleBackgroundCatalogBackfill(db, api, filter);
    }
    return {
      status: 'not_modified',
      etag: effectiveEtag,
      lastCheckedAt: nowMs,
      didWrite: false,
      insertedCount: 0,
      updatedCount: 0,
      prunedCount: 0,
      items: [],
    };
  }

  const reconcileResult = await reconcileBackendIposWithCache(
    db,
    conditional.items,
    { pruneStaleServerRows: isUnfilteredCatalog && !conditional.isPartialCatalog },
  );

  await saveHttpCacheMetadata(db, {
    cacheKey,
    endpoint: ENDPOINTS.IPOS,
    etag: conditional.etag,
    lastCheckedAt: nowMs,
  });

  if (isUnfilteredCatalog) {
    safeAsyncStorage
      .setItem('ipo_last_synced_at', new Date(nowMs).toISOString())
      .catch(() => {});

    if (typeof conditional.totalCount === 'number' && conditional.totalCount > 0) {
      safeAsyncStorage
        .setItem(CATALOG_SERVER_TOTAL_KEY, String(conditional.totalCount))
        .catch(() => {});
    }

    // If local historical catalog is still incomplete compared to server total, backfill remaining pages quietly in background.
    if (
      conditional.isPartialCatalog &&
      typeof conditional.totalCount === 'number' &&
      cachedServerCount + reconcileResult.insertedCount + 5 < conditional.totalCount
    ) {
      scheduleBackgroundCatalogBackfill(db, api, filter);
    }
  }

  if (reconcileResult.hasChanges) {
    backendSyncEmitter.notifyChange('master_catalog');
  }

  return {
    status: 'updated',
    etag: conditional.etag,
    lastCheckedAt: nowMs,
    didWrite: reconcileResult.hasChanges,
    insertedCount: reconcileResult.insertedCount,
    updatedCount: reconcileResult.updatedCount,
    prunedCount: reconcileResult.prunedCount ?? 0,
    items: conditional.items,
  };
}

export function formatIpoHubStatusLabel(
  lastCheckedAt: number,
  lastOutcome?: 'throttled' | 'not_modified' | 'updated' | null,
  nowMs: number = Date.now(),
): string {
  if (!lastCheckedAt || lastCheckedAt <= 0) {
    return '';
  }
  const diffMs = Math.max(0, nowMs - lastCheckedAt);
  if (lastOutcome === 'not_modified' && diffMs < 60 * 1000) {
    return 'Up to date';
  }
  if (diffMs < 60 * 1000) {
    return 'Updated just now';
  }
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) {
    return `Updated ${mins}m ago`;
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return `Updated ${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  return `Updated ${days}d ago`;
}
