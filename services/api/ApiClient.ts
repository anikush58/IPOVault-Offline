import { ApiClientConfig, MobileApiResponse } from '../../types/api';
import { ApiError } from './ApiError';
import { getFirebaseAuthToken } from '../auth/firebaseAuthService';
import { concurrencyTelemetry } from '@/utils/concurrencyTelemetry';

export interface ApiRequestTrace {
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  fullUrl?: string;
  startTime: number;
  endTime?: number;
  durationMs?: number;
  status?: number;
  success?: boolean;
  aborted?: boolean;
  errorName?: string;
  errorMessage?: string;
  errorCode?: string;
}

export interface ConditionalGetResult<T> {
  status: number;
  notModified: boolean;
  etag: string | null;
  response: MobileApiResponse<T> | null;
}

export type ApiRequestListener = (trace: ApiRequestTrace) => void;

export class ApiClient {
  private static listeners: ApiRequestListener[] = [];

  public static onRequest(listener: ApiRequestListener): () => void {
    ApiClient.listeners.push(listener);
    return () => {
      ApiClient.listeners = ApiClient.listeners.filter((l) => l !== listener);
    };
  }

  private static notifyListeners(trace: ApiRequestTrace) {
    ApiClient.listeners.forEach((l) => {
      try {
        l(trace);
      } catch {
        // Ignore listener error
      }
    });
  }

  private baseUrl: string;
  private timeoutMs: number;
  private headers: Record<string, string>;

  constructor(config: ApiClientConfig) {
    this.baseUrl = config.baseUrl;
    this.timeoutMs = config.timeoutMs || 10000;
    this.headers = config.headers || {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  public async get<T>(
    path: string,
    params?: Record<string, string | number>,
    customHeaders?: Record<string, string>,
    isRetry = false,
  ): Promise<MobileApiResponse<T>> {
    const result = await this.executeConditionalGet<T>(
      path,
      params,
      customHeaders,
      isRetry,
      false,
    );
    return result.response as MobileApiResponse<T>;
  }

  public async getConditional<T>(
    path: string,
    params?: Record<string, string | number>,
    customHeaders?: Record<string, string>,
    isRetry = false,
  ): Promise<ConditionalGetResult<T>> {
    return this.executeConditionalGet<T>(
      path,
      params,
      customHeaders,
      isRetry,
      true,
    );
  }

  private async executeConditionalGet<T>(
    path: string,
    params?: Record<string, string | number>,
    customHeaders?: Record<string, string>,
    isRetry = false,
    allowNotModified = true,
  ): Promise<ConditionalGetResult<T>> {
    const cleanBaseUrl = this.baseUrl.replace(/\/+$/, '');
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    let url = `${cleanBaseUrl}${cleanPath}`;
    if (params) {
      const searchParams = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          searchParams.append(key, String(value));
        }
      });
      const queryString = searchParams.toString();
      if (queryString) {
        url += `?${queryString}`;
      }
    }

    const requestId = `req_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const startTime = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let httpStatus = 0;
    let isAborted = false;
    let errName: string | undefined;
    let errMsg = 'HTTP Request Failed';
    let errCode: string | undefined;

    const probe = concurrencyTelemetry.startExecuting('HTTP_REQUEST', `GET ${path}`);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { ...this.headers, ...customHeaders },
        signal: controller.signal,
      });

      httpStatus = response.status;

      // Single 401 retry with refreshed token if previous token was expired
      if (httpStatus === 401 && !isRetry && customHeaders?.Authorization) {
        clearTimeout(timer);
        try {
          const freshToken = await getFirebaseAuthToken(true);
          if (freshToken) {
            probe.finish();
            return await this.executeConditionalGet<T>(
              path,
              params,
              { ...customHeaders, Authorization: `Bearer ${freshToken}` },
              true,
              allowNotModified,
            );
          }
        } catch {
          // Fall through to standard 401 error handling
        }
      }

      const rawEtag =
        typeof (response as any)?.headers?.get === 'function'
          ? response.headers.get('ETag') || response.headers.get('etag') || null
          : null;
      const etagHeader = rawEtag && rawEtag.trim() ? rawEtag.trim() : null;

      if (allowNotModified && httpStatus === 304) {
        probe.finish();
        return {
          status: 304,
          notModified: true,
          etag: etagHeader || customHeaders?.['If-None-Match'] || null,
          response: null,
        };
      }

      const body: any = await response.json();

      if (!response.ok || body?.success === false) {
        const rawMsg =
          typeof body?.error === 'object' && body?.error?.message
            ? body.error.message
            : typeof body?.message === 'string'
            ? body.message
            : typeof body?.error === 'string'
            ? body.error
            : undefined;
        errCode = body?.error?.code || (body?.statusCode ? String(body.statusCode) : 'HTTP_ERROR');
        errMsg = rawMsg || `HTTP ${response.status} Request Failed`;
        throw new ApiError(
          errMsg,
          errCode,
          response.status,
          body,
        );
      }

      probe.finish();
      return {
        status: httpStatus,
        notModified: false,
        etag: etagHeader,
        response: body as MobileApiResponse<T>,
      };
    } catch (err: unknown) {
      probe.finish(err);
      isAborted = controller.signal.aborted || (err as Error)?.name === 'AbortError';
      errName = (err as Error)?.name || 'Error';
      errMsg = (err as Error)?.message || String(err);

      if (err instanceof ApiError) {
        httpStatus = err.status;
        errCode = err.code;
        throw err;
      }
      throw new ApiError(
        errMsg,
        'NETWORK_ERROR',
        0,
        err,
      );
    } finally {
      probe.finish();
      clearTimeout(timer);
      ApiClient.notifyListeners({
        id: requestId,
        method: 'GET',
        path,
        fullUrl: url,
        startTime,
        endTime: Date.now(),
        durationMs: Date.now() - startTime,
        status: httpStatus,
        success: (httpStatus >= 200 && httpStatus < 300) || (allowNotModified && httpStatus === 304),
        aborted: isAborted,
        errorName: errName,
        errorMessage: errMsg,
        errorCode: errCode,
      });
    }
  }

  public async post<T>(
    path: string,
    bodyData?: unknown,
    customHeaders?: Record<string, string>,
    isRetry = false,
  ): Promise<MobileApiResponse<T>> {
    const cleanBaseUrl = this.baseUrl.replace(/\/+$/, '');
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const url = `${cleanBaseUrl}${cleanPath}`;
    const requestId = `req_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const startTime = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let httpStatus = 0;
    let isAborted = false;
    let errName: string | undefined;
    let errMsg = 'HTTP Request Failed';
    let errCode: string | undefined;

