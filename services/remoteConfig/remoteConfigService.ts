/**
 * Remote Config Service (Firestore Cached Document)
 *
 * Fetches and caches dynamic freemium limits and ad thresholds from
 * Firestore document `app_config/freemium_entitlements`.
 *
 * ARCHITECTURAL CONTRACT:
 * - 100% Non-Blocking & Offline-First: Cold start never waits for network.
 * - 6-hour TTL cached in `safeAsyncStorage`.
 * - Strict schema validation: Invalid types fall back safely to DEFAULT_ENTITLEMENT_LIMITS.
 * - Permission or offline errors fail silently to cached/default values.
 */

import { doc, getDoc } from 'firebase/firestore';
import { firestore } from '../auth/firebaseConfig';
import { safeAsyncStorage } from '../../utils/safeAsyncStorage';
import {
  DEFAULT_ENTITLEMENT_LIMITS,
  EntitlementLimits,
} from '../../config/entitlements';

export const REMOTE_ENTITLEMENTS_STORAGE_KEY = '@ipovault_remote_entitlements_cache_v1';
export const REMOTE_CONFIG_TTL_MS = 60 * 60 * 1000; // 1 hour

interface CachedEntitlementsPayload {
  limits: EntitlementLimits;
  fetchedAt: number;
}

export type RemoteConfigListener = (limits: EntitlementLimits) => void;

function validateAndSanitizeLimits(raw: any): EntitlementLimits {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_ENTITLEMENT_LIMITS };
  }

  const sanitized: EntitlementLimits = {
    maxFreeAccounts:
      typeof raw.maxFreeAccounts === 'number' && raw.maxFreeAccounts >= 1
        ? Math.floor(raw.maxFreeAccounts)
        : DEFAULT_ENTITLEMENT_LIMITS.maxFreeAccounts,

    maxFreeTrackedApps:
      typeof raw.maxFreeTrackedApps === 'number' && raw.maxFreeTrackedApps >= 1
        ? Math.floor(raw.maxFreeTrackedApps)
        : DEFAULT_ENTITLEMENT_LIMITS.maxFreeTrackedApps,

    allowBulkAllotment:
      typeof raw.allowBulkAllotment === 'boolean'
        ? raw.allowBulkAllotment
        : DEFAULT_ENTITLEMENT_LIMITS.allowBulkAllotment,

    allowAdvancedAnalytics:
      typeof raw.allowAdvancedAnalytics === 'boolean'
        ? raw.allowAdvancedAnalytics
        : DEFAULT_ENTITLEMENT_LIMITS.allowAdvancedAnalytics,

    adsEnabled:
      typeof raw.adsEnabled === 'boolean'
        ? raw.adsEnabled
        : DEFAULT_ENTITLEMENT_LIMITS.adsEnabled,

    interstitialMinSessions:
      typeof raw.interstitialMinSessions === 'number' && raw.interstitialMinSessions >= 0
        ? Math.floor(raw.interstitialMinSessions)
        : DEFAULT_ENTITLEMENT_LIMITS.interstitialMinSessions,

    interstitialCooldownMs:
      typeof raw.interstitialCooldownMs === 'number' && raw.interstitialCooldownMs >= 0
        ? raw.interstitialCooldownMs
        : DEFAULT_ENTITLEMENT_LIMITS.interstitialCooldownMs,

    maxInterstitialsPerDay:
      typeof raw.maxInterstitialsPerDay === 'number' && raw.maxInterstitialsPerDay >= 0
        ? Math.floor(raw.maxInterstitialsPerDay)
        : DEFAULT_ENTITLEMENT_LIMITS.maxInterstitialsPerDay,

    launchProEnabled:
      typeof raw.launchProEnabled === 'boolean'
        ? raw.launchProEnabled
        : DEFAULT_ENTITLEMENT_LIMITS.launchProEnabled,

    launchProLabel:
      typeof raw.launchProLabel === 'string' && raw.launchProLabel.trim().length > 0
        ? raw.launchProLabel.trim()
        : DEFAULT_ENTITLEMENT_LIMITS.launchProLabel,

    billingEnabledInLatestRelease:
      typeof raw.billingEnabledInLatestRelease === 'boolean'
        ? raw.billingEnabledInLatestRelease
        : DEFAULT_ENTITLEMENT_LIMITS.billingEnabledInLatestRelease,

    playStoreUrl:
      typeof raw.playStoreUrl === 'string' && raw.playStoreUrl.trim().startsWith('http')
        ? raw.playStoreUrl.trim()
        : DEFAULT_ENTITLEMENT_LIMITS.playStoreUrl,
  };

  return sanitized;
}

