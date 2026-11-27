/**
 * IPOVault Local-First Auto-Backup & Selective Cloud Sync Test Suite
 *
 * Covers:
 * 1. Rolling 5-snapshot retention and snapshot pruning order (oldest pruned first, corrupt files rejected without losing valid backups)
 * 2. Strict payload sanitizer stripping PAN, demat ID, bank, and UPI fields whenever syncConfidentialPii === false
 * 3. Soft-delete (deletedAt) tombstone precedence during bidirectional sync conflict resolution
 */

import {
  createLocalSnapshot,
  enforceRollingRetention,
  exportBackupRecoveryKey,
  importBackupRecoveryKey,
  listLocalSnapshots,
  restoreFromLocalSnapshot,
  setSafBackupDirectoryUri,
  MAX_LOCAL_SNAPSHOTS,
  type BackupFsAdapter,
  type BackupSafAdapter,
  type BackupSecureStoreAdapter,
  type BackupStorageAdapter,
} from '../services/cloud/localBackupService';
import {
  base64ToBytes,
  bytesToBase64,
  isEncryptedBackupEnvelope,
  openBackupBytes,
  sealBackupBytes,
} from '../utils/aesGcm';
import {
  sanitizeExportPayloadForCloud,
  sanitizeUserProfileForCloud,
  sanitizeApplicationForCloud,
  sanitizeBankForCloud,
  resolveRecordConflict,
  mergeSyncCollections,
  DEFAULT_SYNC_PREFERENCES,
  type SyncPreferences,
  type SyncTimestampedRecord,
} from '../services/cloud/selectiveSyncService';

(process.env as Record<string, string | undefined>).NODE_ENV = 'test';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

// ── In-Memory FS & Storage Mocks for Deterministic Snapshot Testing ───────────

const VALID_SQLITE_HEADER_B64 = 'U1FMaXRlIGZvcm1hdCAzAA==';

function createMemoryFs(initialFiles: Record<string, { size: number; contentB64?: string }> = {}): BackupFsAdapter & {
  files: Map<string, { size: number; contentB64: string; mtime: number }>;
} {
  const files = new Map<string, { size: number; contentB64: string; mtime: number }>();
  const dirs = new Set<string>(['/doc/SQLite/']);
  for (const [k, v] of Object.entries(initialFiles)) {
    files.set(k, { size: v.size, contentB64: v.contentB64 ?? VALID_SQLITE_HEADER_B64, mtime: Date.now() });
  }

  return {
    files,
    documentDirectory: '/doc/',
    async getInfoAsync(uri: string) {
      if (dirs.has(uri) || dirs.has(uri.endsWith('/') ? uri : `${uri}/`)) {
        return { exists: true, isDirectory: true, size: 0 };
      }
      const f = files.get(uri);
      if (!f) return { exists: false };
      return { exists: true, size: f.size, isDirectory: false, modificationTime: f.mtime / 1000 };
    },
    async makeDirectoryAsync(uri: string) {
      dirs.add(uri.endsWith('/') ? uri : `${uri}/`);
    },
    async readDirectoryAsync(uri: string) {
      const prefix = uri.endsWith('/') ? uri : `${uri}/`;
      const names: string[] = [];
      for (const key of files.keys()) {
        if (key.startsWith(prefix)) {
          const rest = key.slice(prefix.length);
          if (!rest.includes('/')) names.push(rest);
        }
      }
      return names;
    },
    async copyAsync({ from, to }: { from: string; to: string }) {
      const src = files.get(from);
      if (!src) throw new Error(`Source file missing: ${from}`);
      files.set(to, { ...src, mtime: Date.now() });
    },
    async deleteAsync(uri: string) {
      files.delete(uri);
    },
    async readAsStringAsync(uri: string) {
      const f = files.get(uri);
      if (!f) throw new Error(`Missing file: ${uri}`);
      return f.contentB64;
    },
    async writeAsStringAsync(uri: string, contents: string) {
      const byteLen = Math.floor((contents.length * 3) / 4);
      files.set(uri, { size: Math.max(byteLen, 16), contentB64: contents, mtime: Date.now() });
    },
  };
}