    const probe = concurrencyTelemetry.startExecuting('HTTP_REQUEST', `POST ${path}`);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { ...this.headers, ...customHeaders },
        body: bodyData ? JSON.stringify(bodyData) : undefined,
        signal: controller.signal,
      });

      httpStatus = response.status;

      // Single 401 retry with refreshed token if previous token was expired
      if (httpStatus === 401 && !isRetry && customHeaders?.Authorization) {
        clearTimeout(timer);
        try {
          const freshToken = await getFirebaseAuthToken(true);
          if (freshToken) {
            probe.finish();
            return await this.post<T>(
              path,
              bodyData,
              { ...customHeaders, Authorization: `Bearer ${freshToken}` },
              true,
            );
          }
        } catch {
          // Fall through to standard 401 error handling
        }
      }

      const body: any = await response.json();

      if (!response.ok || body?.success === false) {
        const rawMsg =
          typeof body?.error === 'object' && body?.error?.message
            ? body.error.message
            : typeof body?.message === 'string'
            ? body.message
            : typeof body?.error === 'string'
            ? body.error
            : undefined;
        errCode = body?.error?.code || (body?.statusCode ? String(body.statusCode) : 'HTTP_ERROR');
        errMsg = rawMsg || `HTTP ${response.status} Request Failed`;
        throw new ApiError(
          errMsg,
          errCode,
          response.status,
          body,
        );
      }

      probe.finish();
      return body as MobileApiResponse<T>;
    } catch (err: unknown) {
      probe.finish(err);
      isAborted = controller.signal.aborted || (err as Error)?.name === 'AbortError';
      errName = (err as Error)?.name || 'Error';
      errMsg = (err as Error)?.message || String(err);

      if (err instanceof ApiError) {
        httpStatus = err.status;
        errCode = err.code;
        throw err;
      }
      throw new ApiError(
        errMsg,
        'NETWORK_ERROR',
        0,
        err,
      );
    } finally {
      probe.finish();
      clearTimeout(timer);
      ApiClient.notifyListeners({
        id: requestId,
        method: 'POST',
        path,
        fullUrl: url,
        startTime,
        endTime: Date.now(),
        durationMs: Date.now() - startTime,
        status: httpStatus,
        success: httpStatus >= 200 && httpStatus < 300,
        aborted: isAborted,
        errorName: errName,
        errorMessage: errMsg,
        errorCode: errCode,
      });
    }
  }

  public async delete<T>(
    path: string,
    params?: Record<string, string | number>,
    customHeaders?: Record<string, string>,
    isRetry = false,
  ): Promise<MobileApiResponse<T>> {
    const cleanBaseUrl = this.baseUrl.replace(/\/+$/, '');
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    let url = `${cleanBaseUrl}${cleanPath}`;
    if (params) {
      const searchParams = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          searchParams.append(key, String(value));
        }
      });
      const queryString = searchParams.toString();
      if (queryString) {
        url += `?${queryString}`;
      }
    }

    const requestId = `req_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const startTime = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let httpStatus = 0;
    let isAborted = false;
    let errName: string | undefined;
    let errMsg = 'HTTP Request Failed';
    let errCode: string | undefined;

    const probe = concurrencyTelemetry.startExecuting('HTTP_REQUEST', `DELETE ${path}`);
    try {
      const response = await fetch(url, {
        method: 'DELETE',
        headers: { ...this.headers, ...customHeaders },
        signal: controller.signal,
      });

      httpStatus = response.status;

      if (httpStatus === 401 && !isRetry && customHeaders?.Authorization) {
        clearTimeout(timer);
        try {
          const freshToken = await getFirebaseAuthToken(true);
          if (freshToken) {
            probe.finish();
            return await this.delete<T>(
              path,
              params,
              { ...customHeaders, Authorization: `Bearer ${freshToken}` },
              true,
            );
          }
        } catch {
          // Fall through to standard 401 error handling
        }
      }

      const body: any = await response.json();

      if (!response.ok || body?.success === false) {
        const rawMsg =
          typeof body?.error === 'object' && body?.error?.message
            ? body.error.message
            : typeof body?.message === 'string'
            ? body.message
            : typeof body?.error === 'string'
            ? body.error
            : undefined;
        errCode = body?.error?.code || (body?.statusCode ? String(body.statusCode) : 'HTTP_ERROR');
        errMsg = rawMsg || `HTTP ${response.status} Request Failed`;
        throw new ApiError(
          errMsg,
          errCode,
          response.status,
          body,
        );
      }

      probe.finish();
      return body as MobileApiResponse<T>;
    } catch (err: unknown) {
      probe.finish(err);
      isAborted = controller.signal.aborted || (err as Error)?.name === 'AbortError';
      errName = (err as Error)?.name || 'Error';
      errMsg = (err as Error)?.message || String(err);

      if (err instanceof ApiError) {
        httpStatus = err.status;
        errCode = err.code;
        throw err;
      }
      throw new ApiError(
        errMsg,
        'NETWORK_ERROR',
        0,
        err,
      );
    } finally {
      probe.finish();
      clearTimeout(timer);
      ApiClient.notifyListeners({
        id: requestId,
        method: 'DELETE',
        path,
        fullUrl: url,
        startTime,
        endTime: Date.now(),
        durationMs: Date.now() - startTime,
        status: httpStatus,
        success: httpStatus >= 200 && httpStatus < 300,
        aborted: isAborted,
        errorName: errName,
        errorMessage: errMsg,
        errorCode: errCode,
      });
    }
  }

  public async put<T>(
    path: string,
    bodyData?: unknown,
    customHeaders?: Record<string, string>,
    isRetry = false,
  ): Promise<MobileApiResponse<T>> {
    const cleanBaseUrl = this.baseUrl.replace(/\/+$/, '');
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const url = `${cleanBaseUrl}${cleanPath}`;
    const requestId = `req_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const startTime = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let httpStatus = 0;
    let isAborted = false;
    let errName: string | undefined;
    let errMsg = 'HTTP Request Failed';
    let errCode: string | undefined;

    const probe = concurrencyTelemetry.startExecuting('HTTP_REQUEST', `PUT ${path}`);
    try {
      const response = await fetch(url, {
        method: 'PUT',
        headers: { ...this.headers, ...customHeaders },
        body: bodyData ? JSON.stringify(bodyData) : undefined,
        signal: controller.signal,
      });

      httpStatus = response.status;

      if (httpStatus === 401 && !isRetry && customHeaders?.Authorization) {
        clearTimeout(timer);
        try {
          const freshToken = await getFirebaseAuthToken(true);
          if (freshToken) {
            probe.finish();
            return await this.put<T>(
              path,
              bodyData,
              { ...customHeaders, Authorization: `Bearer ${freshToken}` },
              true,
            );
          }
        } catch {
          // Fall through
        }
      }

      const body: any = await response.json();

      if (!response.ok || body?.success === false) {
        const rawMsg =
          typeof body?.error === 'object' && body?.error?.message
            ? body.error.message
            : typeof body?.message === 'string'
            ? body.message
            : typeof body?.error === 'string'
            ? body.error
            : undefined;
        errCode = body?.error?.code || (body?.statusCode ? String(body.statusCode) : 'HTTP_ERROR');
        errMsg = rawMsg || `HTTP ${response.status} Request Failed`;
        throw new ApiError(
          errMsg,
          errCode,
          response.status,
          body,
        );
      }

      probe.finish();
      return body as MobileApiResponse<T>;
    } catch (err: unknown) {
      probe.finish(err);
      isAborted = controller.signal.aborted || (err as Error)?.name === 'AbortError';
      errName = (err as Error)?.name || 'Error';
      errMsg = (err as Error)?.message || String(err);

      if (err instanceof ApiError) {
        httpStatus = err.status;
        errCode = err.code;
        throw err;
      }
      throw new ApiError(
        errMsg,
        'NETWORK_ERROR',
        0,
        err,
      );
    } finally {
      probe.finish();
      clearTimeout(timer);
      ApiClient.notifyListeners({
        id: requestId,
        method: 'PUT',
        path,
        fullUrl: url,
        startTime,
        endTime: Date.now(),
        durationMs: Date.now() - startTime,
        status: httpStatus,
        success: httpStatus >= 200 && httpStatus < 300,
        aborted: isAborted,
        errorName: errName,
        errorMessage: errMsg,
        errorCode: errCode,
      });
    }
  }
}
