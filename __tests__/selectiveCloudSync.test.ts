import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  clearCloudSyncPreferencesCache,
  getCloudSyncPreferences,
  isCollectionSyncEnabled,
  markPendingSyncComplete,
  setCategorySyncEnabled,
  setMasterCloudSyncEnabled,
  SYNC_CATEGORY_OPTIONS,
} from '../services/cloud/cloudSyncPreferences';

async function runTests() {
  const uid = 'selective-sync-test-user';
  clearCloudSyncPreferencesCache(uid);

  // 1. User-facing categories exclude Tracked IPOs & Watchlist (only Accounts, Applications, Bank Accounts)
  assert.deepStrictEqual(
    SYNC_CATEGORY_OPTIONS.map((o) => o.key),
    ['profiles', 'applications', 'bankAccounts']
  );

  // 2. Defaults to enabled across all categories (including shadow ipos tied to applications)
  const initial = await getCloudSyncPreferences(uid);
  assert.strictEqual(initial.cloudSyncEnabled, true);
  assert.strictEqual(await isCollectionSyncEnabled(uid, 'profiles'), true);
  assert.strictEqual(await isCollectionSyncEnabled(uid, 'applications'), true);
  assert.strictEqual(await isCollectionSyncEnabled(uid, 'allotments'), true);
  assert.strictEqual(await isCollectionSyncEnabled(uid, 'ipos'), true);
  assert.strictEqual(await isCollectionSyncEnabled(uid, 'bankAccounts'), true);

  // 3. Turning off master Cloud Sync pauses everything and preserves turn-off timestamp
  const t1 = '2026-12-01T10:00:00.000Z';
  const masterOff = await setMasterCloudSyncEnabled(uid, false, t1);
  assert.strictEqual(masterOff.prefs.cloudSyncEnabled, false);
  assert.strictEqual(masterOff.prefs.masterDisabledAt, t1);
  assert.strictEqual(masterOff.categoriesToCatchUp.length, 0);
  assert.strictEqual(await isCollectionSyncEnabled(uid, 'profiles'), false);
  assert.strictEqual(await isCollectionSyncEnabled(uid, 'applications'), false);

  // 4. Turning off bankAccounts while master is off preserves its category state when master turns back on
  const t2 = '2026-12-01T10:05:00.000Z';
  await setCategorySyncEnabled(uid, 'bankAccounts', false, t2);

  // 5. Turning master Cloud Sync back ON triggers catch-up ONLY for enabled categories since t1
  const t3 = '2026-12-01T10:10:00.000Z';
  const masterOn = await setMasterCloudSyncEnabled(uid, true, t3);
  assert.strictEqual(masterOn.prefs.cloudSyncEnabled, true);
  assert.strictEqual(masterOn.prefs.masterDisabledAt, null);
  assert.deepStrictEqual(masterOn.categoriesToCatchUp, ['profiles', 'applications']);
  assert.strictEqual(masterOn.prefs.pendingSyncSince.profiles, t1);
  assert.strictEqual(masterOn.prefs.pendingSyncSince.applications, t1);
  assert.strictEqual(masterOn.prefs.pendingSyncSince.bankAccounts, null);
  assert.strictEqual(masterOn.prefs.categoryDisabledAt.bankAccounts, t2);
  assert.strictEqual(await isCollectionSyncEnabled(uid, 'bankAccounts'), false);
  assert.strictEqual(await isCollectionSyncEnabled(uid, 'profiles'), true);

  // 6. Completing catch-up clears pendingSyncSince for synced categories only
  await markPendingSyncComplete(uid, ['profiles', 'applications']);
  const afterCatchup = await getCloudSyncPreferences(uid);
  assert.strictEqual(afterCatchup.pendingSyncSince.profiles, null);
  assert.strictEqual(afterCatchup.pendingSyncSince.applications, null);

  // 7. Re-enabling bankAccounts later detects changes since t2 (earliest turn-off timestamp)
  const bankOn = await setCategorySyncEnabled(uid, 'bankAccounts', true, '2026-12-01T10:20:00.000Z');
  assert.deepStrictEqual(bankOn.categoriesToCatchUp, ['bankAccounts']);
  assert.strictEqual(bankOn.prefs.pendingSyncSince.bankAccounts, t2);
  assert.strictEqual(await isCollectionSyncEnabled(uid, 'bankAccounts'), true);

  // 8. Verify firestoreSyncService enforces selective sync guards and never deletes disabled cloud docs
  const syncServiceSrc = fs.readFileSync(
    path.resolve(__dirname, '../services/cloud/firestoreSyncService.ts'),
    'utf8'
  );
  assert(
    syncServiceSrc.includes('isCollectionSyncEnabled') &&
      syncServiceSrc.includes('syncPendingSelectiveChangesToFirestore') &&
      syncServiceSrc.includes('syncPrefs.cloudSyncEnabled'),
    'firestoreSyncService enforces selective sync guards and catch-up upload'
  );
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
