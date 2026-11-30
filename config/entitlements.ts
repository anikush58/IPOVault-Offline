/**
 * Centralized Freemium Entitlements Configuration
 *
 * Single source of truth for free vs. Pro usage limits, feature gates,
 * and ad frequency caps across IPOVault.
 */

export interface EntitlementLimits {
  /** Maximum number of active (non-archived) user/family accounts for free tier */
  maxFreeAccounts: number;
  /** Maximum number of tracked IPO applications for free tier */
  maxFreeTrackedApps: number;
  /** Whether bulk allotment checking (checking all accounts at once) is allowed on free tier */
  allowBulkAllotment: boolean;
  /** Whether advanced P&L analytics (hit rate, FY breakdown, ROI, export) are allowed on free tier */
  allowAdvancedAnalytics: boolean;
  /** Whether non-intrusive ads are enabled */
  adsEnabled: boolean;
  /** Minimum number of app sessions before first interstitial ad can be shown */
  interstitialMinSessions: number;
  /** Cooldown window in milliseconds between interstitial ad impressions (default: 12 minutes) */
  interstitialCooldownMs: number;
  /** Maximum number of interstitial ad impressions allowed per calendar day */
  maxInterstitialsPerDay: number;
  /** Server-controlled Launch Promo switch: unlocks full Pro features for all users while true */
  launchProEnabled: boolean;
  /** User-facing badge/label displayed during Launch Promo */
  launchProLabel: string;
  /** Set true once Play Billing update is live so un-updated builds prompt a Play Store update */
  billingEnabledInLatestRelease: boolean;
  /** Google Play Store listing URL for update prompts */
  playStoreUrl: string;
}

export const DEFAULT_ENTITLEMENT_LIMITS: EntitlementLimits = {
  maxFreeAccounts: 2,
  maxFreeTrackedApps: 3,
  allowBulkAllotment: false,
  allowAdvancedAnalytics: false,
  adsEnabled: true,
  interstitialMinSessions: 2,
  interstitialCooldownMs: 12 * 60 * 1000, // 720,000 ms (12 minutes)
  maxInterstitialsPerDay: 2,
  launchProEnabled: false,
  launchProLabel: 'Early Access • Pro Unlocked',
  billingEnabledInLatestRelease: false,
  playStoreUrl: 'https://play.google.com/store/apps/details?id=com.ipovault.app',
};

export function isLaunchPromoGrantedBy(grantedBy?: string | null): boolean {
  if (!grantedBy || typeof grantedBy !== 'string') return false;
  const norm = grantedBy.trim().toLowerCase();
  return norm === 'launch_promo' || norm === 'early_access' || norm === 'promo';
}

export type GatedFeature =
  | 'ADD_ACCOUNT'
  | 'ADD_APPLICATION'
  | 'BULK_ALLOTMENT'
  | 'ADVANCED_ANALYTICS'
  | 'EXPORT_DATA';

export interface GatedFeatureMeta {
  feature: GatedFeature;
  title: string;
  description: string;
  ctaText?: string;
  allowRewardedUnlock?: boolean;
  rewardedUnlockText?: string;
}

export const GATED_FEATURE_CONFIGS: Record<GatedFeature, GatedFeatureMeta> = {
  ADD_ACCOUNT: {
    feature: 'ADD_ACCOUNT',
    title: 'Track Unlimited Family PANs',
    description:
      'Free plan supports up to 2 active family accounts. Upgrade to Pro to track and apply for unlimited family and friend PANs.',
    ctaText: 'Upgrade to Pro',
    allowRewardedUnlock: false,
  },
  ADD_APPLICATION: {
    feature: 'ADD_APPLICATION',
    title: 'Track Unlimited IPO Applications',
    description:
      'Free plan supports up to 3 active tracked applications. Upgrade to Pro to log, manage, and calculate P&L on unlimited IPO bids.',
    ctaText: 'Upgrade to Pro',
    allowRewardedUnlock: true,
    rewardedUnlockText: 'Watch an ad for +1 temporary slot',
  },
  BULK_ALLOTMENT: {
    feature: 'BULK_ALLOTMENT',
    title: 'Bulk Allotment Checker',
    description:
      'Checking allotment across multiple PANs simultaneously is a Pro feature. Upgrade to Pro or watch a short video ad to check all accounts now.',
    ctaText: 'Upgrade to Pro',
    allowRewardedUnlock: true,
    rewardedUnlockText: 'Watch a short ad to unlock once',
  },
  ADVANCED_ANALYTICS: {
    feature: 'ADVANCED_ANALYTICS',
    title: 'Advanced P&L Analytics',
    description:
      'Unlock per-account allotment hit rates, financial year breakdowns, annualized ROI %, and tax-adjusted profit analysis.',
    ctaText: 'Upgrade to Pro',
    allowRewardedUnlock: false,
  },
  EXPORT_DATA: {
    feature: 'EXPORT_DATA',
    title: 'Export Portfolio & Tax Reports',
    description:
      'Export comprehensive Excel and CSV records of your applications, realized gains, and STCG tax calculations.',
    ctaText: 'Upgrade to Pro',
    allowRewardedUnlock: false,
  },
};
