/**
 * Central Ad Manager (Interstitial & Rewarded Ads)
 *
 * Enforces session thresholds, daily impression caps, and 12-minute cooldowns
 * across all non-banner ad formats.
 *
 * SAFETY CONTRACT:
 * - Strictly guarded against missing native modules (Expo Go, Web, Test runners).
 * - Zero interstitials during first 2 sessions (`interstitialMinSessions: 2`).
 * - Cooldown window: 12 minutes between interstitials (`interstitialCooldownMs: 720000`).
 * - Max interstitials per day: 2 (`maxInterstitialsPerDay: 2`).
 * - Real ads only requested via sanitized requests with official Google Test IDs in non-prod.
 */

import { safeAsyncStorage } from '../../utils/safeAsyncStorage';
import { userEntitlementService } from '../user/userEntitlementService';
import { remoteConfigService } from '../remoteConfig/remoteConfigService';
import {
  getInterstitialAdUnitId,
  getRewardedAdUnitId,
  buildSanitizedAdRequestOptions,
  isAdConfigurationValid,
} from './adConfig';
import { adInitializationService } from './adInitializationService';

function isWebEnvironment(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const rn = require('react-native');
    return rn.Platform?.OS === 'web';
  } catch {
    return false;
  }
}

const STORAGE_KEY_SESSION_COUNT = '@ipovault_ad_session_count_v1';
const STORAGE_KEY_DAILY_INTERSTITIAL = '@ipovault_ad_interstitial_daily_v1';
const STORAGE_KEY_LAST_INTERSTITIAL_TS = '@ipovault_ad_last_interstitial_ts_v1';
const AD_LOAD_TIMEOUT_MS = 12000;

interface DailyAdRecord {
  date: string; // YYYY-MM-DD
  count: number;
}

class AdManager {
  private sessionCount = 0;
  private dailyInterstitials = 0;
  private dailyInterstitialDate = '';
  private lastInterstitialTs = 0;
  private isInitialized = false;
  private inFlightInit: Promise<void> | null = null;

  constructor() {
    this.init().catch(() => {});
  }

  public async init(): Promise<void> {
    if (this.isInitialized) return;
    if (this.inFlightInit) return this.inFlightInit;

    this.inFlightInit = (async () => {
      try {
        // 1. Load session count and increment for current session
        const rawSessions = await safeAsyncStorage.getItem(STORAGE_KEY_SESSION_COUNT);
        const prevSessions = rawSessions ? parseInt(rawSessions, 10) : 0;
        this.sessionCount = (isNaN(prevSessions) ? 0 : prevSessions) + 1;
        await safeAsyncStorage.setItem(STORAGE_KEY_SESSION_COUNT, String(this.sessionCount));

        // 2. Load daily interstitials
        const today = this.getTodayDateString();
        this.dailyInterstitialDate = today;
        const rawDaily = await safeAsyncStorage.getItem(STORAGE_KEY_DAILY_INTERSTITIAL);
        if (rawDaily) {
          try {
            const parsed: DailyAdRecord = JSON.parse(rawDaily);
            if (parsed && parsed.date === today) {
              this.dailyInterstitials = parsed.count || 0;
            } else {
              this.dailyInterstitials = 0;
            }
          } catch {
            this.dailyInterstitials = 0;
          }
        }

        // 3. Load last timestamp
        const rawLast = await safeAsyncStorage.getItem(STORAGE_KEY_LAST_INTERSTITIAL_TS);
        this.lastInterstitialTs = rawLast ? parseInt(rawLast, 10) || 0 : 0;

        this.isInitialized = true;
      } catch {
        this.isInitialized = true;
      } finally {
        this.inFlightInit = null;
      }
    })();

    return this.inFlightInit;
  }

