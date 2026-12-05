import {
  ApplicationSyncService,
  isCanonicalBackendIpoId,
  normalizeApplicationsForSync,
} from '../services/allotment/ApplicationSyncService';
import { firebaseAuth } from '../services/auth/firebaseConfig';

let passCount = 0;

function assert(condition: boolean, testName: string, detail: string) {
  if (condition) {
    console.log(`✓ PASS: [${testName}] ${detail}`);
    passCount++;
  } else {
    console.error(`❌ FAIL: [${testName}] ${detail}`);
    throw new Error(`Test failed: [${testName}] ${detail}`);
  }
}

async function runApplicationSyncTests() {
  console.log('==================================================');
  console.log('RUNNING APPLICATION SYNC SERVICE TEST SUITE');
  console.log('==================================================');

  const uuid1 = '11111111-2222-4333-8444-555555555555';
  const uuid2 = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';

  // Test 1: UUID validator & normalization logic
  assert(isCanonicalBackendIpoId(uuid1) === true, 'Test 1a', 'Valid UUID accepted');
  assert(
    isCanonicalBackendIpoId('custom-local-ipo') === false,
    'Test 1b',
    'Non-UUID local ID rejected',
  );

  const normalized = normalizeApplicationsForSync([
    { canonical_ipo_id: uuid1, status: 'Cancelled', deleted_at: null },
    { canonical_ipo_id: uuid1, status: 'Applied', deleted_at: null },
    { canonical_ipo_id: uuid2, status: 'Cancelled', deleted_at: null },
    { canonical_ipo_id: 'manual-123', status: 'Applied', deleted_at: null },
  ]);
  assert(normalized.length === 2, 'Test 1c', 'Non-UUID rows excluded during normalization');
  assert(
    normalized[0].ipoId === uuid1 && normalized[0].status === 'APPLIED',
    'Test 1d',
    'Active application wins over sibling cancelled row for same IPO',
  );
  assert(
    normalized[1].ipoId === uuid2.toLowerCase() && normalized[1].status === 'WITHDRAWN',
    'Test 1e',
    'Cancelled-only IPO maps cleanly to WITHDRAWN with lowercased UUID',
  );

  const originalFetch = global.fetch;
  let fetchCalls = 0;
  let capturedUrl = '';
  let capturedMethod = '';
  let capturedHeaders: Record<string, string> = {};
  let capturedBody: any = null;

  (firebaseAuth as any).currentUser = {
    uid: 'firebase-user-app-sync',
    getIdToken: async () => 'test-app-sync-token',
  };

  global.fetch = async (url: any, options: any) => {
    fetchCalls++;
    capturedUrl = String(url);
    capturedMethod = options?.method || 'GET';
    capturedHeaders = options?.headers || {};
    capturedBody = options?.body ? JSON.parse(options.body) : null;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: {
          syncedCount: capturedBody?.applications?.length || 0,
          skippedCount: 0,
        },
      }),
    } as Response;
  };

  try {
    const service = new ApplicationSyncService('http://localhost:3000');

    // Test 2: Authenticated POST sync & deduping
    const res1 = await service.syncApplications(
      [{ ipoId: uuid1, status: 'APPLIED' }],
      { uidScope: 'user-1' },
    );
    assert(res1.ok === true && res1.syncedCount === 1, 'Test 2a', 'First sync hits backend cleanly');
    assert(
      capturedUrl.endsWith('/api/v1/user/applications/sync') && capturedMethod === 'POST',
      'Test 2b',
      'Calls POST /api/v1/user/applications/sync',
    );
    assert(
      capturedHeaders.Authorization === 'Bearer test-app-sync-token' &&
        capturedHeaders['x-user-id'] === undefined,
      'Test 2c',
      'Attaches Bearer token and omits x-user-id header',
    );

    const callsBeforeDedupe = fetchCalls;
    const res2 = await service.syncApplications(
      [{ ipoId: uuid1, status: 'APPLIED' }],
      { uidScope: 'user-1' },
    );
    assert(
      res2.dedupedNoOp === true && fetchCalls === callsBeforeDedupe,
      'Test 2d',
      'Unchanged snapshot dedupes repeated sync cleanly',
    );

    // Test 3: Guest mode skips backend without poisoning snapshot cache
    (firebaseAuth as any).currentUser = null;
    const callsBeforeGuest = fetchCalls;
    const guestRes = await service.syncApplications(
      [{ ipoId: uuid2, status: 'APPLIED' }],
      { uidScope: 'guest-scope' },
    );
    assert(
      guestRes.ok === true && guestRes.skippedGuest === true && fetchCalls === callsBeforeGuest,
      'Test 3a',
      'Guest mode skips HTTP sync safely',
    );

    // Signing in afterwards should actually send that snapshot instead of deduping
    (firebaseAuth as any).currentUser = {
      uid: 'firebase-user-app-sync',
      getIdToken: async () => 'test-app-sync-token',
    };
    const afterGuestSignIn = await service.syncApplications(
      [{ ipoId: uuid2, status: 'APPLIED' }],
      { uidScope: 'guest-scope' },
    );
    assert(
      afterGuestSignIn.ok === true &&
        afterGuestSignIn.skippedGuest !== true &&
        fetchCalls === callsBeforeGuest + 1,
      'Test 3b',
      'Guest skip does not poison snapshot cache after sign-in',
    );

    // Test 4: Network failure is non-blocking and retries next call
    global.fetch = async () => {
      fetchCalls++;
      throw new Error('Network offline');
    };
    const callsBeforeFailure = fetchCalls;
    const failRes = await service.syncApplications(
      [{ ipoId: uuid1, status: 'WITHDRAWN' }],
      { uidScope: 'user-err' },
    );
    assert(
      failRes.ok === false && fetchCalls === callsBeforeFailure + 1,
      'Test 4a',
      'Network error returns ok=false without throwing',
    );

    global.fetch = async (url: any, options: any) => {
      fetchCalls++;
      capturedUrl = String(url);
      capturedMethod = options?.method || 'GET';
      capturedBody = options?.body ? JSON.parse(options.body) : null;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { syncedCount: 1, skippedCount: 0 },
        }),
      } as Response;
    };

    // Test 5: syncApplicationsFromDb resolves SQLite rows and syncs canonical UUIDs
    let queriedSql = '';
    let queriedParams: any[] = [];
    const mockDb: any = {
      getAllAsync: async (sql: string, params: any[]) => {
        queriedSql = sql;
        queriedParams = params;
        return [
          { canonical_ipo_id: uuid1, status: 'Allotted', deleted_at: null },
          { canonical_ipo_id: 'non-uuid-legacy', status: 'Applied', deleted_at: null },
        ];
      },
    };

    const dbRes = await service.syncApplicationsFromDb(mockDb, 'owner-uid-1', { force: true });
    assert(
      dbRes.ok === true && dbRes.syncedCount === 1,
      'Test 5a',
      'syncApplicationsFromDb syncs canonical UUIDs from SQLite rows',
    );
    assert(
      queriedSql.includes('COALESCE(NULLIF(i.backend_ipo_id') &&
        queriedParams.length === 1 &&
        queriedParams[0] === 'owner-uid-1',
      'Test 5b',
      'Uses COALESCE(backend_ipo_id, m.id, a.ipo_id) and ownerUid filter',
    );

    // Test 6: removeApplicationByIpoId sends DELETE
    const delOk = await service.removeApplicationByIpoId(uuid1, 'owner-uid-1');
    assert(
      delOk === true &&
        capturedMethod === 'DELETE' &&
        capturedUrl.endsWith(`/api/v1/user/applications/${uuid1}`),
      'Test 6',
      'removeApplicationByIpoId sends DELETE to canonical backend route',
    );
  } finally {
    global.fetch = originalFetch;
    (firebaseAuth as any).currentUser = null;
  }

  console.log('==================================================');
  console.log(`ALL APPLICATION SYNC TESTS PASSED (${passCount}/${passCount})`);
  console.log('==================================================');
}

runApplicationSyncTests().catch((err) => {
  console.error('ApplicationSyncService test suite failed:', err);
  process.exit(1);
});
