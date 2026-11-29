import { API_BASE_URL } from '@/constants/apiConfig';
import { ApiClient } from '../api/ApiClient';
import { ENDPOINTS } from '../api/Endpoints';
import { BackendIpo } from '@/types/backend-ipo';

export interface BackendIpoListFilter {
  q?: string;
  status?: string | string[];
  marketSegment?: 'MAINBOARD' | 'SME';
  exchange?: 'NSE' | 'BSE' | 'BOTH';
  listingDateFrom?: string;
  listingDateTo?: string;
  page?: number;
  limit?: number;
}

export function normalizeBackendIpo(item: BackendIpo): BackendIpo {
  if (!item) return item;
  const lc = item.lifecycle;
  return {
    ...item,
    openDate: item.openDate ?? lc?.openDate ?? null,
    closeDate: item.closeDate ?? lc?.closeDate ?? null,
    listingDate: item.listingDate ?? lc?.listingDate ?? null,
  };
}

export interface ConditionalIpoListResult {
  notModified: boolean;
  etag: string | null;
  items: BackendIpo[];
  totalCount?: number;
  totalPages?: number;
  isPartialCatalog?: boolean;
}

export interface ConditionalIpoDetailResult {
  notModified: boolean;
  hasChanges: boolean;
  etag: string | null;
  item: BackendIpo | null;
}

interface DetailCacheEntry {
  data: BackendIpo;
  etag: string | null;
  fingerprint: string;
  fetchedAt: number;
}

export class BackendIpoApiService {
  private apiClient: ApiClient;
  private inFlightListRequest: Promise<BackendIpo[]> | null = null;
  private inMemoryListCache: { data: BackendIpo[]; timestamp: number } | null = null;
  private inFlightAllotmentOutRequest: Promise<BackendIpo[]> | null = null;
  private inMemoryAllotmentOutCache: { data: BackendIpo[]; timestamp: number } | null = null;
  private detailCache = new Map<string, DetailCacheEntry>();
  private inFlightDetailRequests = new Map<string, Promise<ConditionalIpoDetailResult>>();
  private readonly CACHE_TTL_MS = 60 * 1000; // 60s memory cache

  constructor(baseUrl?: string) {
    this.apiClient = new ApiClient({
      baseUrl: baseUrl || API_BASE_URL,
      timeoutMs: 12000,
    });
  }

  /**
   * Synchronously returns warm in-memory cached IPOs if available.
   */
  public getCachedIpos(): BackendIpo[] | null {
    return this.inMemoryListCache?.data || null;
  }

  public getCachedAllotmentOutIpos(): BackendIpo[] | null {
    return this.inMemoryAllotmentOutCache?.data || null;
  }

  /**
   * Synchronously returns a previously fetched IPO detail record if cached in memory.
   */
  public getCachedBackendIpoDetail(idOrSymbol?: string | null): BackendIpo | null {
    if (!idOrSymbol) return null;
    const key = String(idOrSymbol).trim();
    if (!key) return null;
    return this.detailCache.get(key)?.data ?? null;
  }