  private getTodayDateString(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /**
   * Evaluates whether an interstitial ad is eligible to be shown right now.
   */
  public canShowInterstitial(): { eligible: boolean; reason?: string } {
    const limits = remoteConfigService.getLimits();
    if (userEntitlementService.isPro || limits.launchProEnabled) {
      return { eligible: false, reason: 'user_is_pro' };
    }

    if (!limits.adsEnabled) {
      return { eligible: false, reason: 'ads_disabled' };
    }

    // Rule 1: Session threshold (zero interstitials during first 2 sessions)
    if (this.sessionCount <= limits.interstitialMinSessions) {
      return {
        eligible: false,
        reason: `session_threshold_not_met (${this.sessionCount} <= ${limits.interstitialMinSessions} min sessions required)`,
      };
    }

    // Rule 2: Daily cap (resets cleanly if calendar day changes while app stays active)
    const today = this.getTodayDateString();
    if (this.dailyInterstitialDate && this.dailyInterstitialDate !== today) {
      this.dailyInterstitials = 0;
      this.dailyInterstitialDate = today;
    }
    if (this.dailyInterstitials >= limits.maxInterstitialsPerDay) {
      return {
        eligible: false,
        reason: `daily_cap_reached (${this.dailyInterstitials}/${limits.maxInterstitialsPerDay})`,
      };
    }

    // Rule 3: Cooldown window (e.g. 12 minutes)
    const elapsed = Date.now() - this.lastInterstitialTs;
    if (elapsed < limits.interstitialCooldownMs) {
      const remainingMs = limits.interstitialCooldownMs - elapsed;
      return {
        eligible: false,
        reason: `in_cooldown (${Math.ceil(remainingMs / 1000)}s remaining)`,
      };
    }

    return { eligible: true };
  }

  /**
   * Attempts to show an interstitial ad at a natural pause point.
   * Resolves to true if shown, false otherwise.
   */
  public async showInterstitialIfEligible(): Promise<boolean> {
    await this.init();
    const check = this.canShowInterstitial();
    if (!check.eligible) {
      return false;
    }

    const isNative =
      !isWebEnvironment() && adInitializationService.isNativeAdMobSupported();

    if (!isNative) {
      // In dev or non-native environment, record impression for testing simulation
      await this.recordInterstitialImpression();
      return true;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { InterstitialAd, AdEventType } = require('react-native-google-mobile-ads');
      const adUnitId = getInterstitialAdUnitId();
      if (!isAdConfigurationValid(adUnitId)) {
        return false;
      }

      return new Promise<boolean>((resolve) => {
        let resolved = false;
        let loadTimer: ReturnType<typeof setTimeout> | null = null;
        let unsubscribeLoaded = () => {};
        let unsubscribeClosed = () => {};
        let unsubscribeError = () => {};

        const cleanup = () => {
          if (loadTimer) {
            clearTimeout(loadTimer);
            loadTimer = null;
          }
          unsubscribeLoaded();
          unsubscribeClosed();
          unsubscribeError();
        };

        const settle = (shown: boolean) => {
          cleanup();
          if (!resolved) {
            resolved = true;
            resolve(shown);
          }
        };

        try {
          const interstitial = InterstitialAd.createForAdRequest(
            adUnitId,
            buildSanitizedAdRequestOptions(),
          );

          unsubscribeLoaded = interstitial.addAdEventListener(
            AdEventType.LOADED,
            () => {
              if (loadTimer) {
                clearTimeout(loadTimer);
                loadTimer = null;
              }
              try {
                interstitial.show();
              } catch {
                settle(false);
              }
            },
          );

          unsubscribeClosed = interstitial.addAdEventListener(
            AdEventType.CLOSED,
            async () => {
              await this.recordInterstitialImpression();
              settle(true);
            },
          );

          unsubscribeError = interstitial.addAdEventListener(
            AdEventType.ERROR,
            () => {
              settle(false);
            },
          );

          loadTimer = setTimeout(() => settle(false), AD_LOAD_TIMEOUT_MS);
          interstitial.load();
        } catch {
          settle(false);
        }
      });
    } catch {
      return false;
    }
  }

  private async recordInterstitialImpression(): Promise<void> {
    const now = Date.now();
    const today = this.getTodayDateString();
    if (this.dailyInterstitialDate && this.dailyInterstitialDate !== today) {
      this.dailyInterstitials = 0;
    }
    this.dailyInterstitialDate = today;
    this.lastInterstitialTs = now;
    this.dailyInterstitials += 1;

    try {
      await safeAsyncStorage.setItem(STORAGE_KEY_LAST_INTERSTITIAL_TS, String(now));
      const dailyPayload: DailyAdRecord = {
        date: today,
        count: this.dailyInterstitials,
      };
      await safeAsyncStorage.setItem(
        STORAGE_KEY_DAILY_INTERSTITIAL,
        JSON.stringify(dailyPayload),
      );
    } catch {}
  }

  /**
   * Shows a rewarded ad to unlock a feature (e.g., Bulk Allotment Check).
   * Resolves to `{ rewarded: true }` if user watched and earned reward.
   */
  public async showRewardedAd(): Promise<{ rewarded: boolean; error?: string }> {
    await this.init();

    const isNative =
      !isWebEnvironment() && adInitializationService.isNativeAdMobSupported();

    if (!isNative) {
      // In dev mode / simulated tests, grant reward immediately after simulated delay
      if (typeof __DEV__ !== 'undefined' && __DEV__) {
        console.log('[AdManager] Simulating Rewarded Ad completion in dev mode');
      }
      return { rewarded: true };
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { RewardedAd, RewardedAdEventType } = require('react-native-google-mobile-ads');
      const adUnitId = getRewardedAdUnitId();
      if (!isAdConfigurationValid(adUnitId)) {
        return { rewarded: false, error: 'invalid_ad_unit_id' };
      }

      return new Promise((resolve) => {
        let earned = false;
        let resolved = false;
        let loadTimer: ReturnType<typeof setTimeout> | null = null;
        let unsubscribeLoaded = () => {};
        let unsubscribeEarned = () => {};
        let unsubscribeClosed = () => {};
        let unsubscribeError = () => {};

        const cleanup = () => {
          if (loadTimer) {
            clearTimeout(loadTimer);
            loadTimer = null;
          }
          unsubscribeLoaded();
          unsubscribeEarned();
          unsubscribeClosed();
          unsubscribeError();
        };

        const settle = (result: { rewarded: boolean; error?: string }) => {
          cleanup();
          if (!resolved) {
            resolved = true;
            resolve(result);
          }
        };

        try {
          const rewardedAd = RewardedAd.createForAdRequest(
            adUnitId,
            buildSanitizedAdRequestOptions(),
          );

          unsubscribeLoaded = rewardedAd.addAdEventListener(
            RewardedAdEventType.LOADED,
            () => {
              if (loadTimer) {
                clearTimeout(loadTimer);
                loadTimer = null;
              }
              try {
                rewardedAd.show();
              } catch {
                settle({ rewarded: false, error: 'show_failed' });
              }
            },
          );

          unsubscribeEarned = rewardedAd.addAdEventListener(
            RewardedAdEventType.EARNED_REWARD,
            () => {
              earned = true;
            },
          );

          unsubscribeClosed = rewardedAd.addAdEventListener(
            RewardedAdEventType.CLOSED,
            () => {
              settle({ rewarded: earned });
            },
          );

          unsubscribeError = rewardedAd.addAdEventListener(
            RewardedAdEventType.ERROR,
            (err: any) => {
              settle({ rewarded: false, error: err?.message || 'ad_load_error' });
            },
          );

          loadTimer = setTimeout(
            () => settle({ rewarded: false, error: 'ad_load_timeout' }),
            AD_LOAD_TIMEOUT_MS
          );
          rewardedAd.load();
        } catch (err: any) {
          settle({ rewarded: false, error: err?.message || 'init_failed' });
        }
      });
    } catch (err: any) {
      return { rewarded: false, error: err?.message || 'native_module_error' };
    }
  }

  /**
   * Resets ad cooldowns and counts (dev testing only)
   */
  public async resetAdTracking(): Promise<void> {
    this.sessionCount = 3; // Reset to 3 so sessions condition is met for testing
    this.dailyInterstitials = 0;
    this.lastInterstitialTs = 0;

    await safeAsyncStorage.removeItem(STORAGE_KEY_SESSION_COUNT);
    await safeAsyncStorage.removeItem(STORAGE_KEY_DAILY_INTERSTITIAL);
    await safeAsyncStorage.removeItem(STORAGE_KEY_LAST_INTERSTITIAL_TS);
  }

  public getStats() {
    const limits = remoteConfigService.getLimits();
    const elapsed = Date.now() - this.lastInterstitialTs;
    const cooldownRemainingMs = Math.max(0, limits.interstitialCooldownMs - elapsed);

    return {
      sessionCount: this.sessionCount,
      dailyInterstitials: this.dailyInterstitials,
      lastInterstitialTs: this.lastInterstitialTs,
      cooldownRemainingMs,
      canShowInterstitial: this.canShowInterstitial().eligible,
    };
  }
}

export const adManager = new AdManager();
