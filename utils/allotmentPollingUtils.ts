export const POLL_FAST_DELAY_MS = 2000;
export const POLL_MEDIUM_DELAY_MS = 4000;
export const POLL_SLOW_DELAY_MS = 8000;
export const MAX_ALLOTMENT_POLL_ELAPSED_MS = 4 * 60 * 1000; // 4 minutes
export const MAX_CONSECUTIVE_POLL_FAILURES = 3;

/**
 * Returns the next polling delay with adaptive backoff (2s -> 4s -> 8s)
 * and optional +/-10% jitter so concurrent clients do not stampede at fixed boundaries.
 */
export function getAdaptiveAllotmentPollDelayMs(
  attemptCount: number,
  _jobStatus?: string | null,
  jitterFactor = Math.random(),
): number {
  let baseDelay = POLL_FAST_DELAY_MS;
  if (attemptCount >= 9) {
    baseDelay = POLL_SLOW_DELAY_MS;
  } else if (attemptCount >= 4) {
    baseDelay = POLL_MEDIUM_DELAY_MS;
  }

  const clampedJitter = Math.max(0, Math.min(1, jitterFactor));
  const multiplier = 0.9 + clampedJitter * 0.2; // 0.9x .. 1.1x
  return Math.round(baseDelay * multiplier);
}

/**
 * Identifies transient polling failures (aborts, timeouts, 429 rate-limits, 5xx)
 * that should trigger continued backoff polling up to MAX_CONSECUTIVE_POLL_FAILURES.
 */
export function isTransientAllotmentPollError(err: unknown): boolean {
  const statusCode =
    typeof (err as { statusCode?: unknown })?.statusCode === 'number'
      ? ((err as { statusCode: number }).statusCode)
      : undefined;

  if (statusCode === 401 || statusCode === 403 || statusCode === 404 || statusCode === 400) {
    return false;
  }
  if (statusCode === 429 || statusCode === 502 || statusCode === 503 || statusCode === 504) {
    return true;
  }

  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();

  return (
    lower.includes('aborted') ||
    lower.includes('abort') ||
    lower.includes('cancel') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('network request failed') ||
    lower.includes('failed to fetch') ||
    lower.includes('429') ||
    lower.includes('rate limit')
  );
}

/**
 * Determines whether an item's status should still render as pending while the
 * parent job is actively queued or running (e.g. BullMQ delayed 429 retries).
 */
export function isRetryableItemStatusWhileJobActive(
  itemStatus?: string | null,
  jobStatus?: string | null,
): boolean {
  const normalizedJob = (jobStatus || '').trim().toUpperCase();
  if (normalizedJob !== 'QUEUED' && normalizedJob !== 'RUNNING') {
    return false;
  }

  const normalizedItem = (itemStatus || '').trim().toUpperCase();
  return (
    normalizedItem === 'QUEUED' ||
    normalizedItem === 'PENDING' ||
    normalizedItem === 'PROCESSING' ||
    normalizedItem === 'IN_PROGRESS' ||
    normalizedItem === 'UNKNOWN' ||
    normalizedItem === 'RATE_LIMITED' ||
    normalizedItem === 'TEMPORARY_ERROR'
  );
}
