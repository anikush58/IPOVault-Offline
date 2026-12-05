import type { SQLiteDatabase } from 'expo-sqlite';
import { ApiClient } from '../api/ApiClient';
import { ENDPOINTS } from '../api/Endpoints';
import { API_BASE_URL } from '../../constants/apiConfig';
import { getAuthHeaders } from '../api/authHeaders';
import { safeGetAllAsync } from '../../utils/sqliteDebug';

export type BackendApplicationSyncStatus = 'APPLIED' | 'WITHDRAWN';

export interface SyncApplicationInput {
  ipoId: string;
  status?: BackendApplicationSyncStatus;
}

export interface LocalApplicationRowForSync {
  canonical_ipo_id?: string | null;
  status?: string | null;
  deleted_at?: string | null;
}

export interface SyncApplicationsResult {
  ok: boolean;
  attemptedCount: number;
  syncedCount: number;
  skippedCount: number;
  skippedGuest?: boolean;
  dedupedNoOp?: boolean;
}

interface BackendSyncApplicationsResponse {
  syncedCount?: number;
  skippedCount?: number;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCanonicalBackendIpoId(id: unknown): id is string {
  return typeof id === 'string' && UUID_REGEX.test(id.trim());
}

/**
 * Aggregates local SQLite application rows by canonical backend IPO UUID.
 * An IPO stays `APPLIED` as long as at least one non-deleted row has a status
 * other than `Cancelled`; it transitions to `WITHDRAWN` only when every row
 * for that IPO is cancelled or soft-deleted.
 */
export function normalizeApplicationsForSync(
  rows: LocalApplicationRowForSync[],
): { ipoId: string; status: BackendApplicationSyncStatus }[] {
  const statusByIpoId = new Map<string, BackendApplicationSyncStatus>();

  for (const row of rows) {
    const rawId = typeof row.canonical_ipo_id === 'string' ? row.canonical_ipo_id.trim() : '';
    if (!isCanonicalBackendIpoId(rawId)) continue;

    const canonicalId = rawId.toLowerCase();
    const isDeleted = Boolean(row.deleted_at && String(row.deleted_at).trim() !== '');
    const normalizedStatus = String(row.status || '').trim().toLowerCase();
    const isActiveApplication = !isDeleted && normalizedStatus !== 'cancelled';

    const existing = statusByIpoId.get(canonicalId);
    if (isActiveApplication) {
      statusByIpoId.set(canonicalId, 'APPLIED');
    } else if (!existing) {
      statusByIpoId.set(canonicalId, 'WITHDRAWN');
    }
  }

  return Array.from(statusByIpoId.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ipoId, status]) => ({ ipoId, status }));
}

export class ApplicationSyncService {
  private apiClient: ApiClient;
  private lastSyncedSnapshotByUid = new Map<string, string>();
  private inFlightDbSyncByUid = new Map<string, Promise<SyncApplicationsResult>>();

  constructor(baseUrl?: string) {
    const defaultUrl = baseUrl || API_BASE_URL;
    this.apiClient = new ApiClient({
      baseUrl: defaultUrl,
      timeoutMs: 15000,
    });
  }

  public clearSnapshotCache(uid?: string | null): void {
    if (uid) {
      this.lastSyncedSnapshotByUid.delete(uid);
      return;
    }
    this.lastSyncedSnapshotByUid.clear();
  }

