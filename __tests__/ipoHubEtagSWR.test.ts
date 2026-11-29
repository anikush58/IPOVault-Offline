import { DatabaseSync } from 'node:sqlite';
import { initDB } from '../db/schema';
import { ApiClient } from '../services/api/ApiClient';
import { ENDPOINTS } from '../services/api/Endpoints';
import { BackendIpoApiService } from '../services/ipo/BackendIpoApiService';
import {
  buildIpoHubCacheKey,
  formatIpoHubStatusLabel,
  getCachedBackendIpos,
  getHttpCacheMetadata,
  getIpoHubRefreshTtlMs,
  isIndianMarketHours,
  MARKET_HOURS_REFRESH_TTL_MS,
  OFF_HOURS_REFRESH_TTL_MS,
  saveBackendIposToCache,
  saveHttpCacheMetadata,
  syncIpoHubCatalog,
} from '../services/ipo/ipoHubCacheService';
import { BackendIpo } from '../types/backend-ipo';

(globalThis as any).__DEV__ = false;

function assert(condition: boolean, testName: string, detail: string) {
  if (condition) {
    console.log(`✓ PASS: [${testName}] ${detail}`);
  } else {
    console.error(`❌ FAIL: [${testName}] ${detail}`);
    throw new Error(`Test failed: [${testName}] ${detail}`);
  }
}

function createTrackedSqliteWrapper(db: DatabaseSync) {
  let ipoMasterWriteCount = 0;
  let metadataWriteCount = 0;

  const trackSql = (sql: string) => {
    const normalized = sql.trim().toUpperCase();
    const isWrite =
      normalized.startsWith('INSERT') ||
      normalized.startsWith('UPDATE') ||
      normalized.startsWith('DELETE');
    if (!isWrite) return;
    if (normalized.includes('IPO_MASTER')) {
      ipoMasterWriteCount++;
    }
    if (normalized.includes('HTTP_CACHE_METADATA')) {
      metadataWriteCount++;
    }
  };

  const wrapper: any = {
    execAsync: async (sql: string) => {
      trackSql(sql);
      db.exec(sql);
    },
    runAsync: async (sql: string, params: any[] = []) => {
      trackSql(sql);
      const stmt = db.prepare(sql);
      const result = stmt.run(...params);
      return {
        changes: Number(result.changes),
        lastInsertRowId: Number(result.lastInsertRowid),
      };
    },
    getFirstAsync: async (sql: string, params: any[] = []) => {
      const stmt = db.prepare(sql);
      return stmt.get(...params) || null;
    },
    getAllAsync: async (sql: string, params: any[] = []) => {
      const stmt = db.prepare(sql);
      return stmt.all(...params);
    },
    getCounts: () => ({ ipoMasterWriteCount, metadataWriteCount }),
    resetCounts: () => {
      ipoMasterWriteCount = 0;
      metadataWriteCount = 0;
    },
  };
  return wrapper;
}

function makeBackendIpo(overrides: Partial<BackendIpo> & { id: string }): BackendIpo {
  return {
    id: overrides.id,
    symbol: overrides.symbol ?? 'TESTIPO',
    status: overrides.status ?? 'OPEN',
    marketSegment: overrides.marketSegment ?? 'MAINBOARD',
    exchange: 'NSE',
    issuePriceInr: overrides.issuePriceInr ?? 120,
    priceBandLow: overrides.priceBandLow ?? 114,
    priceBandHigh: overrides.priceBandHigh ?? 120,
    lotSize: overrides.lotSize ?? 100,
    issueSize: 500,
    openDate: '2026-11-26',
    closeDate: '2026-11-29',
    allotmentDate: '2026-11-30',
    listingDate: '2026-12-03',
    registrar: 'KFin Technologies',
    companyName: overrides.companyName ?? 'Test Sovereign Tech Ltd',
    company: {
      id: `comp-${overrides.id}`,
      displayName: overrides.companyName ?? 'Test Sovereign Tech Ltd',
      legalName: overrides.companyName ?? 'Test Sovereign Tech Ltd',
    },
    currentGmp: overrides.currentGmp ?? {
      gmpAmount: 45,
      gmpPercentage: 37.5,
      estProfitPerLot: 4500,
      observedAt: '2026-11-28T06:00:00.000Z',
    },
    updatedAt: overrides.updatedAt ?? '2026-11-28T06:00:00.000Z',
  } as BackendIpo;
}

