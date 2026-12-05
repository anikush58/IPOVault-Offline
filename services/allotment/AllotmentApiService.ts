import { ApiClient } from '../api/ApiClient';
import { ENDPOINTS } from '../api/Endpoints';
import { API_BASE_URL } from '@/constants/apiConfig';
import { getAuthHeaders } from '../api/authHeaders';
import { ApiError } from '../api/ApiError';

export interface CategoryAllotmentResult {
  category?: string;
  rawCategory?: string;
  status: string;
  sharesApplied?: number | null;
  sharesAllotted?: number | null;
  allotmentPrice?: number | null;
  amountApplied?: number | null;
  amountRefunded?: number | null;
  applicationNumber?: string | null;
}

export interface BackendJobItem {
  id: string;
  maskedId: string;
  status: string;
  sharesApplied?: number | null;
  sharesAllotted?: number | null;
  errorMessage?: string | null;
  checkedAt?: string | null;
  categoryResults?: CategoryAllotmentResult[];
}

export interface BackendJobResponse {
  id: string;
  userId?: string | null;
  ipoId: string;
  status:
    | 'QUEUED'
    | 'RUNNING'
    | 'COMPLETED'
    | 'COMPLETED_WITH_ERRORS'
    | 'FAILED'
    | 'CANCELLED';
  totalChecks: number;
  processedChecks: number;
  successfulChecks: number;
  failedChecks: number;
  progressMessage: string;
  createdAt: string;
  updatedAt: string;
  items: BackendJobItem[];
}

export interface AllotmentIntelligenceResponse {
  jobId: string;
  ipoId: string;
  status: string;
  summary: {
    totalApplications: number;
    allottedCount: number;
    notAllottedCount: number;
    allotmentRatePercentage: number;
  };
}

export interface LatestIpoAllotmentResponse {
  ipoId: string;
  jobId: string | null;
  status: string | null;
  lastCheckedAt: string | null;
  items: BackendJobItem[];
}

export interface CreateAllotmentJobOptions {
  identifierValues?: string[];
  forceRefresh?: boolean;
}

export class AllotmentApiService {
  private apiClient: ApiClient;
  private baseUrl: string;

  constructor(baseUrl?: string) {
    this.baseUrl = baseUrl || API_BASE_URL;
    this.apiClient = new ApiClient({
      baseUrl: this.baseUrl,
      timeoutMs: 15000,
    });
  }

  /**
   * Creates a bulk allotment check job on the backend for an IPO ID.
   * Identity is derived exclusively from the verified Firebase token.
   */
  public async createJob(
    ipoId: string,
    _userId?: string,
    options?: CreateAllotmentJobOptions,
  ): Promise<BackendJobResponse> {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) {
      throw new ApiError(
        'Authentication required to create allotment check job',
        'UNAUTHORIZED',
        401,
      );
    }

    const payload: {
      ipoId: string;
      identifierValues?: string[];
      forceRefresh?: boolean;
    } = { ipoId };

    if (options?.identifierValues && options.identifierValues.length > 0) {
      payload.identifierValues = options.identifierValues;
    }
    if (options?.forceRefresh) {
      payload.forceRefresh = true;
    }

    const response = await this.apiClient.post<BackendJobResponse>(
      ENDPOINTS.ALLOTMENT_JOBS,
      payload,
      authHeaders,
    );

    if (!response.data) {
      throw new Error('Failed to create allotment job: Empty response data');
    }

    return response.data;
  }

  /**
   * Fetches the authenticated user's latest saved allotment results for an IPO
   * without creating a new queue job or hitting registrars.
   */
  public async getLatestIpoResults(
    ipoId: string,
  ): Promise<LatestIpoAllotmentResponse | null> {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) {
      return null;
    }

    const response = await this.apiClient.get<LatestIpoAllotmentResponse>(
      ENDPOINTS.ALLOTMENT_IPO_LATEST(ipoId),
      undefined,
      authHeaders,
    );

    return response.data ?? null;
  }

  /**
   * Fetches current job status, progress, and individual items.
   * Requires verified token matching the job owner.
   */
  public async getJob(
    jobId: string,
    _userId?: string,
  ): Promise<BackendJobResponse> {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) {
      throw new ApiError(
        'Authentication required to fetch allotment job',
        'UNAUTHORIZED',
        401,
      );
    }

    const response = await this.apiClient.get<BackendJobResponse>(
      ENDPOINTS.ALLOTMENT_JOB_BY_ID(jobId),
      undefined,
      authHeaders,
    );

    if (!response.data) {
      throw new Error('Failed to fetch allotment job status: Empty response data');
    }

    return response.data;
  }

  /**
   * Retries failed items in an existing job.
   */
  public async retryJob(
    jobId: string,
    _userId?: string,
  ): Promise<BackendJobResponse> {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) {
      throw new ApiError(
        'Authentication required to retry allotment job',
        'UNAUTHORIZED',
        401,
      );
    }

    const response = await this.apiClient.post<BackendJobResponse>(
      ENDPOINTS.ALLOTMENT_JOB_RETRY(jobId),
      {},
      authHeaders,
    );

    if (!response.data) {
      throw new Error('Failed to retry allotment job: Empty response data');
    }

    return response.data;
  }

  /**
   * Retrieves aggregated intelligence for an owned allotment job.
   */
  public async getJobIntelligence(
    jobId: string,
  ): Promise<AllotmentIntelligenceResponse> {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) {
      throw new ApiError(
        'Authentication required to fetch job intelligence',
        'UNAUTHORIZED',
        401,
      );
    }

    const response = await this.apiClient.get<AllotmentIntelligenceResponse>(
      `/api/v1/allotment/jobs/${jobId}/intelligence`,
      undefined,
      authHeaders,
    );

    if (!response.data) {
      throw new Error('Failed to fetch allotment job intelligence: Empty response data');
    }

    return response.data;
  }

  /**
   * Fetches backend IPO list to resolve canonical backend IPO IDs (Public).
   */
  public async fetchBackendIpos(): Promise<any[]> {
    const response = await this.apiClient.get<any[]>('/api/v1/ipos', { limit: 100 });
    return response.data || [];
  }

  /**
   * Fast real-time registrar availability probe (Public, 2.5s timeout).
   * Checks whether the registrar has published allotment results for the specified IPO.
   */
  public async checkIpoAvailability(
    ipoId: string,
  ): Promise<{ available: boolean; status?: string; registrarCode?: string }> {
    try {
      const fastClient = new ApiClient({
        baseUrl: this.baseUrl,
        timeoutMs: 2500,
      });

      const response = await fastClient.get<{
        available: boolean;
        status?: string;
        registrarCode?: string;
      }>(`/api/v1/allotment/ipos/${encodeURIComponent(ipoId)}/availability`);

      return response.data || { available: false };
    } catch {
      return { available: false };
    }
  }
}

export const allotmentApiService = new AllotmentApiService();
