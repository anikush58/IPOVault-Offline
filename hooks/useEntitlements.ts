/**
 * Centralized Entitlements Hook
 *
 * Single source of truth for free vs. Pro entitlements, soft usage caps,
 * downgrade safety, and session-level rewarded ad unlocks.
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAppExperience } from '@/context/AppExperienceContext';
import { useDB } from '@/context/DBContext';
import {
  DEFAULT_ENTITLEMENT_LIMITS,
  EntitlementLimits,
} from '@/config/entitlements';
import { remoteConfigService } from '@/services/remoteConfig/remoteConfigService';
import { sessionUnlockStore } from '@/services/user/sessionUnlockStore';

export interface UsageMetric {
  current: number;
  max: number;
  isAtLimit: boolean;
  isOverLimit: boolean;
  remaining: number;
}

export interface EntitlementsHookResult {
  limits: EntitlementLimits;
  isPro: boolean;
  isNonPro: boolean;
  // Capability flags
  canAddAccount: boolean;
  canAddApplication: boolean;
  canAddApplications: (batchCount?: number) => boolean;
  canBulkCheckAllotment: boolean;
  canViewAdvancedAnalytics: boolean;
  canExportData: boolean;
  // Usage metrics
  activeAccountsCount: number;
  applicationsCount: number;
  bonusApplicationSlots: number;
  usage: {
    accounts: UsageMetric;
    applications: UsageMetric;
  };
  // Rewarded unlock state
  isBulkAllotmentUnlocked: boolean;
  unlockBulkAllotmentForSession: () => void;
  unlockBonusApplicationSlot: () => void;
}

export function useEntitlements(): EntitlementsHookResult {
  const { isPro, isNonPro } = useAppExperience();
  const { users, applications } = useDB();

  const [limits, setLimits] = useState<EntitlementLimits>(() =>
    remoteConfigService.getLimits(),
  );

  const [isBulkAllotmentUnlocked, setIsBulkAllotmentUnlocked] = useState<boolean>(() =>
    sessionUnlockStore.getBulkAllotmentUnlocked(),
  );

  const [bonusApplicationSlots, setBonusApplicationSlots] = useState<number>(() =>
    sessionUnlockStore.getBonusApplicationSlots(),
  );

  // Subscribe to remote config updates
  useEffect(() => {
    const unsubscribe = remoteConfigService.subscribe((newLimits) => {
      setLimits(newLimits);
    });
    return unsubscribe;
  }, []);

  // Subscribe to session unlock store updates
  useEffect(() => {
    const unsubscribe = sessionUnlockStore.subscribe(() => {
      setIsBulkAllotmentUnlocked(sessionUnlockStore.getBulkAllotmentUnlocked());
      setBonusApplicationSlots(sessionUnlockStore.getBonusApplicationSlots());
    });
    return unsubscribe;
  }, []);

  // Compute active (non-archived) accounts count
  const activeAccountsCount = useMemo(() => {
    return users.filter((u) => u.archived !== 1).length;
  }, [users]);

  // Total applications tracked
  const applicationsCount = useMemo(() => {
    return applications.length;
  }, [applications]);

  const effectiveMaxApplications = limits.maxFreeTrackedApps + bonusApplicationSlots;

  // Capabilities
  const canAddAccount = isPro || activeAccountsCount < limits.maxFreeAccounts;

  const canAddApplications = useCallback(
    (batchCount: number = 1): boolean => {
      if (isPro) return true;
      const count = Math.max(1, batchCount);
      return applicationsCount + count <= effectiveMaxApplications;
    },
    [isPro, applicationsCount, effectiveMaxApplications],
  );

  const canAddApplication = canAddApplications(1);
  const canBulkCheckAllotment = isPro || limits.allowBulkAllotment || isBulkAllotmentUnlocked;
  const canViewAdvancedAnalytics = isPro || limits.allowAdvancedAnalytics;
  const canExportData = isPro;

  // Usage details
  const accountsUsage: UsageMetric = useMemo(() => {
    const max = isPro ? Infinity : limits.maxFreeAccounts;
    const isAtLimit = !isPro && activeAccountsCount >= limits.maxFreeAccounts;
    const isOverLimit = !isPro && activeAccountsCount > limits.maxFreeAccounts;
    const remaining = isPro ? Infinity : Math.max(0, limits.maxFreeAccounts - activeAccountsCount);
    return {
      current: activeAccountsCount,
      max,
      isAtLimit,
      isOverLimit,
      remaining,
    };
  }, [isPro, activeAccountsCount, limits.maxFreeAccounts]);

  const applicationsUsage: UsageMetric = useMemo(() => {
    const max = isPro ? Infinity : effectiveMaxApplications;
    const isAtLimit = !isPro && applicationsCount >= effectiveMaxApplications;
    const isOverLimit = !isPro && applicationsCount > effectiveMaxApplications;
    const remaining = isPro ? Infinity : Math.max(0, effectiveMaxApplications - applicationsCount);
    return {
      current: applicationsCount,
      max,
      isAtLimit,
      isOverLimit,
      remaining,
    };
  }, [isPro, applicationsCount, effectiveMaxApplications]);

  const unlockBulkAllotmentForSession = useCallback(() => {
    sessionUnlockStore.unlockBulkAllotment();
  }, []);

  const unlockBonusApplicationSlot = useCallback(() => {
    sessionUnlockStore.addBonusApplicationSlot();
  }, []);

  return {
    limits,
    isPro,
    isNonPro,
    canAddAccount,
    canAddApplication,
    canAddApplications,
    canBulkCheckAllotment,
    canViewAdvancedAnalytics,
    canExportData,
    activeAccountsCount,
    applicationsCount,
    bonusApplicationSlots,
    usage: {
      accounts: accountsUsage,
      applications: applicationsUsage,
    },
    isBulkAllotmentUnlocked,
    unlockBulkAllotmentForSession,
    unlockBonusApplicationSlot,
  };
}
