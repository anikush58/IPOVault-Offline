import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  getAdaptiveAllotmentPollDelayMs,
  isRetryableItemStatusWhileJobActive,
  isTransientAllotmentPollError,
  MAX_ALLOTMENT_POLL_ELAPSED_MS,
  MAX_CONSECUTIVE_POLL_FAILURES,
  POLL_FAST_DELAY_MS,
  POLL_MEDIUM_DELAY_MS,
  POLL_SLOW_DELAY_MS,
} from '../utils/allotmentPollingUtils';

// 1. Verify step-up intervals and +/- 10% jitter bounds
assert.strictEqual(getAdaptiveAllotmentPollDelayMs(1, 'RUNNING', 0.5), POLL_FAST_DELAY_MS);
assert.strictEqual(getAdaptiveAllotmentPollDelayMs(3, 'QUEUED', 0.5), POLL_FAST_DELAY_MS);
assert.strictEqual(getAdaptiveAllotmentPollDelayMs(4, 'RUNNING', 0.5), POLL_MEDIUM_DELAY_MS);
assert.strictEqual(getAdaptiveAllotmentPollDelayMs(8, 'RUNNING', 0.5), POLL_MEDIUM_DELAY_MS);
assert.strictEqual(getAdaptiveAllotmentPollDelayMs(9, 'RUNNING', 0.5), POLL_SLOW_DELAY_MS);
assert.strictEqual(getAdaptiveAllotmentPollDelayMs(20, 'QUEUED', 0.5), POLL_SLOW_DELAY_MS);

// Jitter bounds [0.9x, 1.1x]
assert.strictEqual(getAdaptiveAllotmentPollDelayMs(1, 'RUNNING', 0), 1800);
assert.strictEqual(getAdaptiveAllotmentPollDelayMs(1, 'RUNNING', 1), 2200);
assert.strictEqual(getAdaptiveAllotmentPollDelayMs(9, 'RUNNING', 0), 7200);
assert.strictEqual(getAdaptiveAllotmentPollDelayMs(9, 'RUNNING', 1), 8800);

// 2. Verify transient error classification
assert.strictEqual(isTransientAllotmentPollError(new Error('Request Aborted')), true);
assert.strictEqual(isTransientAllotmentPollError(new Error('Network request failed')), true);
assert.strictEqual(isTransientAllotmentPollError({ statusCode: 429, message: 'Too Many Requests' }), true);
assert.strictEqual(isTransientAllotmentPollError({ statusCode: 503, message: 'Service Unavailable' }), true);
assert.strictEqual(isTransientAllotmentPollError({ statusCode: 401, message: 'Unauthorized' }), false);
assert.strictEqual(isTransientAllotmentPollError({ statusCode: 403, message: 'Forbidden' }), false);
assert.strictEqual(isTransientAllotmentPollError({ statusCode: 404, message: 'Not Found' }), false);

// 3. Verify active-job retry status keeps UI pending until terminal state
assert.strictEqual(isRetryableItemStatusWhileJobActive('RATE_LIMITED', 'RUNNING'), true);
assert.strictEqual(isRetryableItemStatusWhileJobActive('TEMPORARY_ERROR', 'QUEUED'), true);
assert.strictEqual(isRetryableItemStatusWhileJobActive('UNKNOWN', 'QUEUED'), true);
assert.strictEqual(isRetryableItemStatusWhileJobActive('RATE_LIMITED', 'COMPLETED_WITH_ERRORS'), false);
assert.strictEqual(isRetryableItemStatusWhileJobActive('TEMPORARY_ERROR', 'FAILED'), false);
assert.strictEqual(isRetryableItemStatusWhileJobActive('NOT_ALLOTTED', 'RUNNING'), false);

// 4. Static integration checks on allotment-checker.tsx
const checkerSrc = fs.readFileSync(
  path.resolve(__dirname, '../app/allotment-checker.tsx'),
  'utf8',
);
assert(
  checkerSrc.includes('getAdaptiveAllotmentPollDelayMs('),
  'allotment-checker.tsx uses getAdaptiveAllotmentPollDelayMs',
);
assert(
  !checkerSrc.includes('setInterval(poll, 2000)'),
  'allotment-checker.tsx no longer uses fixed 2s setInterval polling',
);
assert(
  checkerSrc.includes('pollSessionIdRef') && checkerSrc.includes('MAX_ALLOTMENT_POLL_ELAPSED_MS'),
  'allotment-checker.tsx guards polling lifecycle with session cancellation and max elapsed limit',
);
assert(
  MAX_ALLOTMENT_POLL_ELAPSED_MS === 240000 && MAX_CONSECUTIVE_POLL_FAILURES === 3,
  'Configured guard constants match spec',
);
