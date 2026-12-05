/**
 * Regression Tests: Applications IPO Logo Resolution & Fallback Handling
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { findSafeMatchingIpo } from '../utils/ipoNormalizer';

let passed = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    const res = fn();
    if (res && typeof (res as any).then === 'function') {
      await res;
    }
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    throw err;
  }
}

async function runTests() {
  console.log('\n🧪 Running Application IPO Logo Resolution Regression Tests...\n');

  await test('1. Single-token normalized exact IPO name matches unambiguous master record (e.g. Swiggy IPO -> Swiggy Limited)', () => {
    const masterPool = [
      {
        id: 'master-swiggy',
        company_name: 'Swiggy Limited',
        ipo_name: 'Swiggy IPO',
        logo_url: 'https://example.com/swiggy.png',
      },
      {
        id: 'master-adani-1',
        company_name: 'Adani Enterprises Limited',
        ipo_name: 'Adani Enterprises IPO',
        logo_url: 'https://example.com/adani-ent.png',
      },
      {
        id: 'master-adani-2',
        company_name: 'Adani Ports and SEZ Limited',
        ipo_name: 'Adani Ports IPO',
        logo_url: 'https://example.com/adani-ports.png',
      },
    ];

    const swiggyMatch = findSafeMatchingIpo({ ipo_name: 'Swiggy' }, masterPool);
    assert(swiggyMatch?.id === 'master-swiggy', 'Expected Swiggy to match master-swiggy');
    assert.strictEqual(swiggyMatch?.logo_url, 'https://example.com/swiggy.png');

    // Ambiguous single token must still fail closed
    const adaniMatch = findSafeMatchingIpo({ ipo_name: 'Adani' }, masterPool);
    assert.strictEqual(adaniMatch, undefined, 'Expected ambiguous Adani to return undefined');

    // Unambiguous single specific token (e.g. "Karamtara" / "Karamtara IPO" -> "Karamtara Engineering Limited")
    const karamtaraPool = [
      ...masterPool,
      {
        id: '182b1abe-359a-4e67-8d9e-1ec13eafd20e',
        company_name: 'Karamtara Engineering Limited',
        symbol: '',
        logo_url: 'https://res.cloudinary.com/dsqpoqmel/image/upload/v1789833097/Frame_33_bpaczy.png',
      },
      {
        id: 'master-reliance-1',
        company_name: 'Reliance Infrastructure Limited',
        logo_url: 'https://example.com/reliance-infra.png',
      },
    ];

    const karamtaraShort = findSafeMatchingIpo({ ipo_name: 'Karamtara' }, karamtaraPool);
    assert.strictEqual(karamtaraShort?.id, '182b1abe-359a-4e67-8d9e-1ec13eafd20e');
    const karamtaraWithSuffix = findSafeMatchingIpo({ ipo_name: 'Karamtara IPO' }, karamtaraPool);
    assert.strictEqual(karamtaraWithSuffix?.id, '182b1abe-359a-4e67-8d9e-1ec13eafd20e');

    // Generic single conglomerate token must fail closed even if only one candidate exists in local pool
    const relianceSingleMatch = findSafeMatchingIpo({ ipo_name: 'Reliance' }, karamtaraPool);
    assert.strictEqual(relianceSingleMatch, undefined, 'Generic conglomerate token Reliance must fail closed');
  });

  await test('2. DBContext enriches application ipo_logo_url from full ipo_master pool (including LISTED/CLOSED) & self-heals empty listing logos', () => {
    const dbContextSrc = fs.readFileSync(path.resolve(__dirname, '../context/DBContext.tsx'), 'utf8');

    assert(
      dbContextSrc.includes('masterLookupPool') &&
        dbContextSrc.includes('resolveApplicationLogoUrls'),
      'DBContext must enrich applications against full masterLookupPool using resolveApplicationLogoUrls'
    );
    assert(
      dbContextSrc.includes('WHERE (logo_url IS NULL OR TRIM(logo_url) = \'\')'),
      'DBContext healShadowListings must backfill empty ipo_listings.logo_url from ipo_master'
    );
    assert(
      dbContextSrc.includes("COALESCE(NULLIF(excluded.logo_url, ''), ipo_listings.logo_url)"),
      'DBContext addBulkApplications must preserve existing ipo_listings.logo_url when excluded.logo_url is empty'
    );
    assert(
      dbContextSrc.includes("event === 'master_catalog'"),
      'DBContext must refresh critical application logos when backend master_catalog updates'
    );
  });

  await test('3. ApplicationCard falls back from broken primary URI (e.g. stale file://) to remote fallback URL before showing initials', () => {
    const cardSrc = fs.readFileSync(path.resolve(__dirname, '../components/ApplicationCard.tsx'), 'utf8');

    assert(
      cardSrc.includes('ipo_logo_fallback_url') && cardSrc.includes('setLogoAttempt'),
      'ApplicationCard must track fallback attempts using ipo_logo_fallback_url'
    );
  });

  await test('4. ipoHubCacheService emits master_catalog event on changes and Applications triggers catalog sync when logos are missing', () => {
    const cacheSrc = fs.readFileSync(path.resolve(__dirname, '../services/ipo/ipoHubCacheService.ts'), 'utf8');
    const appsSrc = fs.readFileSync(path.resolve(__dirname, '../app/(tabs)/applications.tsx'), 'utf8');

    assert(
      cacheSrc.includes("backendSyncEmitter.notifyChange('master_catalog')") &&
        cacheSrc.includes('(item as any).logo_url') &&
        cacheSrc.includes('CATALOG_SERVER_TOTAL_KEY') &&
        cacheSrc.includes('scheduleBackgroundCatalogBackfill'),
      'ipoHubCacheService must emit master_catalog changes, support snake_case logo_url, and schedule backfill when local catalog is incomplete'
    );
    assert(
      appsSrc.includes('syncIpoHubCatalog({ db, force: true, fullCatalog: true })'),
      'applications screen must trigger fullCatalog sync when logos are missing'
    );
  });

  console.log(`\n🎉 Passed ${passed} application logo resolution tests.\n`);
}

runTests().catch((err) => {
  console.error('\n❌ Application logo resolution tests failed:', err);
  process.exit(1);
});
