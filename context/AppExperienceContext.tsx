/**
 * App Experience Context
 * 
 * Provides reactive access to the Pro vs. Non-Pro experience state across the entire app.
 */

import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from 'react';
import { AppState } from 'react-native';
import {
  appExperienceService,
  AppExperienceMode,
  AppExperienceState,
} from '@/services/experience/appExperienceService';
import {
  userEntitlementService,
  UserEntitlementState,
  UserEntitlementTier,
  EntitlementLifecycleStatus,
} from '@/services/user/userEntitlementService';
import {
  DEFAULT_ENTITLEMENT_LIMITS,
  EntitlementLimits,
  isLaunchPromoGrantedBy,
} from '@/config/entitlements';
import { remoteConfigService } from '@/services/remoteConfig/remoteConfigService';

export interface AppExperienceContextValue {
  mode: AppExperienceMode;
  tier: UserEntitlementTier;
  isPro: boolean;
  isNonPro: boolean;
  isLaunchPromo: boolean;
  launchPromoLabel: string;
  remoteLimits: EntitlementLimits;
  status: EntitlementLifecycleStatus;
  isLoading: boolean;
  isReady: boolean;
  isRefreshing: boolean;
  isPolling: boolean;
  setMode: (mode: AppExperienceMode) => Promise<void>;
  toggleMode: () => Promise<void>;
  refreshEntitlement: () => Promise<UserEntitlementState>;
}

const AppExperienceContext = createContext<AppExperienceContextValue>({
  mode: 'non_pro',
  tier: 'NON_PRO',
  isPro: false,
  isNonPro: true,
  isLaunchPromo: false,
  launchPromoLabel: DEFAULT_ENTITLEMENT_LIMITS.launchProLabel,
  remoteLimits: DEFAULT_ENTITLEMENT_LIMITS,
  status: 'ready',
  isLoading: true,
  isReady: false,
  isRefreshing: false,
  isPolling: false,
  setMode: async () => {},
  toggleMode: async () => {},
  refreshEntitlement: async () => userEntitlementService.getCurrentState(),
});