  public async listAllotmentOutIpos(
    filter?: BackendIpoListFilter,
    options?: { forceRefresh?: boolean },
  ): Promise<BackendIpo[]> {
    const isUnfiltered = !filter || Object.keys(filter).length === 0;

    if (
      isUnfiltered &&
      !options?.forceRefresh &&
      this.inMemoryAllotmentOutCache &&
      Date.now() - this.inMemoryAllotmentOutCache.timestamp < this.CACHE_TTL_MS
    ) {
      return this.inMemoryAllotmentOutCache.data;
    }

    if (isUnfiltered && !options?.forceRefresh && this.inFlightAllotmentOutRequest) {
      return this.inFlightAllotmentOutRequest;
    }

    const fetchPromise = (async (): Promise<BackendIpo[]> => {
      try {
        const queryParams: Record<string, string | number> = {
          limit: 100,
          ...(filter as Record<string, string | number>),
        };
        const res = await this.apiClient.get<
          BackendIpo[] | { items: BackendIpo[] }
        >(ENDPOINTS.ALLOTMENT_OUT, queryParams);

        if (!res.data) {
          return this.inMemoryAllotmentOutCache?.data || [];
        }

        const items: BackendIpo[] = Array.isArray(res.data)
          ? [...res.data]
          : typeof res.data === 'object' &&
              'items' in res.data &&
              Array.isArray((res.data as any).items)
            ? [...(res.data as any).items]
            : [];

        if (
          !filter?.page &&
          res.meta &&
          typeof (res.meta as any).totalPages === 'number' &&
          (res.meta as any).totalPages > 1
        ) {
          const totalPages = (res.meta as any).totalPages;
          const pagePromises = [];
          for (let p = 2; p <= totalPages; p++) {
            pagePromises.push(
              this.apiClient.get<BackendIpo[] | { items: BackendIpo[] }>(
                ENDPOINTS.ALLOTMENT_OUT,
                { ...queryParams, page: p },
              ),
            );
          }
          const pagedResults = await Promise.all(pagePromises);
          for (const pageRes of pagedResults) {
            if (pageRes.data && Array.isArray(pageRes.data)) {
              items.push(...pageRes.data);
            } else if (
              pageRes.data &&
              typeof pageRes.data === 'object' &&
              'items' in pageRes.data &&
              Array.isArray((pageRes.data as any).items)
            ) {
              items.push(...(pageRes.data as any).items);
            }
          }
        }

        const seen = new Set<string>();
        const deduplicated: BackendIpo[] = [];
        for (const item of items) {
          const key = item.id || item.symbol;
          if (key && !seen.has(key)) {
            seen.add(key);
            deduplicated.push(item);
          } else if (!key) {
            deduplicated.push(item);
          }
        }

        const normalized = deduplicated.map(normalizeBackendIpo);
        if (isUnfiltered) {
          this.inMemoryAllotmentOutCache = {
            data: normalized,
            timestamp: Date.now(),
          };
        }
        return normalized;
      } catch (err) {
        if (this.inMemoryAllotmentOutCache?.data) {
          return this.inMemoryAllotmentOutCache.data;
        }
        throw err;
      } finally {
        if (isUnfiltered) {
          this.inFlightAllotmentOutRequest = null;
        }
      }
    })();

    if (isUnfiltered) {
      this.inFlightAllotmentOutRequest = fetchPromise;
    }

    return fetchPromise;
  }

  public async listBackendIposConditional(
    filter?: BackendIpoListFilter,
    options?: {
      etag?: string | null;
      onFirstPageReady?: (firstPageItems: BackendIpo[]) => void;
      maxPages?: number;
    },
  ): Promise<ConditionalIpoListResult> {
    const isUnfiltered = !filter || Object.keys(filter).length === 0;
    const queryParams: Record<string, string | number> = {
      limit: 100,
      ...(filter as Record<string, string | number>),
    };
    const trimmedEtag = options?.etag?.trim();
    const customHeaders = trimmedEtag
      ? { 'If-None-Match': trimmedEtag }
      : undefined;

    const page1 = await this.apiClient.getConditional<
      BackendIpo[] | { items: BackendIpo[] }
    >(ENDPOINTS.IPOS, queryParams, customHeaders);

    if (page1.notModified) {
      if (isUnfiltered && this.inMemoryListCache) {
        this.inMemoryListCache.timestamp = Date.now();
      }
      return {
        notModified: true,
        etag: page1.etag || options?.etag || null,
        items: [],
      };
    }

    const res = page1.response;
    if (!res?.data) {
      return {
        notModified: false,
        etag: page1.etag,
        items: this.inMemoryListCache?.data || [],
      };
    }

    let items: BackendIpo[] = [];
    if (Array.isArray(res.data)) {
      items = [...res.data];
    } else if (
      typeof res.data === 'object' &&
      'items' in res.data &&
      Array.isArray((res.data as any).items)
    ) {
      items = [...(res.data as any).items];
    }

    if (options?.onFirstPageReady && items.length > 0) {
      try {
        options.onFirstPageReady(items.map(normalizeBackendIpo));
      } catch {
        // Ignore callback errors so background pagination continues
      }
    }

    const totalCount =
      res.meta && typeof (res.meta as any).total === 'number'
        ? (res.meta as any).total
        : undefined;
    const totalPages =
      res.meta && typeof (res.meta as any).totalPages === 'number'
        ? (res.meta as any).totalPages
        : undefined;
    const targetLastPage =
      totalPages && options?.maxPages
        ? Math.min(totalPages, Math.max(1, options.maxPages))
        : totalPages;
    const isPartialCatalog = Boolean(
      totalPages && targetLastPage && targetLastPage < totalPages,
    );

    if (!filter?.page && targetLastPage && targetLastPage > 1) {
      const BATCH_SIZE = 4;
      for (let start = 2; start <= targetLastPage; start += BATCH_SIZE) {
        const end = Math.min(targetLastPage, start + BATCH_SIZE - 1);
        const batchPromises = [];
        for (let p = start; p <= end; p++) {
          batchPromises.push(
            this.apiClient.get<BackendIpo[] | { items: BackendIpo[] }>(
              ENDPOINTS.IPOS,
              { ...queryParams, page: p },
            ),
          );
        }
        const pagedResults = await Promise.all(batchPromises);
        for (const pageRes of pagedResults) {
          if (pageRes.data && Array.isArray(pageRes.data)) {
            items.push(...pageRes.data);
          } else if (
            pageRes.data &&
            typeof pageRes.data === 'object' &&
            'items' in pageRes.data &&
            Array.isArray((pageRes.data as any).items)
          ) {
            items.push(...(pageRes.data as any).items);
          }
        }
      }
    }

    const seen = new Set<string>();
    const deduplicated: BackendIpo[] = [];
    for (const item of items) {
      const key = item.id || item.symbol;
      if (key && !seen.has(key)) {
        seen.add(key);
        deduplicated.push(item);
      } else if (!key) {
        deduplicated.push(item);
      }
    }

    const normalized = deduplicated.map(normalizeBackendIpo);
    if (isUnfiltered && normalized.length > 0) {
      if (!isPartialCatalog || !this.inMemoryListCache?.data?.length) {
        this.inMemoryListCache = {
          data: normalized,
          timestamp: Date.now(),
        };
      } else {
        // Merge updated Page 1 records into existing warm full-catalog cache without shrinking it
        const updatedById = new Map(normalized.map((it) => [it.id || it.symbol, it]));
        const merged = [
          ...normalized,
          ...this.inMemoryListCache.data.filter((it) => !updatedById.has(it.id || it.symbol)),
        ];
        this.inMemoryListCache = {
          data: merged,
          timestamp: Date.now(),
        };
      }
    }

    return {
      notModified: false,
      etag: page1.etag,
      items: normalized,
      totalCount,
      totalPages,
      isPartialCatalog,
    };
  }