export async function runIpoHubEtagSWRTests() {
  console.log('===============================================================');
  console.log('RUNNING IPO HUB ETAG + STALE-WHILE-REVALIDATE TEST SUITE');
  console.log('===============================================================\n');

  const rawDb = new DatabaseSync(':memory:');
  const db = createTrackedSqliteWrapper(rawDb);
  await initDB(db);

  // -------------------------------------------------------------------------
  // 1. Immediate SQLite cache hydration before network resolution
  // -------------------------------------------------------------------------
  const initialIpo = makeBackendIpo({
    id: 'ipo-hub-1',
    symbol: 'FIRSTCACHE',
    companyName: 'First Cache Industries Ltd',
    status: 'OPEN',
  });
  await saveBackendIposToCache(db, [initialIpo]);
  // Mark favorite & create linked listing + application to test preservation later
  await db.runAsync('UPDATE ipo_master SET is_favorite = 1 WHERE id = ?', ['ipo-hub-1']);

  const staleServerUnlinked = makeBackendIpo({
    id: 'ipo-stale-unlinked',
    symbol: 'STALEUNLINK',
    companyName: 'Stale Unlinked Ltd',
    status: 'LISTED',
  });
  const staleServerLinked = makeBackendIpo({
    id: 'ipo-stale-linked',
    symbol: 'STALELINK',
    companyName: 'Stale Linked Ltd',
    status: 'LISTED',
  });
  await saveBackendIposToCache(db, [staleServerUnlinked, staleServerLinked]);
  await db.runAsync(
    `INSERT INTO ipo_listings (id, backend_ipo_id, ipo_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    ['listing-1', 'ipo-stale-linked', 'Stale Linked Ltd', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z'],
  );

  // Hydrate straight from SQLite without any network calls
  const hydrated = await getCachedBackendIpos(db);
  assert(
    hydrated.length === 3 && hydrated.some((i) => i.id === 'ipo-hub-1'),
    'Test 1',
    'SQLite cache hydrates immediately before any network resolution',
  );

  // -------------------------------------------------------------------------
  // 2. 304 Not Modified via ApiClient.getConditional + BackendIpoApiService + syncIpoHubCatalog
  // -------------------------------------------------------------------------
  const cacheKey = buildIpoHubCacheKey(ENDPOINTS.IPOS);
  const initialEtag = '"sha256-etag-v1"';
  const oldCheckedAt = Date.UTC(2026, 10, 27, 5, 0, 0); // > 15m old
  await saveHttpCacheMetadata(db, {
    cacheKey,
    endpoint: ENDPOINTS.IPOS,
    etag: initialEtag,
    lastCheckedAt: oldCheckedAt,
  });

  db.resetCounts();
  const originalFetch = global.fetch;
  const capturedRequests: Array<{ url: string; headers: Record<string, string> }> = [];
  let jsonParseCalledOn304 = false;

  global.fetch = (async (url: string, init?: RequestInit) => {
    capturedRequests.push({
      url: String(url),
      headers: (init?.headers as Record<string, string>) || {},
    });
    return {
      status: 304,
      ok: false,
      headers: {
        get: (name: string) =>
          name.toLowerCase() === 'etag' ? initialEtag : name.toLowerCase() === 'cache-control' ? 'no-cache' : null,
      },
      json: async () => {
        jsonParseCalledOn304 = true;
        throw new Error('Should not parse JSON body on 304');
      },
    } as any;
  }) as any;

  try {
    const apiSvc = new BackendIpoApiService('https://mock.getipovault.in');
    const now304Ms = Date.UTC(2026, 10, 27, 6, 0, 0); // Friday 11:30 IST (market hours)

    const res304 = await syncIpoHubCatalog({
      db,
      apiService: apiSvc,
      nowMs: now304Ms,
    });

    assert(
      capturedRequests.length === 1 && capturedRequests[0].headers['If-None-Match'] === initialEtag,
      'Test 2.1',
      'Sends stored ETag via If-None-Match request header',
    );
    assert(
      !jsonParseCalledOn304,
      'Test 2.2',
      'Skips response.json() parsing on 304 Not Modified',
    );
    assert(
      res304.status === 'not_modified' && res304.didWrite === false && res304.lastCheckedAt === now304Ms,
      'Test 2.3',
      'syncIpoHubCatalog returns not_modified with didWrite=false and updated lastCheckedAt',
    );
    assert(
      db.getCounts().ipoMasterWriteCount === 0 && db.getCounts().metadataWriteCount >= 1,
      'Test 2.4',
      'Zero ipo_master SQLite writes on 304 Not Modified; only http_cache_metadata touched',
    );

    const metaAfter304 = await getHttpCacheMetadata(db, cacheKey);
    assert(
      metaAfter304?.lastCheckedAt === now304Ms && metaAfter304?.etag === initialEtag,
      'Test 2.5',
      'http_cache_metadata preserves ETag and updates lastCheckedAt on 304',
    );

    // -----------------------------------------------------------------------
    // 3. TTL throttle (3m market hours vs 15m off-hours) vs force pull-to-refresh
    // -----------------------------------------------------------------------
    // Market hours: 2026-11-27 is Friday, 06:00 UTC = 11:30 IST
    const marketTimeMs = Date.UTC(2026, 10, 27, 6, 0, 0);
    // Off-hours: 2026-11-27 12:00 UTC = 17:30 IST
    const offHoursTimeMs = Date.UTC(2026, 10, 27, 12, 0, 0);
    // Weekend: 2026-11-28 is Saturday, 06:00 UTC = 11:30 IST
    const weekendTimeMs = Date.UTC(2026, 10, 28, 6, 0, 0);

    assert(isIndianMarketHours(marketTimeMs) === true, 'Test 3.1', 'Weekday 11:30 IST detected as market hours');
    assert(isIndianMarketHours(offHoursTimeMs) === false, 'Test 3.2', 'Weekday 17:30 IST detected as off-hours');
    assert(isIndianMarketHours(weekendTimeMs) === false, 'Test 3.3', 'Saturday 11:30 IST detected as off-hours');
    assert(
      getIpoHubRefreshTtlMs(marketTimeMs) === MARKET_HOURS_REFRESH_TTL_MS &&
        getIpoHubRefreshTtlMs(offHoursTimeMs) === OFF_HOURS_REFRESH_TTL_MS,
      'Test 3.4',
      'Returns 3m TTL during market hours and 15m TTL off-hours',
    );

    const beforeThrottleCount = capturedRequests.length;
    const throttledRes = await syncIpoHubCatalog({
      db,
      apiService: apiSvc,
      nowMs: now304Ms + 90 * 1000, // 90s later (< 3m TTL)
    });
    assert(
      throttledRes.status === 'throttled' && capturedRequests.length === beforeThrottleCount,
      'Test 3.5',
      'Skips network request when inside 3m market-hours TTL',
    );

    // Off-hours: set lastCheckedAt to 5 mins ago -> should still throttle (< 15m)
    await saveHttpCacheMetadata(db, {
      cacheKey,
      endpoint: ENDPOINTS.IPOS,
      etag: initialEtag,
      lastCheckedAt: offHoursTimeMs - 5 * 60 * 1000,
    });
    const offHoursThrottled = await syncIpoHubCatalog({
      db,
      apiService: apiSvc,
      nowMs: offHoursTimeMs,
    });
    assert(
      offHoursThrottled.status === 'throttled' && capturedRequests.length === beforeThrottleCount,
      'Test 3.6',
      'Skips network request at 5m elapsed during 15m off-hours TTL',
    );

    // Forced pull-to-refresh bypasses throttle and sends updated 200 payload
    const updatedIpo1 = makeBackendIpo({
      id: 'ipo-hub-1',
      symbol: 'FIRSTCACHE',
      companyName: 'First Cache Industries Ltd',
      status: 'OPEN',
      currentGmp: {
        gmpAmount: 88,
        gmpPercentage: 73.3,
        estProfitPerLot: 8800,
        observedAt: '2026-11-27T12:00:00.000Z',
      },
    });
    const newIpo2 = makeBackendIpo({
      id: 'ipo-hub-2',
      symbol: 'NEWFRESH',
      companyName: 'New Fresh Energy Ltd',
      status: 'UPCOMING',
    });

    const newEtag = '"sha256-etag-v2"';
    global.fetch = (async (url: string, init?: RequestInit) => {
      capturedRequests.push({
        url: String(url),
        headers: (init?.headers as Record<string, string>) || {},
      });
      return {
        status: 200,
        ok: true,
        headers: {
          get: (name: string) => (name.toLowerCase() === 'etag' ? newEtag : null),
        },
        json: async () => ({
          success: true,
          data: [updatedIpo1, newIpo2],
          meta: { page: 1, limit: 100, total: 2, totalPages: 1 },
        }),
      } as any;
    }) as any;

    db.resetCounts();
    const forcedNowMs = offHoursTimeMs + 1000;
    const forcedRes = await syncIpoHubCatalog({
      db,
      apiService: apiSvc,
      force: true,
      nowMs: forcedNowMs,
    });

    assert(
      capturedRequests.length === beforeThrottleCount + 1 &&
        forcedRes.status === 'updated' &&
        forcedRes.didWrite === true &&
        forcedRes.etag === newEtag,
      'Test 4.1',
      'Pull-to-refresh force=true bypasses TTL and applies 200 OK update with new ETag',
    );

    const favRow: any = await db.getFirstAsync(
      'SELECT is_favorite, gmp_amount FROM ipo_master WHERE id = ?',
      ['ipo-hub-1'],
    );
    assert(
      favRow?.is_favorite === 1 && Number(favRow?.gmp_amount) === 88,
      'Test 4.2',
      'Non-destructive upsert preserves is_favorite=1 while updating GMP data',
    );

    const afterPruneRows: any[] = await db.getAllAsync(
      'SELECT id FROM ipo_master WHERE deleted_at IS NULL',
    );
    const remainingIds = new Set((afterPruneRows || []).map((r: any) => r.id));
    assert(
      remainingIds.has('ipo-hub-1') &&
        remainingIds.has('ipo-hub-2') &&
        remainingIds.has('ipo-stale-linked') &&
        !remainingIds.has('ipo-stale-unlinked'),
      'Test 4.3',
      'Safely prunes unlinked non-favorite stale SERVER rows while preserving linked IPOs',
    );

    const metaAfter200 = await getHttpCacheMetadata(db, cacheKey);
    assert(
      metaAfter200?.etag === newEtag && metaAfter200?.lastCheckedAt === forcedNowMs,
      'Test 4.4',
      'Saves new ETag and lastCheckedAt in http_cache_metadata on 200 OK',
    );

    // Header status label formatting
    assert(
      formatIpoHubStatusLabel(now304Ms, 'not_modified', now304Ms + 10000) === 'Up to date' &&
        formatIpoHubStatusLabel(forcedNowMs, 'updated', forcedNowMs + 5000) === 'Updated just now',
      'Test 5',
      'Header status label formats "Up to date" and "Updated just now" accurately',
    );

    // -----------------------------------------------------------------------
    // 6. Cache-key isolation across filters/pagination & missing ETag header fallback
    // -----------------------------------------------------------------------
    const baseKey = buildIpoHubCacheKey(ENDPOINTS.IPOS);
    const page2Key = buildIpoHubCacheKey(ENDPOINTS.IPOS, { page: 2 });
    const queryKey = buildIpoHubCacheKey(ENDPOINTS.IPOS, { q: '  tata  ' });
    const statusKeyA = buildIpoHubCacheKey(ENDPOINTS.IPOS, { status: ['OPEN', 'UPCOMING'] });
    const statusKeyB = buildIpoHubCacheKey(ENDPOINTS.IPOS, { status: ['UPCOMING', 'OPEN'] });
    const segKey = buildIpoHubCacheKey(ENDPOINTS.IPOS, { marketSegment: 'SME' });
    assert(
      new Set([baseKey, page2Key, queryKey, statusKeyA, segKey]).size === 5 &&
        statusKeyA === statusKeyB,
      'Test 6.1',
      'buildIpoHubCacheKey cleanly isolates filtered and paginated requests while normalizing status arrays',
    );

    // Backend responds 200 OK WITHOUT any ETag header (e.g., pre-deploy backend)
    const noEtagIpo = makeBackendIpo({
      id: 'ipo-hub-no-etag',
      symbol: 'NOETAG',
      companyName: 'No ETag Fallback Ltd',
      status: 'UPCOMING',
    });
    global.fetch = (async (url: string, init?: RequestInit) => {
      capturedRequests.push({
        url: String(url),
        headers: (init?.headers as Record<string, string>) || {},
      });
      return {
        status: 200,
        ok: true,
        headers: { get: () => null },
        json: async () => ({
          success: true,
          data: [updatedIpo1, newIpo2, noEtagIpo],
          meta: { page: 1, limit: 100, total: 3, totalPages: 1 },
        }),
      } as any;
    }) as any;

    const noEtagTimeMs = forcedNowMs + 2000;
    const noEtagRes = await syncIpoHubCatalog({
      db,
      apiService: apiSvc,
      force: true,
      nowMs: noEtagTimeMs,
    });
    const metaNoEtag = await getHttpCacheMetadata(db, cacheKey);
    assert(
      noEtagRes.status === 'updated' &&
        noEtagRes.etag === null &&
        noEtagRes.didWrite === true &&
        metaNoEtag?.etag === null &&
        metaNoEtag?.lastCheckedAt === noEtagTimeMs,
      'Test 6.2',
      'Missing backend ETag degrades cleanly to 200 OK upsert and stores null ETag in metadata',
    );

    // Next forced refresh must NOT send "If-None-Match: null" or stale ETag
    const afterNullCount = capturedRequests.length;
    await syncIpoHubCatalog({
      db,
      apiService: apiSvc,
      force: true,
      nowMs: noEtagTimeMs + 1000,
    });
    assert(
      capturedRequests.length === afterNullCount + 1 &&
        capturedRequests[afterNullCount].headers['If-None-Match'] === undefined,
      'Test 6.3',
      'Subsequent request omits If-None-Match cleanly when stored ETag is null',
    );

    // -----------------------------------------------------------------------
    // 7. Single IPO Detail In-Memory Cache + ETag (If-None-Match / 304)
    // -----------------------------------------------------------------------
    const detailV1 = makeBackendIpo({
      id: 'ipo-detail-cache-1',
      symbol: 'DETAILCACHE',
      companyName: 'Detail Cache Ltd',
      currentGmp: {
        gmpAmount: 42,
        gmpPercentage: 35,
        estProfitPerLot: 4200,
        observedAt: '2026-11-28T10:00:00.000Z',
      },
    });
    const detailV2 = {
      ...detailV1,
      currentGmp: {
        gmpAmount: 65,
        gmpPercentage: 54,
        estProfitPerLot: 6500,
        observedAt: '2026-11-28T11:00:00.000Z',
      },
    };

    let detailCallNum = 0;
    const detailHeadersSeen: Array<string | undefined> = [];
    global.fetch = (async (_url: string, init?: RequestInit) => {
      detailCallNum++;
      const headers = (init?.headers as Record<string, string>) || {};
      detailHeadersSeen.push(headers['If-None-Match']);
      if (detailCallNum === 1) {
        return {
          status: 200,
          ok: true,
          headers: { get: (n: string) => (n.toLowerCase() === 'etag' ? '"detail-v1"' : null) },
          json: async () => ({ success: true, data: detailV1 }),
        } as any;
      }
      if (detailCallNum === 2) {
        return {
          status: 304,
          ok: false,
          headers: { get: (n: string) => (n.toLowerCase() === 'etag' ? '"detail-v1"' : null) },
          json: async () => ({}),
        } as any;
      }
      if (detailCallNum === 3) {
        return {
          status: 200,
          ok: true,
          headers: { get: () => null },
          json: async () => ({ success: true, data: detailV1 }),
        } as any;
      }
      return {
        status: 200,
        ok: true,
        headers: { get: (n: string) => (n.toLowerCase() === 'etag' ? '"detail-v2"' : null) },
        json: async () => ({ success: true, data: detailV2 }),
      } as any;
    }) as any;

    assert(
      apiSvc.getCachedBackendIpoDetail('ipo-detail-cache-1') === null,
      'Test 7.1',
      'Uncached detail returns null synchronously before first fetch',
    );

    const d1 = await apiSvc.getBackendIpoDetailConditional('ipo-detail-cache-1');
    const cachedAfterD1 = apiSvc.getCachedBackendIpoDetail('ipo-detail-cache-1');
    const cachedBySymbol = apiSvc.getCachedBackendIpoDetail('DETAILCACHE');
    assert(
      !d1.notModified &&
        d1.hasChanges &&
        d1.etag === '"detail-v1"' &&
        cachedAfterD1?.currentGmp?.gmpAmount === 42 &&
        cachedBySymbol?.id === 'ipo-detail-cache-1',
      'Test 7.2',
      'First detail fetch populates in-memory cache by both id and symbol',
    );

    const d2 = await apiSvc.getBackendIpoDetailConditional('ipo-detail-cache-1');
    assert(
      detailHeadersSeen[1] === '"detail-v1"' &&
        d2.notModified === true &&
        d2.hasChanges === false &&
        d2.item?.currentGmp?.gmpAmount === 42,
      'Test 7.3',
      'Revisit sends If-None-Match ETag and keeps cached detail untouched on 304',
    );

    const d3 = await apiSvc.getBackendIpoDetailConditional('ipo-detail-cache-1');
    assert(
      d3.notModified === false &&
        d3.hasChanges === false &&
        d3.item?.currentGmp?.gmpAmount === 42,
      'Test 7.4',
      'Identical 200 OK payload reports hasChanges=false to prevent UI flicker',
    );

    const d4 = await apiSvc.getBackendIpoDetailConditional('ipo-detail-cache-1');
    assert(
      d4.notModified === false &&
        d4.hasChanges === true &&
        d4.item?.currentGmp?.gmpAmount === 65 &&
        apiSvc.getCachedBackendIpoDetail('ipo-detail-cache-1')?.currentGmp?.gmpAmount === 65,
      'Test 7.5',
      'Updated backend detail reports hasChanges=true and refreshes in-memory cache',
    );

    // -----------------------------------------------------------------------
    // 8. Fast Page-1 manual refresh when full historical catalog (>100 rows) is cached
    // -----------------------------------------------------------------------
    const historicalIpos: BackendIpo[] = Array.from({ length: 105 }, (_, idx) =>
      makeBackendIpo({
        id: `ipo-hist-${idx + 1}`,
        symbol: `HIST${idx + 1}`,
        companyName: `Historical Company ${idx + 1}`,
        status: idx < 5 ? 'OPEN' : 'LISTED',
      }),
    );
    await saveBackendIposToCache(db, historicalIpos);

    const fastRefreshRequests: string[] = [];
    global.fetch = (async (url: string) => {
      const sUrl = String(url);
      fastRefreshRequests.push(sUrl);
      if (sUrl.includes('page=2')) {
        throw new Error('Should not synchronously fetch page=2 during fast Page-1 refresh');
      }
      return {
        status: 200,
        ok: true,
        headers: {
          get: (name: string) => (name.toLowerCase() === 'etag' ? '"etag-fast-page1"' : null),
        },
        json: async () => ({
          success: true,
          data: historicalIpos.slice(0, 10).map((item, idx) =>
            idx === 0
              ? {
                  ...item,
                  currentGmp: {
                    gmpAmount: 99,
                    gmpPercentage: 82.5,
                    estProfitPerLot: 9900,
                    observedAt: '2026-11-29T06:00:00.000Z',
                  },
                }
              : item,
          ),
          meta: { page: 1, limit: 100, total: 105, totalPages: 2 },
        }),
      } as any;
    }) as any;

    const fastRes = await syncIpoHubCatalog({
      db,
      apiService: apiSvc,
      force: true,
      nowMs: forcedNowMs + 2000,
    });

    const histRow105: any = await db.getFirstAsync(
      'SELECT id FROM ipo_master WHERE id = ? AND deleted_at IS NULL',
      ['ipo-hist-105'],
    );
    const histRow1: any = await db.getFirstAsync(
      'SELECT gmp_amount FROM ipo_master WHERE id = ?',
      ['ipo-hist-1'],
    );
    assert(
      fastRefreshRequests.length === 1 &&
        fastRes.status === 'updated' &&
        fastRes.didWrite === true &&
        Number(histRow1?.gmp_amount) === 99 &&
        histRow105?.id === 'ipo-hist-105',
      'Test 8',
      'Manual refresh fetches Page 1 only when >100 server IPOs are cached and preserves historical Listed rows',
    );
  } finally {
    global.fetch = originalFetch;
    rawDb.close();
  }

  // Silence unused import warning for ApiClient if tree-shaken
  assert(typeof ApiClient === 'function', 'Sanity', 'ApiClient exported cleanly');
  console.log('\n✅ ALL IPO HUB ETAG + SWR TESTS PASSED!');
}

runIpoHubEtagSWRTests().catch((err) => {
  console.error('❌ Test Suite Error:', err);
  process.exit(1);
});