export const AppExperienceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [entitlementState, setEntitlementState] = useState<UserEntitlementState>(() =>
    userEntitlementService.getCurrentState()
  );
  const [remoteLimits, setRemoteLimits] = useState<EntitlementLimits>(() =>
    remoteConfigService.getLimits()
  );
  const [experienceState, setExperienceState] = useState<AppExperienceState>(() => ({
    mode: userEntitlementService.isPro || remoteConfigService.getLimits().launchProEnabled ? 'pro' : 'non_pro',
    updatedAt: Date.now(),
  }));
  const [isInitializing, setIsInitializing] = useState(true);

  useEffect(() => {
    let isMounted = true;

    // Safety fallback timer: unblock startup if experience or entitlement loading stalls
    const fallbackTimer = setTimeout(() => {
      if (isMounted) {
        setIsInitializing(false);
      }
    }, 2000);

    // Load initial experience state synced with verified backend entitlement & remote config
    Promise.all([
      appExperienceService.getExperienceState().catch(() => null),
      userEntitlementService.getEntitlementState().catch(() => null),
      remoteConfigService.initFromCache().catch(() => null),
    ])
      .then(([exp, ent, limits]) => {
        if (isMounted) {
          clearTimeout(fallbackTimer);
          if (exp) setExperienceState(exp);
          if (ent) setEntitlementState(ent);
          if (limits) setRemoteLimits(limits);
          setIsInitializing(false);
        }
      })
      .catch((err) => {
        if (__DEV__) console.warn('[AppExperienceContext] Init error:', err);
        if (isMounted) {
          clearTimeout(fallbackTimer);
          setIsInitializing(false);
        }
      });

    // Always refresh remote limits non-blockingly so promo toggle changes apply promptly
    remoteConfigService.fetchRemoteLimits().catch(() => {});

    const unsubExp = appExperienceService.subscribe((newExp) => {
      if (isMounted) {
        setExperienceState(newExp);
      }
    });

    const unsubEntitlement = userEntitlementService.subscribe((newEnt) => {
      if (isMounted) {
        setEntitlementState(newEnt);
        const effectiveMode = newEnt.isPro || remoteConfigService.getLimits().launchProEnabled ? 'pro' : 'non_pro';
        setExperienceState((prev) =>
          prev.mode !== effectiveMode ? { mode: effectiveMode, updatedAt: Date.now() } : prev
        );
      }
    });

    const unsubRemoteLimits = remoteConfigService.subscribe((limits) => {
      if (isMounted) {
        setRemoteLimits(limits);
      }
    });

    const appStateSubscription = userEntitlementService.attachAppStateListener(AppState);
    const remoteAppStateSub = AppState.addEventListener?.('change', (nextState: string) => {
      if (nextState === 'active') {
        remoteConfigService.fetchRemoteLimits().catch(() => {});
      }
    });

    return () => {
      isMounted = false;
      clearTimeout(fallbackTimer);
      unsubExp();
      unsubEntitlement();
      unsubRemoteLimits();
      if (appStateSubscription && typeof appStateSubscription.remove === 'function') {
        appStateSubscription.remove();
      }
      if (remoteAppStateSub && typeof remoteAppStateSub.remove === 'function') {
        remoteAppStateSub.remove();
      }
    };
  }, []);

  const setMode = useCallback(async (newMode: AppExperienceMode) => {
    // Client controls cannot grant Pro without verified server or remote promo entitlement
    if (newMode === 'pro' && !userEntitlementService.isPro && !remoteConfigService.getLimits().launchProEnabled) {
      console.warn('[AppExperienceContext] Pro mode rejected: backend entitlement required');
      return;
    }
    const updated = await appExperienceService.setExperienceMode(newMode);
    setExperienceState(updated);
  }, []);

  const toggleMode = useCallback(async () => {
    if (!userEntitlementService.isPro && !remoteConfigService.getLimits().launchProEnabled) {
      console.warn('[AppExperienceContext] Pro mode toggle rejected: backend entitlement required');
      return;
    }
    const updated = await appExperienceService.toggleExperienceMode();
    setExperienceState(updated);
  }, []);

  const refreshEntitlement = useCallback(async () => {
    const [ent] = await Promise.all([
      userEntitlementService.refreshEntitlement(),
      remoteConfigService.fetchRemoteLimits(true).catch(() => null),
    ]);
    return ent;
  }, []);

  const isBackendPro = entitlementState.tier === 'PRO' && userEntitlementService.isPro;
  const isRemoteLaunchPro = Boolean(remoteLimits.launchProEnabled);
  const isPro = isBackendPro || isRemoteLaunchPro;
  const isNonPro = !isPro;
  const isLaunchPromo =
    isRemoteLaunchPro || (isBackendPro && isLaunchPromoGrantedBy(entitlementState.grantedBy));
  const launchPromoLabel = remoteLimits.launchProLabel || DEFAULT_ENTITLEMENT_LIMITS.launchProLabel;
  const status = entitlementState.status;
  const isLoading = isInitializing || status === 'loading';
  const isReady = !isLoading;
  const isRefreshing = status === 'refreshing';
  const isPolling = userEntitlementService.isPolling;

  const value = useMemo<AppExperienceContextValue>(
    () => ({
      mode: isPro ? 'pro' : 'non_pro',
      tier: isPro ? 'PRO' : entitlementState.tier,
      isPro,
      isNonPro,
      isLaunchPromo,
      launchPromoLabel,
      remoteLimits,
      status,
      isLoading,
      isReady,
      isRefreshing,
      isPolling,
      setMode,
      toggleMode,
      refreshEntitlement,
    }),
    [
      isPro,
      isNonPro,
      isLaunchPromo,
      launchPromoLabel,
      remoteLimits,
      entitlementState.tier,
      status,
      isLoading,
      isReady,
      isRefreshing,
      isPolling,
      setMode,
      toggleMode,
      refreshEntitlement,
    ]
  );

  return (
    <AppExperienceContext.Provider value={value}>
      {children}
    </AppExperienceContext.Provider>
  );
};

export function useAppExperience(): AppExperienceContextValue {
  return useContext(AppExperienceContext);
}