function createMemorySecureStore(): BackupSecureStoreAdapter {
  const map = new Map<string, string>();
  return {
    async getItemAsync(key: string) {
      return map.get(key) ?? null;
    },
    async setItemAsync(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function createMemorySaf(): BackupSafAdapter & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    async requestDirectoryPermissionsAsync() {
      return { granted: true, directoryUri: 'content://com.android.externalstorage/tree/backups' };
    },
    async readDirectoryAsync() {
      return Array.from(files.keys());
    },
    async createFileAsync(parentUri: string, fileName: string) {
      return `${parentUri}/${encodeURIComponent(fileName)}`;
    },
    async writeAsStringAsync(fileUri: string, contents: string) {
      files.set(fileUri, contents);
    },
    async readAsStringAsync(fileUri: string) {
      const val = files.get(fileUri);
      if (!val) throw new Error(`Missing SAF file: ${fileUri}`);
      return val;
    },
    async deleteAsync(fileUri: string) {
      files.delete(fileUri);
    },
  };
}

function createMemoryStorage(): BackupStorageAdapter {
  const map = new Map<string, string>();
  return {
    async getItem(key: string) {
      return map.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function createMockDb(fs: ReturnType<typeof createMemoryFs>, options?: { failVacuum?: boolean }) {
  let closed = false;
  return {
    isClosed: () => closed,
    async execAsync(sql: string) {
      if (sql.startsWith('VACUUM INTO')) {
        if (options?.failVacuum) throw new Error('VACUUM INTO unsupported');
        const match = sql.match(/VACUUM INTO '(.+)'/);
        if (match && match[1]) {
          fs.files.set(match[1], { size: 4096, contentB64: VALID_SQLITE_HEADER_B64, mtime: Date.now() });
        }
      }
    },
    async closeAsync() {
      closed = true;
    },
  } as any;
}

async function runTests() {
  console.log('===============================================================');
  console.log('RUNNING LOCAL BACKUP & SELECTIVE SYNC TEST SUITE');
  console.log('===============================================================\n');

  let passed = 0;

  // ── 1. Rolling 5-Snapshot Retention & Pruning Order ──────────────────────────
  {
    const fs = createMemoryFs({
      '/doc/backups/ipovault_backup_1000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_2000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_3000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_4000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_5000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_6000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_7000.db': { size: 2048 },
    });
    await fs.makeDirectoryAsync('/doc/backups/');

    const { kept, deleted } = await enforceRollingRetention(fs, MAX_LOCAL_SNAPSHOTS);
    assert(kept.length === 5, `Expected 5 kept snapshots, got ${kept.length}`);
    assert(deleted.length === 2, `Expected 2 pruned snapshots, got ${deleted.length}`);

    // Verify newest 5 are retained in descending order (7000, 6000, 5000, 4000, 3000)
    assert(kept.map((k) => k.timestamp).join(',') === '7000,6000,5000,4000,3000', 'Newest 5 snapshots retained in order');
    assert(
      !fs.files.has('/doc/backups/ipovault_backup_1000.db') && !fs.files.has('/doc/backups/ipovault_backup_2000.db'),
      'Oldest snapshots (1000, 2000) were pruned'
    );
    console.log('✓ PASS: [1.1] Rolling 5-snapshot retention keeps latest 5 and prunes oldest first');
    passed++;
  }

  // ── 1.2 Corrupt snapshot is rejected without pruning valid older snapshots ───
  {
    const fs = createMemoryFs({
      '/doc/backups/ipovault_backup_1000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_2000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_3000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_4000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_5000.db': { size: 2048 },
      '/doc/backups/ipovault_backup_9000.db': { size: 1024, contentB64: 'CORRUPT_HEADER==' },
    });
    await fs.makeDirectoryAsync('/doc/backups/');

    const { kept } = await enforceRollingRetention(fs, 5);
    assert(kept.length === 5, 'Valid 5 older snapshots remain intact when newest file is corrupt');
    assert(!fs.files.has('/doc/backups/ipovault_backup_9000.db'), 'Corrupt snapshot was discarded');
    assert(fs.files.has('/doc/backups/ipovault_backup_1000.db'), 'Oldest valid snapshot preserved when corrupt file discarded');
    console.log('✓ PASS: [1.2] Corrupt snapshot discarded without losing valid older backups');
    passed++;
  }

  // ── 1.3 Snapshot creation, binary copy fallback & pre-restore safety snapshot ─
  {
    const fs = createMemoryFs({
      '/doc/SQLite/ipo_tracker.db': { size: 8192 },
    });
    const storage = createMemoryStorage();
    const secureStore = createMemorySecureStore();
    const db = createMockDb(fs, { failVacuum: true });

    const snapRes = await createLocalSnapshot(db, 'manual', { fs, storage, secureStore });
    assert(snapRes.success && Boolean(snapRes.fileUri), `Encrypted binary copy fallback snapshot succeeded (err: ${snapRes.error})`);
    assert(snapRes.fileName!.endsWith('.ipovaultbak'), 'Snapshot uses .ipovaultbak extension');

    const list = await listLocalSnapshots({ fs });
    assert(list.length === 1 && list[0].isEncrypted, 'One encrypted snapshot listed');

    let reloaded = false;
    const restoreRes = await restoreFromLocalSnapshot(db, list[0].fileUri, {
      fs,
      storage,
      secureStore,
      reloadDatabase: () => {
        reloaded = true;
      },
    });
    assert(restoreRes.success, 'Restore from encrypted local snapshot succeeded');
    assert(Boolean(restoreRes.preRestoreUri) && fs.files.has(restoreRes.preRestoreUri!), 'Pre-restore safety snapshot created');
    assert(db.isClosed(), 'Active DB closed cleanly before file replacement');
    assert(reloaded, 'Database reload callback triggered after restore');
    console.log('✓ PASS: [1.3] Encrypted snapshot + pre-restore safety snapshot + clean DB replacement');
    passed++;
  }

  // ── 1.4 AES-256-GCM Cipher Cross-Verification, Recovery Key & SAF Mirroring ─
  {
    const nodeCrypto = require('crypto');
    const key = new Uint8Array(nodeCrypto.randomBytes(32));
    const iv = new Uint8Array(nodeCrypto.randomBytes(12));
    const sqliteSample = new Uint8Array(128);
    const header = 'SQLite format 3\0';
    for (let i = 0; i < header.length; i++) sqliteSample[i] = header.charCodeAt(i);
    sqliteSample.set(new Uint8Array(nodeCrypto.randomBytes(112)), 16);

    const sealed = sealBackupBytes(sqliteSample, key, iv);
    assert(isEncryptedBackupEnvelope(sealed), 'Sealed bytes carry IPOVBAK1 envelope');

    // Cross-verify against Node native OpenSSL AES-256-GCM
    const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(iv));
    decipher.setAuthTag(Buffer.from(sealed.slice(8 + 12, 8 + 12 + 16)));
    const decryptedByNode = Buffer.concat([
      decipher.update(Buffer.from(sealed.slice(8 + 12 + 16))),
      decipher.final(),
    ]);
    assert(Buffer.compare(decryptedByNode, Buffer.from(sqliteSample)) === 0, 'Pure-TS AES-256-GCM matches Node OpenSSL byte-for-byte');

    // Tamper check must throw
    const tampered = new Uint8Array(sealed);
    tampered[tampered.length - 1] ^= 0xff;
    let tamperThrew = false;
    try {
      openBackupBytes(tampered, key);
    } catch {
      tamperThrew = true;
    }
    assert(tamperThrew, 'Tampered .ipovaultbak payload fails GCM authentication');

    // Recovery key export on Device A -> restore on Device B (new empty Keystore) + SAF rolling 5 cap
    const fsA = createMemoryFs({ '/doc/SQLite/ipo_tracker.db': { size: 8192 } });
    const storageA = createMemoryStorage();
    const secureStoreA = createMemorySecureStore();
    const safA = createMemorySaf();
    await setSafBackupDirectoryUri('content://com.android.externalstorage/tree/backups', storageA);
    const dbA = createMockDb(fsA);

    for (let i = 0; i < 6; i++) {
      await createLocalSnapshot(dbA, 'mutation', {
        fs: fsA,
        storage: storageA,
        secureStore: secureStoreA,
        saf: safA,
        skipHeaderCheck: true,
      });
      await new Promise((r) => setTimeout(r, 2));
    }
    assert(safA.files.size === 5, `SAF external folder enforces rolling 5-file cap (got ${safA.files.size})`);

    const exportedKey = await exportBackupRecoveryKey({ secureStore: secureStoreA });
    const latestSnapUri = Array.from(safA.files.keys()).sort().pop()!;
    const latestSafB64 = await safA.readAsStringAsync(latestSnapUri);

    // Simulate brand-new Device B with wiped Keystore
    const fsB = createMemoryFs({
      '/doc/SQLite/ipo_tracker.db': { size: 1024 },
      '/doc/picked_external.ipovaultbak': {
        size: base64ToBytes(latestSafB64).length,
        contentB64: latestSafB64,
      },
    });
    const storageB = createMemoryStorage();
    const secureStoreB = createMemorySecureStore();
    const dbB = createMockDb(fsB, { failVacuum: true });

    // Without recovery key, Device B fails to decrypt with a human-readable message
    const failRestore = await restoreFromLocalSnapshot(dbB, '/doc/picked_external.ipovaultbak', {
      fs: fsB,
      storage: storageB,
      secureStore: secureStoreB,
    });
    assert(!failRestore.success, 'New device cannot decrypt external .ipovaultbak without recovery key');
    assert(
      Boolean(failRestore.error?.includes('Backup Recovery Key')),
      `Expected human-readable recovery key error, got: ${failRestore.error}`
    );

    // With imported recovery key, Device B decrypts & restores cleanly
    await importBackupRecoveryKey(exportedKey, { secureStore: secureStoreB });
    const okRestore = await restoreFromLocalSnapshot(dbB, '/doc/picked_external.ipovaultbak', {
      fs: fsB,
      storage: storageB,
      secureStore: secureStoreB,
      recoveryKey: exportedKey,
    });
    assert(okRestore.success, 'New device restores encrypted SAF .ipovaultbak using exported recovery key');
    console.log('✓ PASS: [1.4] AES-256-GCM OpenSSL parity, SAF 5-file cap & cross-device recovery key restore');
    passed++;
  }

  // ── 2. Strict Payload Sanitizer Boundary ─────────────────────────────────────
  {
    const sensitiveUser = {
      id: 'user-1',
      name: 'Rohan Sharma',
      pan_number: 'ABCDE1234F',
      client_id: '1208160012345678',
      upi_id: 'rohan@okhdfcbank',
      tpin: '998877',
      upi_app: 'GPay',
      bank_name: 'HDFC Bank',
      broker: 'Zerodha',
      default_amount_blocked: 15000,
      avatar_url: 'https://example.com/a.png',
    };

    const sensitiveApp = {
      id: 'app-1',
      user_id: 'user-1',
      ipo_id: 'ipo-1',
      status: 'Applied',
      category: 'RETAIL',
      bank_name: 'HDFC Bank',
      upi_app: 'GPay',
      broker_account_id: 'ZRD-9911',
      pan_number: 'ABCDE1234F',
    };

    const sensitiveBank = {
      id: 'bank-1',
      bank_name: 'HDFC Bank',
      balance: 250000,
      upi_app: 'GPay',
    };

    // Case A: Default preferences (syncTrackedIpos=true, syncAccountLabelsOnly=false, syncConfidentialPii=false)
    const defaultPrefs: SyncPreferences = { ...DEFAULT_SYNC_PREFERENCES };
    const payloadDefault = sanitizeExportPayloadForCloud(
      {
        version: 1,
        users: [sensitiveUser],
        ipos: [{ id: 'ipo-1', ipo_name: 'Acme Tech', symbol: 'ACME' }],
        applications: [sensitiveApp],
        banks: [sensitiveBank],
        deleted_banks: [{ id: 'bank-del-1' }],
        allotments: [{ id: 'alt-1', application_id: 'app-1', user_id: 'user-1', ipo_id: 'ipo-1', allotment_status: 'ALLOTTED' }],
      },
      defaultPrefs
    );

    const serializedDefault = JSON.stringify(payloadDefault);
    assert(!serializedDefault.includes('ABCDE1234F'), 'PAN string NEVER appears in outbound payload when syncConfidentialPii=false');
    assert(!serializedDefault.includes('1208160012345678'), 'Demat client_id NEVER appears in outbound payload');
    assert(!serializedDefault.includes('rohan@okhdfcbank'), 'UPI ID NEVER appears in outbound payload');
    assert(!serializedDefault.includes('998877'), 'TPIN NEVER appears in outbound payload');
    assert(!serializedDefault.includes('HDFC Bank'), 'Bank name NEVER appears in outbound payload');
    assert((payloadDefault.users || []).length === 0, 'Users omitted when syncAccountLabelsOnly=false');
    assert((payloadDefault.banks || []).length === 0, 'Banks omitted when syncConfidentialPii=false');
    assert((payloadDefault.deleted_banks || []).length === 0, 'Deleted banks omitted when syncConfidentialPii=false');
    assert((payloadDefault.applications || []).length === 1, 'Tracked IPO application status synced');
    console.log('✓ PASS: [2.1] Default selective sync strips all PAN/demat/bank/UPI strings from Firestore payload');
    passed++;

    // Case B: syncAccountLabelsOnly=true, syncConfidentialPii=false
    const labelsPrefs: SyncPreferences = {
      ...DEFAULT_SYNC_PREFERENCES,
      syncAccountLabelsOnly: true,
      syncConfidentialPii: false,
    };
    const sanitizedProfile = sanitizeUserProfileForCloud(sensitiveUser, labelsPrefs)!;
    const serializedProfile = JSON.stringify(sanitizedProfile);
    assert(sanitizedProfile.name === 'Rohan Sharma', 'Nickname/display name preserved in label-only mode');
    assert(!serializedProfile.includes('ABCDE1234F'), 'PAN stripped in label-only mode');
    assert(!('pan_number' in sanitizedProfile), 'pan_number key omitted in label-only mode');
    assert(!('client_id' in sanitizedProfile), 'client_id key omitted in label-only mode');
    assert(!('upi_id' in sanitizedProfile), 'upi_id key omitted in label-only mode');
    assert(!('tpin' in sanitizedProfile), 'tpin key omitted in label-only mode');
    assert(sanitizeBankForCloud(sensitiveBank, labelsPrefs) === null, 'Banks still blocked when syncConfidentialPii=false');
    assert(!('bank_name' in (sanitizeApplicationForCloud(sensitiveApp, labelsPrefs) || {})), 'Application bank_name stripped');
    console.log('✓ PASS: [2.2] Account-labels-only mode syncs display name while stripping all PII keys');
    passed++;

    // Case C: Explicit opt-in syncConfidentialPii=true
    const fullPiiPrefs: SyncPreferences = {
      ...DEFAULT_SYNC_PREFERENCES,
      syncAccountLabelsOnly: true,
      syncConfidentialPii: true,
    };
    const fullProfile = sanitizeUserProfileForCloud(sensitiveUser, fullPiiPrefs)!;
    assert(fullProfile.pan_number === 'ABCDE1234F', 'PAN included only when syncConfidentialPii=true');
    assert(sanitizeBankForCloud(sensitiveBank, fullPiiPrefs) !== null, 'Banks included when syncConfidentialPii=true');
    console.log('✓ PASS: [2.3] Explicit opt-in syncConfidentialPii=true permits full multi-device restore');
    passed++;
  }

  // ── 3. Soft-Delete (deletedAt) Tombstone Precedence ──────────────────────────
  {
    // 3.1 Remote tombstone beats older local active row (never resurrects deleted row)
    const localActive: SyncTimestampedRecord = { id: 'app-1', status: 'Applied', updatedAt: 1000, deletedAt: null };
    const remoteTombstone: SyncTimestampedRecord = { id: 'app-1', status: 'Applied', updatedAt: 2000, deletedAt: 2000 };
    const res1 = resolveRecordConflict(localActive, remoteTombstone);
    assert(res1.isDeleted && res1.source === 'remote', 'Remote tombstone beats older local active record');

    // 3.2 Local tombstone beats older remote active row (never resurrects deleted row)
    const localTombstone: SyncTimestampedRecord = { id: 'app-2', status: 'Applied', updatedAt: 3000, deletedAt: 3000 };
    const remoteStaleActive: SyncTimestampedRecord = { id: 'app-2', status: 'Applied', updatedAt: 1500, deletedAt: null };
    const res2 = resolveRecordConflict(localTombstone, remoteStaleActive);
    assert(res2.isDeleted && res2.source === 'local', 'Local tombstone beats older remote active record');

    // 3.3 Equal timestamp tie-breaker prefers tombstone to prevent resurrection
    const localTieActive: SyncTimestampedRecord = { id: 'app-3', status: 'Applied', updatedAt: 5000, deletedAt: null };
    const remoteTieTombstone: SyncTimestampedRecord = { id: 'app-3', status: 'Applied', updatedAt: 5000, deletedAt: 5000 };
    const res3 = resolveRecordConflict(localTieActive, remoteTieTombstone);
    assert(res3.isDeleted, 'Equal timestamp tie-breaker prefers tombstone');

    // 3.4 Bidirectional collection merge partitions active vs tombstones cleanly
    const merged = mergeSyncCollections(
      [localActive, localTombstone],
      [remoteTombstone, remoteStaleActive, { id: 'app-4', status: 'Allotted', updatedAt: 4000, deletedAt: null }]
    );
    assert(merged.active.length === 1 && merged.active[0].id === 'app-4', 'Only non-deleted record remains active');
    assert(merged.tombstones.length === 2, 'Both deleted records stay tombstoned without resurrection');

    console.log('✓ PASS: [3.1] Soft-delete deletedAt tombstone precedence prevents row resurrection');
    passed++;
  }

  console.log('\n===============================================================');
  console.log(`ALL LOCAL BACKUP & SELECTIVE SYNC TESTS PASSED (${passed}/${passed})`);
  console.log('===============================================================');
}

runTests().catch((err) => {
  console.error('\n❌ TEST RUN FAILED:', err);
  process.exit(1);
});
