import { SQLiteDatabase } from 'expo-sqlite';
import type { BackendJobItem, CategoryAllotmentResult } from './AllotmentApiService';
import { isDatabaseOpen, safeGetAllAsync, safeRunAsync } from '@/utils/sqliteDebug';

export interface CachedAllotmentCheckRecord {
  id: string;
  ipoId: string;
  pan: string;
  maskedPan: string;
  status: string;
  sharesApplied: number;
  sharesAllotted: number;
  categoryResults?: CategoryAllotmentResult[];
  errorMessage?: string | null;
  registrar: string;
  sourceJobId?: string | null;
  checkedAt: string;
  updatedAt: string;
}

const DEFINITIVE_BACKEND_STATUSES = new Set([
  'ALLOTTED',
  'PARTIALLY_ALLOTTED',
  'NOT_ALLOTTED',
]);

let cacheTableEnsuredForDb: SQLiteDatabase | null = null;

export function getBackendMaskedPanForCache(pan: string): string {
  const p = (pan || '').trim().toUpperCase();
  if (p.length === 10) {
    return `${p.slice(0, 5)}****${p.slice(9)}`;
  }
  return p;
}

/**
 * Returns true when an allotment outcome is final enough to cache locally
 * instead of re-querying registrars automatically on subsequent visits.
 */
export function isCacheableAllotmentOutcome(
  status: string | null | undefined,
  options?: { hasDeclaredAllotment?: boolean; categoryResults?: CategoryAllotmentResult[] },
): boolean {
  const upper = (status || '').trim().toUpperCase();
  if (DEFINITIVE_BACKEND_STATUSES.has(upper)) {
    return true;
  }

  // If category breakdown contains at least one definitive status and no transient errors
  if (options?.categoryResults && options.categoryResults.length > 0) {
    const hasDefinitiveCat = options.categoryResults.some((c) =>
      DEFINITIVE_BACKEND_STATUSES.has((c.status || '').trim().toUpperCase()),
    );
    const hasTransientCat = options.categoryResults.some((c) => {
      const st = (c.status || '').trim().toUpperCase();
      return (
        st === 'NOT_YET_AVAILABLE' ||
        st === 'TEMPORARY_ERROR' ||
        st === 'RATE_LIMITED' ||
        st === 'SOURCE_UNAVAILABLE' ||
        st === 'UNKNOWN'
      );
    });
    if (hasDefinitiveCat && !hasTransientCat) {
      return true;
    }
  }

  // Once the backend/registrar confirms allotment is out for this IPO, "No Record"
  // for a given PAN is stable across revisits too (user can still force Re-check).
  if (upper === 'APPLICATION_NOT_FOUND' && options?.hasDeclaredAllotment) {
    return true;
  }

  return false;
}

