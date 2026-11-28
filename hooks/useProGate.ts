/**
 * Reusable Pro Gate Hook
 *
 * Coordinates checking capabilities and triggering the contextual ProGateSheet.
 */

import { useState, useCallback, useRef } from 'react';
import { GatedFeature } from '@/config/entitlements';
import { useEntitlements } from './useEntitlements';
import { sessionUnlockStore } from '@/services/user/sessionUnlockStore';

export interface UseProGateResult {
  isGateVisible: boolean;
  gatedFeature: GatedFeature | null;
  rewardStatusMessage: string | null;
  openGate: (feature: GatedFeature, onUnlocked?: () => void, requiredSlots?: number) => void;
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
  const [rewardStatusMessage, setRewardStatusMessage] = useState<string | null>(null);
  const onUnlockedCallbackRef = useRef<(() => void) | null>(null);
  const pendingBatchCountRef = useRef<number>(1);

  const openGate = useCallback(
    (feature: GatedFeature, onUnlocked?: () => void, requiredSlots: number = 1) => {
      const normalizedBatch = Math.max(1, requiredSlots);
      setGatedFeature(feature);
      onUnlockedCallbackRef.current = onUnlocked ?? null;
      pendingBatchCountRef.current = normalizedBatch;

      if (feature === 'ADD_APPLICATION') {
        const currentEffectiveMax =
          entitlements.limits.maxFreeTrackedApps + sessionUnlockStore.getBonusApplicationSlots();
        const deficit = Math.max(
          0,
          entitlements.applicationsCount + normalizedBatch - currentEffectiveMax
        );
        if (deficit > 1) {
          setRewardStatusMessage(
            `1 ad adds +1 slot (${deficit} slots needed for ${normalizedBatch} applicants).`
          );
        } else {
          setRewardStatusMessage(null);
        }
      } else {
        setRewardStatusMessage(null);
      }

      setIsGateVisible(true);
    },
    [entitlements.applicationsCount, entitlements.limits.maxFreeTrackedApps]
  );

  const closeGate = useCallback(() => {
    setIsGateVisible(false);
    setGatedFeature(null);
    setRewardStatusMessage(null);
    onUnlockedCallbackRef.current = null;
    pendingBatchCountRef.current = 1;
  }, []);

  const onRewardedSuccess = useCallback(() => {
    const callback = onUnlockedCallbackRef.current;

    if (gatedFeature === 'BULK_ALLOTMENT') {
      entitlements.unlockBulkAllotmentForSession();
      closeGate();
      if (callback) {
        try {
          callback();
        } catch {}
      }
      return;
    }

    if (gatedFeature === 'ADD_APPLICATION') {
      entitlements.unlockBonusApplicationSlot();
      const updatedMax =
        entitlements.limits.maxFreeTrackedApps + sessionUnlockStore.getBonusApplicationSlots();
      const remainingDeficit = Math.max(
        0,
        entitlements.applicationsCount + pendingBatchCountRef.current - updatedMax
      );

      if (remainingDeficit > 0) {
        setRewardStatusMessage(
          `+1 temporary slot unlocked. Watch ${remainingDeficit} more ${remainingDeficit === 1 ? 'ad' : 'ads'} or select fewer applicants.`
        );
        return;
      }

      closeGate();
      if (callback) {
        try {
          callback();
        } catch {}
      }
      return;
    }

    closeGate();
    if (callback) {
      try {
        callback();
      } catch {}
    }
  }, [gatedFeature, entitlements, closeGate]);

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
      const normalizedBatch = Math.max(1, batchCount);
      const allowed = entitlements.canAddApplications
        ? entitlements.canAddApplications(normalizedBatch)
        : (entitlements.isPro || entitlements.applicationsCount + normalizedBatch <= entitlements.limits.maxFreeTrackedApps);

      if (allowed) {
        onAllowed();
        return true;
      }
      openGate('ADD_APPLICATION', onAllowed, normalizedBatch);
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
    rewardStatusMessage,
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
