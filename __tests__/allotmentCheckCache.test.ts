/**
 * Regression Tests: Local SQLite Allotment Check Cache & Delta Re-checking
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import {
  buildSyntheticJobFromCache,
  getCachedAllotmentResultsForIpo,
  isCacheableAllotmentOutcome,
  saveAllotmentJobItemsToCache,
} from '../services/allotment/allotmentCheckCacheService';

function createSqliteAdapter(raw: any) {
  return {
    execAsync: async (sql: string) => {
      raw.exec(sql);
    },
    runAsync: async (sql: string, params: any[] = []) => {
      return raw.prepare(sql).run(...params);
    },
    getAllAsync: async (sql: string, params: any[] = []) => {
      return raw.prepare(sql).all(...params);
    },
    getFirstAsync: async (sql: string, params: any[] = []) => {
      return raw.prepare(sql).get(...params) ?? null;
    },
  } as any;
}

async function runTests() {
  console.log('\n🧪 Running Allotment Check Cache Tests...\n');

  // 1. Outcome cacheability policy
  assert.strictEqual(isCacheableAllotmentOutcome('ALLOTTED'), true);
  assert.strictEqual(isCacheableAllotmentOutcome('PARTIALLY_ALLOTTED'), true);
  assert.strictEqual(isCacheableAllotmentOutcome('NOT_ALLOTTED'), true);
  assert.strictEqual(isCacheableAllotmentOutcome('NOT_YET_AVAILABLE'), false);
  assert.strictEqual(isCacheableAllotmentOutcome('RATE_LIMITED'), false);
  assert.strictEqual(isCacheableAllotmentOutcome('TEMPORARY_ERROR'), false);
  assert.strictEqual(
    isCacheableAllotmentOutcome('APPLICATION_NOT_FOUND', { hasDeclaredAllotment: false }),
    false,
  );
  assert.strictEqual(
    isCacheableAllotmentOutcome('APPLICATION_NOT_FOUND', { hasDeclaredAllotment: true }),
    true,
  );
  console.log('  ✓ Cacheability rules freeze definitive results and skip transient errors');

  // 2. Roundtrip persistence to SQLite allotment_check_cache
  const raw = new DatabaseSync(':memory:');
  const db = createSqliteAdapter(raw);

  try {
    const ipoId = '11111111-1111-1111-1111-111111111111';
    const savedCount = await saveAllotmentJobItemsToCache(
      db,
      ipoId,
      [
        {
          id: 'item-1',
          maskedId: 'ABCDE****F',
          status: 'ALLOTTED',
          sharesApplied: 15,
          sharesAllotted: 15,
          checkedAt: '2026-12-01T10:00:00.000Z',
          categoryResults: [
            {
              category: 'RETAIL',
              status: 'ALLOTTED',
              sharesApplied: 15,
              sharesAllotted: 15,
            },
          ],
        },
        {
          id: 'item-2',
          maskedId: 'FGHIJ****K',
          status: 'TEMPORARY_ERROR',
          errorMessage: 'Timeout',
          checkedAt: '2026-12-01T10:00:01.000Z',
        },
      ],
      ['ABCDE1234F', 'FGHIJ5678K'],
      { registrar: 'KFINTECH', sourceJobId: 'job-123' },
    );

    assert.strictEqual(savedCount, 1, 'Only definitive outcomes should persist in cache');

    const cachedRows = await getCachedAllotmentResultsForIpo(db, ipoId);
    assert.strictEqual(cachedRows.length, 1);
    assert.strictEqual(cachedRows[0].pan, 'ABCDE1234F');
    assert.strictEqual(cachedRows[0].status, 'ALLOTTED');
    assert.strictEqual(cachedRows[0].sharesAllotted, 15);
    assert.strictEqual(cachedRows[0].categoryResults?.[0]?.category, 'RETAIL');

    const syntheticJob = buildSyntheticJobFromCache(ipoId, cachedRows);
    assert.strictEqual(syntheticJob.status, 'COMPLETED');
    assert.strictEqual(syntheticJob.items.length, 1);
    assert.strictEqual(syntheticJob.items[0].maskedId, 'ABCDE****F');
    console.log('  ✓ SQLite cache persists definitive & category results and builds instant COMPLETED job');
  } finally {
    raw.close();
  }

  // 3. Static integration check on allotment-checker.tsx
  const checkerSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/allotment-checker.tsx'),
    'utf8',
  );
  assert(
    checkerSrc.includes('getCachedAllotmentResultsForIpo') &&
      checkerSrc.includes('getLatestIpoResults') &&
      checkerSrc.includes('mergeJobWithCachedFallback') &&
      checkerSrc.includes('forceRefresh = false') &&
      checkerSrc.includes('accessibilityLabel="Re-check allotment"'),
    'allotment-checker.tsx must read SQLite cache first, hydrate backend latest results, support delta checks, and expose Re-check',
  );
  console.log('  ✓ Allotment Checker integrates SQLite cache-first lookup, backend fallback, and Re-check');
}

runTests().catch((err) => {
  console.error('❌ Allotment Check Cache Tests failed:', err);
  process.exit(1);
});