  public async listBackendIpos(
    filter?: BackendIpoListFilter,
    options?: {
      forceRefresh?: boolean;
      onFirstPageReady?: (firstPageItems: BackendIpo[]) => void;
    },
  ): Promise<BackendIpo[]> {
    const isUnfiltered = !filter || Object.keys(filter).length === 0;

    // Fast-path: return warm cache immediately if valid
    if (
      isUnfiltered &&
      !options?.forceRefresh &&
      this.inMemoryListCache &&
      Date.now() - this.inMemoryListCache.timestamp < this.CACHE_TTL_MS
    ) {
      return this.inMemoryListCache.data;
    }

    // Request deduplication for concurrent callers
    if (isUnfiltered && !options?.forceRefresh && this.inFlightListRequest) {
      return this.inFlightListRequest;
    }

    const fetchPromise = (async (): Promise<BackendIpo[]> => {
      try {
        const result = await this.listBackendIposConditional(filter, {
          onFirstPageReady: options?.onFirstPageReady,
        });
        return result.items;
      } catch (err) {
        if (this.inMemoryListCache?.data) {
          return this.inMemoryListCache.data;
        }
        throw err;
      } finally {
        if (isUnfiltered) {
          this.inFlightListRequest = null;
        }
      }
    })();

    if (isUnfiltered) {
      this.inFlightListRequest = fetchPromise;
    }

    return fetchPromise;
  }

