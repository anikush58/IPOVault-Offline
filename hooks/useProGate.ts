/**
 * Reusable Pro Gate Hook
 *
 * Coordinates checking capabilities and triggering the contextual ProGateSheet.
 */

import { useState, useCallback } from 'react';
import { GatedFeature } from '@/config/entitlements';
import { useEntitlements } from './useEntitlements';

export interface UseProGateResult {
  isGateVisible: boolean;
  gatedFeature: GatedFeature | null;
  openGate: (feature: GatedFeature, onUnlocked?: () => void) => void;
  closeGate: () => void;
  onRewardedSuccess: () => void;
  // Guard helpers
  requireAccountCapacity: (onAllowed: () => void) => boolean;
  requireApplicationCapacity: (onAllowed: () => void, batchCount?: number) => boolean;
  requireBulkAllotmentAccess: (onAllowed: () => void) => boolean;
  requireAdvancedAnalytics: (onAllowed: () => void) => boolean;
  requireExportAccess: (onAllowed: () => void) => boolean;
}

export function useProGate(): UseProGateResult {
  const entitlements = useEntitlements();
  const [isGateVisible, setIsGateVisible] = useState(false);
  const [gatedFeature, setGatedFeature] = useState<GatedFeature | null>(null);
  const [onUnlockedCallback, setOnUnlockedCallback] = useState<(() => void) | null>(null);

  const openGate = useCallback((feature: GatedFeature, onUnlocked?: () => void) => {
    setGatedFeature(feature);
    setOnUnlockedCallback(() => (onUnlocked ? onUnlocked : null));
    setIsGateVisible(true);
  }, []);

  const closeGate = useCallback(() => {
    setIsGateVisible(false);
    setGatedFeature(null);
    setOnUnlockedCallback(null);
  }, []);

  const onRewardedSuccess = useCallback(() => {
    if (gatedFeature === 'BULK_ALLOTMENT') {
      entitlements.unlockBulkAllotmentForSession();
    } else if (gatedFeature === 'ADD_APPLICATION') {
      entitlements.unlockBonusApplicationSlot();
    }

    if (onUnlockedCallback) {
      try {
        onUnlockedCallback();
      } catch {}
    }
    closeGate();
  }, [gatedFeature, entitlements, onUnlockedCallback, closeGate]);

  const requireAccountCapacity = useCallback(
    (onAllowed: () => void): boolean => {
      if (entitlements.canAddAccount) {
        onAllowed();
        return true;
      }
      openGate('ADD_ACCOUNT');
      return false;
    },
    [entitlements.canAddAccount, openGate],
  );

  const requireApplicationCapacity = useCallback(
    (onAllowed: () => void, batchCount: number = 1): boolean => {
      const allowed = entitlements.canAddApplications
        ? entitlements.canAddApplications(batchCount)
        : (entitlements.isPro || entitlements.applicationsCount + batchCount <= entitlements.limits.maxFreeTrackedApps);

      if (allowed) {
        onAllowed();
        return true;
      }
      openGate('ADD_APPLICATION', onAllowed);
      return false;
    },
    [entitlements, openGate],
  );

  const requireBulkAllotmentAccess = useCallback(
    (onAllowed: () => void): boolean => {
      if (entitlements.canBulkCheckAllotment) {
        onAllowed();
        return true;
      }
      openGate('BULK_ALLOTMENT', onAllowed);
      return false;
    },
    [entitlements.canBulkCheckAllotment, openGate],
  );

  const requireAdvancedAnalytics = useCallback(
    (onAllowed: () => void): boolean => {
      if (entitlements.canViewAdvancedAnalytics) {
        onAllowed();
        return true;
      }
      openGate('ADVANCED_ANALYTICS');
      return false;
    },
    [entitlements.canViewAdvancedAnalytics, openGate],
  );

  const requireExportAccess = useCallback(
    (onAllowed: () => void): boolean => {
      if (entitlements.canExportData) {
        onAllowed();
        return true;
      }
      openGate('EXPORT_DATA');
      return false;
    },
    [entitlements.canExportData, openGate],
  );

  return {
    isGateVisible,
    gatedFeature,
    openGate,
    closeGate,
    onRewardedSuccess,
    requireAccountCapacity,
    requireApplicationCapacity,
    requireBulkAllotmentAccess,
    requireAdvancedAnalytics,
    requireExportAccess,
  };
}
