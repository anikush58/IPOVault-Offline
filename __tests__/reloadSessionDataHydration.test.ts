import * as fs from 'fs';
import * as path from 'path';

let passed = 0;
let failed = 0;

function assert(cond: boolean, msg: string) {
  if (cond) {
    console.log(`✓ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`✗ FAIL: ${msg}`);
    failed++;
  }
}

async function run() {
  console.log('\n===============================================================');
  console.log('RELOAD SESSION & SQLITE HYDRATION REGRESSION TESTS');
  console.log('===============================================================\n');

  const dbContextSrc = fs.readFileSync(
    path.resolve(__dirname, '../context/DBContext.tsx'),
    'utf8'
  );
  const dashboardSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/(tabs)/index.tsx'),
    'utf8'
  );

  // 1. Structural guards in DBContext.tsx
  assert(
    dbContextSrc.includes('isLoading: isAuthLoading') &&
      dbContextSrc.includes('if (isAuthLoading)'),
    'DBContext waits for Firebase Auth restoration (isAuthLoading === false) before initial SQLite query'
  );

  assert(
    dbContextSrc.includes('inFlightRefreshUidRef') &&
      dbContextSrc.includes('inFlightRefreshUidRef.current === requestedUid'),
    'DBContext tracks inFlightRefreshUidRef so an in-flight guest refresh is never reused for a signed-in UID'
  );

  assert(
    dbContextSrc.includes('if (currentUid !== latestUid)') &&
      dbContextSrc.includes('authUserRef.current?.uid'),
    'refreshCritical and refreshSecondary abort before committing stale-UID results'
  );

  // 2. Dashboard hydrates cached IPO Hub data immediately on mount/reload
  assert(
    dashboardSrc.includes('useEffect(() => {\n    loadIpoHubData().catch(() => {});'),
    'Dashboard triggers immediate cache hydration on mount without waiting for focus settle timers'
  );

  // 3. Behavioral simulation of UID transition while a null-UID refresh is in-flight
  let activeUid: string | null = null;
  let inFlight: Promise<void> | null = null;
  let inFlightUid: string | null | undefined = undefined;
  let committedData: string[] = [];

  const mockRowsByUid: Record<string, string[]> = {
    '': [],
    'user-123': ['App-1', 'App-2'],
  };

  async function simulatedRefresh(): Promise<void> {
    const requestedUid = activeUid;
    if (inFlight) {
      if (inFlightUid === requestedUid) {
        return inFlight;
      }
      await inFlight.catch(() => {});
      return simulatedRefresh();
    }

    const p = (async () => {
      try {
        const queryUid = activeUid;
        await new Promise((r) => setTimeout(r, 20));
        const rows = mockRowsByUid[queryUid ?? ''] || [];
        if (queryUid !== activeUid) return;
        committedData = rows;
      } finally {
        inFlight = null;
        inFlightUid = undefined;
      }
    })();

    inFlightUid = requestedUid;
    inFlight = p;
    return p;
  }

  // Trigger initial refresh while auth is null, then resolve auth mid-flight
  const firstCall = simulatedRefresh();
  await new Promise((r) => setTimeout(r, 5));
  activeUid = 'user-123';
  const secondCall = simulatedRefresh();
  await Promise.all([firstCall, secondCall]);

  assert(
    committedData.length === 2 && committedData[0] === 'App-1',
    'Behavioral simulation: resolving activeUid mid-flight triggers a follow-up refresh and commits user-123 rows'
  );

  if (failed > 0) {
    process.exit(1);
  }
  console.log(`\nPASSED: ${passed}/${passed} assertions\n`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