  public async listListedIpos(
    filter?: BackendIpoListFilter,
  ): Promise<BackendIpo[]> {
    const queryParams: Record<string, string | number> = {
      limit: 100,
      ...(filter as Record<string, string | number>),
    };
    const res = await this.apiClient.get<
      BackendIpo[] | { items: BackendIpo[] }
    >(ENDPOINTS.LISTED, queryParams);

    if (!res.data) {
      return [];
    }

    let items: BackendIpo[] = [];

    if (Array.isArray(res.data)) {
      items = [...res.data];
    } else if (
      typeof res.data === 'object' &&
      'items' in res.data &&
      Array.isArray((res.data as any).items)
    ) {
      items = [...(res.data as any).items];
    }

    // If multiple pages exist and no specific page was requested, fetch remaining pages
    if (
      !filter?.page &&
      res.meta &&
      typeof (res.meta as any).totalPages === 'number' &&
      (res.meta as any).totalPages > 1
    ) {
      const totalPages = (res.meta as any).totalPages;
      const pagePromises = [];
      for (let p = 2; p <= totalPages; p++) {
        pagePromises.push(
          this.apiClient.get<BackendIpo[] | { items: BackendIpo[] }>(
            ENDPOINTS.LISTED,
            { ...queryParams, page: p },
          ),
        );
      }
      const pagedResults = await Promise.all(pagePromises);
      for (const pageRes of pagedResults) {
        if (pageRes.data && Array.isArray(pageRes.data)) {
          items.push(...pageRes.data);
        } else if (
          pageRes.data &&
          typeof pageRes.data === 'object' &&
          'items' in pageRes.data &&
          Array.isArray((pageRes.data as any).items)
        ) {
          items.push(...(pageRes.data as any).items);
        }
      }
    }

    // Prevent duplicate IPOs when combining pages
    const seen = new Set<string>();
    const deduplicated: BackendIpo[] = [];
    for (const item of items) {
      const key = item.id || item.symbol;
      if (key && !seen.has(key)) {
        seen.add(key);
        deduplicated.push(item);
      } else if (!key) {
        deduplicated.push(item);
      }
    }

    return deduplicated.map(normalizeBackendIpo);
  }

  /**
   * Fetches a single IPO detail conditionally using ETag (`If-None-Match`) and an in-memory cache.
   * Returns cached data immediately on HTTP 304 and reports whether the payload changed.
   */
  public async getBackendIpoDetailConditional(
    idOrSymbol: string,
    options?: { forceRefresh?: boolean },
  ): Promise<ConditionalIpoDetailResult> {
    const key = String(idOrSymbol || '').trim();
    if (!key) {
      return { notModified: false, hasChanges: false, etag: null, item: null };
    }

    const existing = this.detailCache.get(key);
    if (!options?.forceRefresh) {
      const inFlight = this.inFlightDetailRequests.get(key);
      if (inFlight) {
        return inFlight;
      }
    }

    const requestPromise = (async (): Promise<ConditionalIpoDetailResult> => {
      const customHeaders =
        !options?.forceRefresh && existing?.etag
          ? { 'If-None-Match': existing.etag }
          : undefined;

      const res = await this.apiClient.getConditional<BackendIpo>(
        `${ENDPOINTS.IPOS}/${key}`,
        undefined,
        customHeaders,
      );

      if (res.notModified) {
        if (existing) {
          existing.fetchedAt = Date.now();
          if (res.etag) existing.etag = res.etag;
        }
        return {
          notModified: true,
          hasChanges: false,
          etag: res.etag || existing?.etag || null,
          item: existing?.data || null,
        };
      }

      const rawItem = res.response?.data;
      if (!rawItem) {
        return {
          notModified: false,
          hasChanges: false,
          etag: res.etag || existing?.etag || null,
          item: existing?.data || null,
        };
      }

      const normalized = normalizeBackendIpo(rawItem);
      const fingerprint = JSON.stringify(normalized);
      const hasChanges = !existing || existing.fingerprint !== fingerprint;
      const entry: DetailCacheEntry = {
        data: normalized,
        etag: res.etag ?? existing?.etag ?? null,
        fingerprint,
        fetchedAt: Date.now(),
      };

      this.detailCache.set(key, entry);
      if (normalized.id) {
        this.detailCache.set(normalized.id, entry);
      }
      if (normalized.symbol) {
        this.detailCache.set(normalized.symbol, entry);
      }

      return {
        notModified: false,
        hasChanges,
        etag: entry.etag,
        item: normalized,
      };
    })().finally(() => {
      if (this.inFlightDetailRequests.get(key) === requestPromise) {
        this.inFlightDetailRequests.delete(key);
      }
    });

    this.inFlightDetailRequests.set(key, requestPromise);
    return requestPromise;
  }

  public async getBackendIpoDetail(
    idOrSymbol: string,
    options?: { forceRefresh?: boolean },
  ): Promise<BackendIpo | null> {
    const res = await this.getBackendIpoDetailConditional(idOrSymbol, options);
    return res.item;
  }
}

export const backendIpoApiService = new BackendIpoApiService();
