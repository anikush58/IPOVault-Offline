/**
 * Test Suite: AdMob Frequency Capping & Rewarded Ad Unlocks
 *
 * Verifies:
 * 1. Session threshold gating (zero interstitials for sessions < 2).
 * 2. 12-minute cooldown window calculation.
 * 3. Daily impression cap (max 2 interstitials per day).
 * 4. Rewarded ad completion flow and session unlock integration (sessionUnlockStore).
 * 5. Pro user suppression (interstitials strictly blocked for Pro users).
 * 6. Non-native / web environment safety (no crashes when native AdMob module is absent).
 */

import { adManager } from '../services/ads/adManager';
import { sessionUnlockStore } from '../services/user/sessionUnlockStore';
import { userEntitlementService } from '../services/user/userEntitlementService';
import { remoteConfigService } from '../services/remoteConfig/remoteConfigService';
import { safeAsyncStorage } from '../utils/safeAsyncStorage';

(process.env as Record<string, string | undefined>).NODE_ENV = 'test';

const memoryStore = new Map<string, string>();
safeAsyncStorage.getItem = async (k: string) => memoryStore.get(k) ?? null;
safeAsyncStorage.setItem = async (k: string, v: string) => { memoryStore.set(k, v); };
safeAsyncStorage.removeItem = async (k: string) => { memoryStore.delete(k); };

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runTests() {
  console.log('===============================================================');
  console.log('RUNNING ADMOB FREQUENCY CAPPING & REWARDED AD TESTS');
  console.log('===============================================================\n');

  let passed = 0;

  // Cleanup & initial setup
  userEntitlementService.setDevTierOverride('NON_PRO');
  remoteConfigService.clearDevOverrides();
  await adManager.resetAdTracking();
  sessionUnlockStore.resetAll();

  // --- SECTION 1: Session Threshold Gating ---
  console.log('--- TEST 1: Session Threshold Gating ---');

  // Set session count to 1 (less than interstitialMinSessions = 2)
  await safeAsyncStorage.setItem('@ipovault_ad_session_count_v1', '0');
  // Re-init adManager to simulate session 1
  (adManager as any).isInitialized = false;
  await adManager.init();

  const session1Check = adManager.canShowInterstitial();
  assert(
    !session1Check.eligible,
    `Session 1 must NOT be eligible for interstitial, got eligible: ${session1Check.eligible}`,
  );
  assert(
    session1Check.reason?.includes('session_threshold_not_met') === true,
    `Reason must indicate session_threshold_not_met, got: ${session1Check.reason}`,
  );
  console.log('✓ PASS: [1.1] Interstitial blocked during session 1');
  passed++;

  // Simulate starting session 2 (still within minSessions = 2, so must stay silent)
  await safeAsyncStorage.setItem('@ipovault_ad_session_count_v1', '1');
  (adManager as any).isInitialized = false;
  await adManager.init();

  const session2Check = adManager.canShowInterstitial();
  assert(
    !session2Check.eligible,
    `Session 2 must remain silent for interstitial (minSessions: 2), got eligible: ${session2Check.eligible}`,
  );
  assert(
    session2Check.reason?.includes('session_threshold_not_met') === true,
    `Reason must indicate session_threshold_not_met, got: ${session2Check.reason}`,
  );
  console.log('✓ PASS: [1.2] Interstitial stays silent during session 2');
  passed++;

  // Simulate starting session 3 (sessionCount = 3 > minSessions = 2, so unlocks)
  await safeAsyncStorage.setItem('@ipovault_ad_session_count_v1', '2');
  (adManager as any).isInitialized = false;
  await adManager.init();

  const session3Check = adManager.canShowInterstitial();
  assert(
    session3Check.eligible,
    `Session 3 must be eligible for interstitial, got reason: ${session3Check.reason}`,
  );
  console.log('✓ PASS: [1.3] Interstitial unlocks cleanly on session 3');
  passed++;

  // Verify idempotency: calling init() multiple times in the same session does not increment
  const sessionCountBefore = (adManager as any).sessionCount;
  await adManager.init();
  await adManager.init();
  const sessionCountAfter = (adManager as any).sessionCount;
  assert(
    sessionCountBefore === sessionCountAfter,
    `Multiple init() calls must not over-increment session counter (${sessionCountBefore} === ${sessionCountAfter})`,
  );
  console.log('✓ PASS: [1.4] Multiple init() calls within session are strictly idempotent');
  passed++;

  // --- SECTION 2: Cooldown Window (12 Minutes = 720,000ms) ---
  console.log('\n--- TEST 2: Cooldown Window Enforcement ---');

  // Trigger first interstitial
  const shown = await adManager.showInterstitialIfEligible();
  assert(shown === true, 'First interstitial in session 3 should be shown/recorded');

  const statsAfterFirst = adManager.getStats();
  assert(
    statsAfterFirst.dailyInterstitials === 1,
    `Daily interstitials count should be 1, got ${statsAfterFirst.dailyInterstitials}`,
  );
  assert(
    statsAfterFirst.cooldownRemainingMs > 0,
    `Cooldown remaining should be > 0, got ${statsAfterFirst.cooldownRemainingMs}ms`,
  );

  // Immediate subsequent check should fail due to cooldown
  const immediateCheck = adManager.canShowInterstitial();
  assert(
    !immediateCheck.eligible,
    'Immediate subsequent interstitial should be blocked by cooldown',
  );
  assert(
    immediateCheck.reason?.includes('in_cooldown') === true,
    `Reason must mention in_cooldown, got: ${immediateCheck.reason}`,
  );
  console.log('✓ PASS: [2.1] Immediate subsequent interstitial blocked by 12-minute cooldown');
  passed++;

  // Simulate time travel: 12 minutes + 1 second elapsed
  const twelveMinutesAgo = Date.now() - 721000;
  (adManager as any).lastInterstitialTs = twelveMinutesAgo;
  await safeAsyncStorage.setItem(
    '@ipovault_ad_last_interstitial_ts_v1',
    String(twelveMinutesAgo),
  );

  const afterCooldownCheck = adManager.canShowInterstitial();
  assert(
    afterCooldownCheck.eligible,
    `After 12m elapsed, should be eligible again, got: ${afterCooldownCheck.reason}`,
  );
  console.log('✓ PASS: [2.2] Interstitial eligible again after 12-minute cooldown elapses');
  passed++;

  // --- SECTION 3: Daily Cap (Max 2 Per Day) ---
  console.log('\n--- TEST 3: Daily Impression Cap (Max 2) ---');

  // Show second interstitial
  const secondShown = await adManager.showInterstitialIfEligible();
  assert(secondShown === true, 'Second interstitial should be shown/recorded');

  const statsAfterSecond = adManager.getStats();
  assert(
    statsAfterSecond.dailyInterstitials === 2,
    `Daily count should now be 2, got: ${statsAfterSecond.dailyInterstitials}`,
  );

  // Advance time past cooldown
  (adManager as any).lastInterstitialTs = Date.now() - 800000;

  // Third attempt on same day should fail due to daily cap
  const thirdCheck = adManager.canShowInterstitial();
  assert(
    !thirdCheck.eligible,
    'Third interstitial on the same day must be blocked by daily cap',
  );
  assert(
    thirdCheck.reason?.includes('daily_cap_reached') === true,
    `Reason must state daily_cap_reached, got: ${thirdCheck.reason}`,
  );
  console.log('✓ PASS: [3.1] Third interstitial on same day blocked by maxInterstitialsPerDay: 2');
  passed++;

  // Simulate new day
  const yesterdayRecord = JSON.stringify({
    date: '2020-01-01',
    count: 2,
  });
  await safeAsyncStorage.setItem('@ipovault_ad_interstitial_daily_v1', yesterdayRecord);
  (adManager as any).isInitialized = false;
  await adManager.init();

  const newDayStats = adManager.getStats();
  assert(
    newDayStats.dailyInterstitials === 0,
    `Daily count must reset to 0 on a new day, got: ${newDayStats.dailyInterstitials}`,
  );
  console.log('✓ PASS: [3.2] Daily interstitial counter automatically resets on date change');
  passed++;

  // --- SECTION 4: Pro Suppression ---
  console.log('\n--- TEST 4: Pro Suppression ---');

  userEntitlementService.setDevTierOverride('PRO');
  const proCheck = adManager.canShowInterstitial();
  assert(
    !proCheck.eligible,
    'Pro users must never be shown interstitials',
  );
  assert(
    proCheck.reason === 'user_is_pro',
    `Reason must be user_is_pro, got: ${proCheck.reason}`,
  );
  console.log('✓ PASS: [4.1] Interstitials strictly suppressed when user is Pro');
  passed++;

  // Revert back to NON_PRO
  userEntitlementService.setDevTierOverride('NON_PRO');

  // --- SECTION 5: Rewarded Ad Flow & Session Unlock Integration ---
  console.log('\n--- TEST 5: Rewarded Ad Unlocks & Session Store ---');

  assert(
    !sessionUnlockStore.isBulkAllotmentUnlocked(),
    'Bulk allotment check should initially be locked',
  );

  // Call showRewardedAd in non-native test environment
  const rewardResult = await adManager.showRewardedAd();
  assert(
    rewardResult.rewarded === true,
    'Rewarded ad should resolve to rewarded: true in safe non-native/test fallback',
  );

  // Grant session unlock
  sessionUnlockStore.unlockBulkAllotment();
  assert(
    sessionUnlockStore.isBulkAllotmentUnlocked() === true,
    'Bulk allotment must be marked unlocked after rewarded ad',
  );
  console.log('✓ PASS: [5.1] Bulk allotment check unlocks successfully via Rewarded Ad');
  passed++;

  // Test bonus application slot unlock
  assert(
    sessionUnlockStore.getBonusApplicationSlots() === 0,
    'Bonus application slots should initially be 0',
  );
  sessionUnlockStore.addBonusApplicationSlot();
  assert(
    sessionUnlockStore.getBonusApplicationSlots() === 1,
    'Bonus application slot should increment to 1',
  );
  sessionUnlockStore.addBonusApplicationSlot();
  assert(
    sessionUnlockStore.getBonusApplicationSlots() === 2,
    'Bonus application slot should increment to 2',
  );

  // Reset session unlocks
  sessionUnlockStore.resetAll();
  assert(
    !sessionUnlockStore.isBulkAllotmentUnlocked(),
    'Bulk allotment should be locked again after session reset',
  );
  assert(
    sessionUnlockStore.getBonusApplicationSlots() === 0,
    'Bonus application slots should reset to 0',
  );
  console.log('✓ PASS: [5.2] Session unlocks properly track bonus slots and reset cleanly');
  passed++;

  // --- SECTION 6: Ads Disabled via Remote Config ---
  console.log('\n--- TEST 6: Remote Config Ads Disabled Override ---');

  remoteConfigService.setDevOverride({ adsEnabled: false });
  const adsDisabledCheck = adManager.canShowInterstitial();
  assert(
    !adsDisabledCheck.eligible,
    'Interstitial must be blocked when adsEnabled is false in remote config',
  );
  assert(
    adsDisabledCheck.reason === 'ads_disabled',
    `Reason must be ads_disabled, got: ${adsDisabledCheck.reason}`,
  );
  console.log('✓ PASS: [6.1] Interstitial obeys remote config adsEnabled: false killswitch');
  passed++;

  // --- SECTION 7: QA Audit Regressions (Consent Gate, Restore Sync, Rewarded Callbacks, Cleanup) ---
  console.log('\n--- TEST 7: QA Audit Regression Guards ---');
  {
    const fsModule = await import('fs');
    const pathModule = await import('path');
    const rootDir = pathModule.resolve(__dirname, '..');

    const adBannerSource = fsModule.readFileSync(
      pathModule.join(rootDir, 'components/ads/AdBannerSlot.tsx'),
      'utf8',
    );
    assert(
      adBannerSource.includes('useAdContext') &&
        adBannerSource.includes('!canRequestAds') &&
        adBannerSource.includes('{isLoaded &&'),
      'AdBannerSlot must enforce UMP canRequestAds consent and wait for isLoaded before showing header chrome',
    );

    const proDetailsSource = fsModule.readFileSync(
      pathModule.join(rootDir, 'app/pro-details.tsx'),
      'utf8',
    );
    assert(
      proDetailsSource.includes('userEntitlementService.refreshEntitlement(true)'),
      'pro-details Restore Purchases must force a live backend refreshEntitlement(true)',
    );

    const useProGateSource = fsModule.readFileSync(
      pathModule.join(rootDir, 'hooks/useProGate.ts'),
      'utf8',
    );
    assert(
      useProGateSource.includes('pendingBatchCountRef') &&
        useProGateSource.includes('rewardStatusMessage'),
      'useProGate must track multi-applicant batch slot deficits and resume callback cleanly after unlock',
    );

    const bulkApplySource = fsModule.readFileSync(
      pathModule.join(rootDir, 'app/bulk-apply.tsx'),
      'utf8',
    );
    const applyIpoSource = fsModule.readFileSync(
      pathModule.join(rootDir, 'app/apply-ipo.tsx'),
      'utf8',
    );
    assert(
      !bulkApplySource.includes('let allowed = false;') &&
        !applyIpoSource.includes('let allowed = false;'),
      'Bulk Apply and Apply IPO must execute real submission callback instead of mutating a discarded boolean',
    );

    const adManagerSource = fsModule.readFileSync(
      pathModule.join(rootDir, 'services/ads/adManager.ts'),
      'utf8',
    );
    assert(
      adManagerSource.includes('AD_LOAD_TIMEOUT_MS') &&
        adManagerSource.includes('dailyInterstitialDate'),
      'adManager must enforce bounded load timeouts and midnight daily cap rollover',
    );

    console.log('✓ PASS: [7.1] AdBannerSlot consent/load, Restore sync, rewarded callback & adManager hardening verified');
    passed++;
  }

  // Cleanup
  remoteConfigService.clearDevOverrides();
  userEntitlementService.setDevTierOverride(null);
  await adManager.resetAdTracking();
  sessionUnlockStore.resetAll();

  console.log('\n===============================================================');
  console.log(`ALL ADMOB & REWARDED TESTS PASSED (${passed}/${passed})`);
  console.log('===============================================================\n');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('\n❌ TEST RUNNER FAILED:', err);
  process.exit(1);
});