  public async syncApplications(
    applications: SyncApplicationInput[],
    options?: { force?: boolean; uidScope?: string | null },
  ): Promise<SyncApplicationsResult> {
    const deduped = new Map<string, BackendApplicationSyncStatus>();

    for (const item of applications || []) {
      const rawId = typeof item?.ipoId === 'string' ? item.ipoId.trim() : '';
      if (!isCanonicalBackendIpoId(rawId)) continue;

      const canonicalId = rawId.toLowerCase();
      const nextStatus: BackendApplicationSyncStatus =
        item.status === 'WITHDRAWN' ? 'WITHDRAWN' : 'APPLIED';
      const existing = deduped.get(canonicalId);
      if (nextStatus === 'APPLIED' || !existing) {
        deduped.set(canonicalId, nextStatus);
      }
    }

    const payloadApplications = Array.from(deduped.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ipoId, status]) => ({ ipoId, status }));

    if (payloadApplications.length === 0) {
      return {
        ok: true,
        attemptedCount: 0,
        syncedCount: 0,
        skippedCount: 0,
      };
    }

    const scopeKey = options?.uidScope || '_default';
    const snapshotHash = JSON.stringify(payloadApplications);
    if (!options?.force && this.lastSyncedSnapshotByUid.get(scopeKey) === snapshotHash) {
      return {
        ok: true,
        attemptedCount: payloadApplications.length,
        syncedCount: payloadApplications.length,
        skippedCount: 0,
        dedupedNoOp: true,
      };
    }

    try {
      const authHeaders = await getAuthHeaders();
      if (!authHeaders.Authorization) {
        // Guest user (not authenticated with Firebase) - skip backend sync safely
        return {
          ok: true,
          attemptedCount: payloadApplications.length,
          syncedCount: 0,
          skippedCount: payloadApplications.length,
          skippedGuest: true,
        };
      }

      const response = await this.apiClient.post<BackendSyncApplicationsResponse>(
        ENDPOINTS.APPLICATIONS_SYNC,
        { applications: payloadApplications },
        authHeaders,
      );

      this.lastSyncedSnapshotByUid.set(scopeKey, snapshotHash);

      return {
        ok: true,
        attemptedCount: payloadApplications.length,
        syncedCount: response?.data?.syncedCount ?? payloadApplications.length,
        skippedCount: response?.data?.skippedCount ?? 0,
      };
    } catch (err) {
      console.warn(
        '[ApplicationSyncService] Non-blocking warning: Failed to sync applications to backend',
        err,
      );
      return {
        ok: false,
        attemptedCount: payloadApplications.length,
        syncedCount: 0,
        skippedCount: payloadApplications.length,
      };
    }
  }

  public async syncApplicationsFromDb(
    db: SQLiteDatabase | null | undefined,
    ownerUid?: string | null,
    options?: { force?: boolean },
  ): Promise<SyncApplicationsResult> {
    if (!db) {
      return {
        ok: false,
        attemptedCount: 0,
        syncedCount: 0,
        skippedCount: 0,
      };
    }

    const scopeKey = ownerUid || '_guest';
    const existingInFlight = this.inFlightDbSyncByUid.get(scopeKey);
    if (existingInFlight && !options?.force) {
      return existingInFlight;
    }

    const run = (async (): Promise<SyncApplicationsResult> => {
      try {
        const whereClause = ownerUid
          ? 'WHERE (a.owner_id = ? OR a.owner_id IS NULL OR a.owner_id = "")'
          : 'WHERE (a.owner_id IS NULL OR a.owner_id = "")';

        const rows = await safeGetAllAsync<LocalApplicationRowForSync>(
          db,
          `SELECT
             COALESCE(NULLIF(i.backend_ipo_id, ''), NULLIF(m.id, ''), a.ipo_id) AS canonical_ipo_id,
             a.status AS status,
             a.deleted_at AS deleted_at
           FROM ipo_applications a
           LEFT JOIN ipo_listings i ON a.ipo_id = i.id
           LEFT JOIN ipo_master m ON (
             a.ipo_id = m.id
             OR (i.backend_ipo_id IS NOT NULL AND i.backend_ipo_id != '' AND i.backend_ipo_id = m.id)
             OR (i.symbol IS NOT NULL AND i.symbol != '' AND i.symbol = m.symbol)
           )
           ${whereClause}`,
          ownerUid ? [ownerUid] : [],
          'ApplicationSyncService.syncApplicationsFromDb',
        );

        const normalized = normalizeApplicationsForSync(rows || []);
        return this.syncApplications(normalized, {
          force: options?.force,
          uidScope: ownerUid || null,
        });
      } catch (err) {
        console.warn(
          '[ApplicationSyncService] Non-blocking warning: Failed to query local applications for sync',
          err,
        );
        return {
          ok: false,
          attemptedCount: 0,
          syncedCount: 0,
          skippedCount: 0,
        };
      } finally {
        this.inFlightDbSyncByUid.delete(scopeKey);
      }
    })();

    this.inFlightDbSyncByUid.set(scopeKey, run);
    return run;
  }

  public async removeApplicationByIpoId(
    ipoId: string,
    uidScope?: string | null,
  ): Promise<boolean> {
    if (!isCanonicalBackendIpoId(ipoId)) return true;

    try {
      const authHeaders = await getAuthHeaders();
      if (!authHeaders.Authorization) return true;

      await this.apiClient.delete(
        ENDPOINTS.APPLICATION_BY_IPO_ID(ipoId.trim().toLowerCase()),
        undefined,
        authHeaders,
      );
      this.clearSnapshotCache(uidScope);
      return true;
    } catch (err) {
      console.warn(
        '[ApplicationSyncService] Non-blocking warning: Failed to delete application state on backend',
        err,
      );
      return false;
    }
  }
}

export const applicationSyncService = new ApplicationSyncService();