export async function ensureAllotmentCheckCacheTable(
  db: SQLiteDatabase | null | undefined,
): Promise<boolean> {
  if (!db || !isDatabaseOpen(db)) return false;
  if (cacheTableEnsuredForDb === db) return true;
  try {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS allotment_check_cache (
        id TEXT PRIMARY KEY,
        ipo_id TEXT NOT NULL,
        pan TEXT NOT NULL,
        masked_pan TEXT DEFAULT '',
        status TEXT NOT NULL,
        shares_applied INTEGER DEFAULT 0,
        shares_allotted INTEGER DEFAULT 0,
        category_results_json TEXT DEFAULT NULL,
        error_message TEXT DEFAULT NULL,
        registrar TEXT DEFAULT '',
        source_job_id TEXT DEFAULT NULL,
        checked_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(ipo_id, pan)
      );
      CREATE INDEX IF NOT EXISTS idx_allotment_cache_ipo ON allotment_check_cache(ipo_id);
    `);
    cacheTableEnsuredForDb = db;
    return true;
  } catch {
    return false;
  }
}

export async function getCachedAllotmentResultsForIpo(
  db: SQLiteDatabase | null | undefined,
  ipoId: string,
): Promise<CachedAllotmentCheckRecord[]> {
  if (!ipoId || !(await ensureAllotmentCheckCacheTable(db))) {
    return [];
  }

  const rows = await safeGetAllAsync<{
    id: string;
    ipo_id: string;
    pan: string;
    masked_pan: string;
    status: string;
    shares_applied: number;
    shares_allotted: number;
    category_results_json: string | null;
    error_message: string | null;
    registrar: string;
    source_job_id: string | null;
    checked_at: string;
    updated_at: string;
  }>(
    db!,
    `SELECT * FROM allotment_check_cache WHERE ipo_id = ? ORDER BY checked_at DESC`,
    [ipoId],
    'allotmentCheckCacheService.getCachedAllotmentResultsForIpo',
  );

  return (rows || []).map((row) => {
    let categoryResults: CategoryAllotmentResult[] | undefined;
    if (row.category_results_json) {
      try {
        const parsed = JSON.parse(row.category_results_json);
        if (Array.isArray(parsed) && parsed.length > 0) {
          categoryResults = parsed;
        }
      } catch {
        categoryResults = undefined;
      }
    }
    return {
      id: row.id,
      ipoId: row.ipo_id,
      pan: row.pan.trim().toUpperCase(),
      maskedPan: row.masked_pan,
      status: row.status,
      sharesApplied: Number(row.shares_applied || 0),
      sharesAllotted: Number(row.shares_allotted || 0),
      categoryResults,
      errorMessage: row.error_message,
      registrar: row.registrar || '',
      sourceJobId: row.source_job_id,
      checkedAt: row.checked_at,
      updatedAt: row.updated_at,
    };
  });
}

export async function saveAllotmentJobItemsToCache(
  db: SQLiteDatabase | null | undefined,
  ipoId: string,
  items: BackendJobItem[],
  knownPans: string[],
  options?: {
    registrar?: string;
    sourceJobId?: string;
    hasDeclaredAllotment?: boolean;
  },
): Promise<number> {
  if (!ipoId || !items?.length || !knownPans?.length) return 0;
  if (!(await ensureAllotmentCheckCacheTable(db))) return 0;

  const panByMask = new Map<string, string>();
  for (const rawPan of knownPans) {
    const cleanPan = (rawPan || '').trim().toUpperCase();
    if (cleanPan.length === 10) {
      panByMask.set(getBackendMaskedPanForCache(cleanPan), cleanPan);
    }
  }

  const nowIso = new Date().toISOString();
  let savedCount = 0;

  for (const item of items) {
    const maskKey = (item.maskedId || '').trim().toUpperCase();
    const matchedPan = panByMask.get(maskKey);
    if (!matchedPan) continue;

    if (
      !isCacheableAllotmentOutcome(item.status, {
        hasDeclaredAllotment: options?.hasDeclaredAllotment,
        categoryResults: item.categoryResults,
      })
    ) {
      continue;
    }

    const rowId = `cache_${ipoId}_${matchedPan}`;
    const checkedAt = item.checkedAt || nowIso;
    const categoryJson =
      item.categoryResults && item.categoryResults.length > 0
        ? JSON.stringify(item.categoryResults)
        : null;

    await safeRunAsync(
      db!,
      `INSERT INTO allotment_check_cache (
        id, ipo_id, pan, masked_pan, status, shares_applied, shares_allotted,
        category_results_json, error_message, registrar, source_job_id, checked_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(ipo_id, pan) DO UPDATE SET
        masked_pan = excluded.masked_pan,
        status = excluded.status,
        shares_applied = excluded.shares_applied,
        shares_allotted = excluded.shares_allotted,
        category_results_json = excluded.category_results_json,
        error_message = excluded.error_message,
        registrar = CASE WHEN excluded.registrar != '' THEN excluded.registrar ELSE allotment_check_cache.registrar END,
        source_job_id = COALESCE(excluded.source_job_id, allotment_check_cache.source_job_id),
        checked_at = excluded.checked_at,
        updated_at = excluded.updated_at`,
      [
        rowId,
        ipoId,
        matchedPan,
        maskKey,
        item.status,
        Number(item.sharesApplied || 0),
        Number(item.sharesAllotted || 0),
        categoryJson,
        item.errorMessage ?? null,
        options?.registrar || '',
        options?.sourceJobId ?? null,
        checkedAt,
        nowIso,
      ],
      'allotmentCheckCacheService.saveAllotmentJobItemsToCache',
    );
    savedCount += 1;
  }

  return savedCount;
}

export function buildSyntheticJobFromCache(
  ipoId: string,
  cachedRows: CachedAllotmentCheckRecord[],
): {
  id: string;
  ipoId: string;
  status: 'COMPLETED';
  totalChecks: number;
  processedChecks: number;
  successfulChecks: number;
  failedChecks: number;
  progressMessage: string;
  createdAt: string;
  updatedAt: string;
  items: BackendJobItem[];
} {
  const latestCheckedAt = cachedRows.reduce((latest, row) => {
    const t = new Date(row.checkedAt).getTime();
    return t > new Date(latest).getTime() ? row.checkedAt : latest;
  }, cachedRows[0]?.checkedAt || new Date().toISOString());

  return {
    id: `cached_${ipoId}`,
    ipoId,
    status: 'COMPLETED',
    totalChecks: cachedRows.length,
    processedChecks: cachedRows.length,
    successfulChecks: cachedRows.length,
    failedChecks: 0,
    progressMessage: 'Loaded saved allotment results',
    createdAt: latestCheckedAt,
    updatedAt: latestCheckedAt,
    items: cachedRows.map((row) => ({
      id: row.id,
      maskedId: row.maskedPan || getBackendMaskedPanForCache(row.pan),
      status: row.status,
      sharesApplied: row.sharesApplied,
      sharesAllotted: row.sharesAllotted,
      errorMessage: row.errorMessage ?? null,
      checkedAt: row.checkedAt,
      categoryResults: row.categoryResults,
    })),
  };
}