class RemoteConfigService {
  private currentLimits: EntitlementLimits = { ...DEFAULT_ENTITLEMENT_LIMITS };
  private listeners: Set<RemoteConfigListener> = new Set();
  private isInitialized = false;
  private inFlightFetch: Promise<EntitlementLimits> | null = null;
  private devOverrideLimits: Partial<EntitlementLimits> | null = null;

  constructor() {
    if (typeof process === 'undefined' || process.env?.NODE_ENV !== 'test') {
      this.initFromCache().catch(() => {});
    }
  }

  /**
   * Initializes local state from disk cache without blocking,
   * then triggers background refresh if cache is expired.
   */
  public async initFromCache(): Promise<EntitlementLimits> {
    try {
      const cachedStr = await safeAsyncStorage.getItem(REMOTE_ENTITLEMENTS_STORAGE_KEY);
      if (cachedStr) {
        const payload: CachedEntitlementsPayload = JSON.parse(cachedStr);
        if (payload?.limits && typeof payload.fetchedAt === 'number') {
          this.currentLimits = validateAndSanitizeLimits(payload.limits);
          this.notifyListeners();

          const isExpired = Date.now() - payload.fetchedAt > REMOTE_CONFIG_TTL_MS;
          if (!isExpired) {
            this.isInitialized = true;
            return this.getEffectiveLimits();
          }
        }
      }
    } catch (e) {
      // Non-fatal, use defaults
    }

    this.isInitialized = true;
    // Cache expired or missing, fetch in background without blocking
    this.fetchRemoteLimits().catch(() => {});
    return this.getEffectiveLimits();
  }

  /**
   * Returns current active limits immediately (synchronous).
   */
  public getLimits(): EntitlementLimits {
    return this.getEffectiveLimits();
  }

  private getEffectiveLimits(): EntitlementLimits {
    if (this.devOverrideLimits) {
      return {
        ...this.currentLimits,
        ...this.devOverrideLimits,
      };
    }
    return this.currentLimits;
  }

  /**
   * Fetches the latest remote config document from Firestore (`app_config/freemium_entitlements`).
   * Falls back cleanly on network failures or permission errors.
   */
  public async fetchRemoteLimits(force = false): Promise<EntitlementLimits> {
    if (this.inFlightFetch) {
      return this.inFlightFetch;
    }

    this.inFlightFetch = (async () => {
      try {
        if (!force) {
          const cachedStr = await safeAsyncStorage.getItem(REMOTE_ENTITLEMENTS_STORAGE_KEY);
          if (cachedStr) {
            const payload: CachedEntitlementsPayload = JSON.parse(cachedStr);
            if (payload?.limits && Date.now() - payload.fetchedAt <= REMOTE_CONFIG_TTL_MS) {
              this.currentLimits = validateAndSanitizeLimits(payload.limits);
              this.notifyListeners();
              return this.getEffectiveLimits();
            }
          }
        }

        // Fetch from Firestore
        const docRef = doc(firestore, 'app_config', 'freemium_entitlements');
        const snap = await getDoc(docRef);

        if (snap.exists()) {
          const data = snap.data();
          const sanitized = validateAndSanitizeLimits(data);
          this.currentLimits = sanitized;

          const payload: CachedEntitlementsPayload = {
            limits: sanitized,
            fetchedAt: Date.now(),
          };
          await safeAsyncStorage.setItem(
            REMOTE_ENTITLEMENTS_STORAGE_KEY,
            JSON.stringify(payload),
          );
          this.notifyListeners();
        }
      } catch (err) {
        // Silently fall back to cached/default limits on offline or Firestore errors
        if (__DEV__) {
          console.log('[RemoteConfigService] Using cached/default limits due to:', err);
        }
      } finally {
        this.inFlightFetch = null;
      }

      return this.getEffectiveLimits();
    })();

    return this.inFlightFetch;
  }

  public subscribe(listener: RemoteConfigListener): () => void {
    this.listeners.add(listener);
    listener(this.getEffectiveLimits());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners() {
    const limits = this.getEffectiveLimits();
    this.listeners.forEach((fn) => {
      try {
        fn(limits);
      } catch {}
    });
  }

  /**
   * Dev-only helper to override limits in memory for testing
   */
  public setDevOverride(overrides: Partial<EntitlementLimits> | null) {
    this.devOverrideLimits = overrides;
    this.notifyListeners();
  }

  public clearDevOverrides() {
    this.setDevOverride(null);
  }

  /**
   * Resets cached config and returns to default limits
   */
  public async clearCache(): Promise<void> {
    try {
      await safeAsyncStorage.removeItem(REMOTE_ENTITLEMENTS_STORAGE_KEY);
    } catch {}
    this.currentLimits = { ...DEFAULT_ENTITLEMENT_LIMITS };
    this.devOverrideLimits = null;
    this.notifyListeners();
  }
}

export const remoteConfigService = new RemoteConfigService();
