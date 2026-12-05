import type { SQLiteDatabase } from 'expo-sqlite';
import { IPOMasterRecord } from '@/services/ipo/types';
import { safeRunAsync, safeGetFirstAsync, safeGetAllAsync } from '@/utils/sqliteDebug';
import { safeAsyncStorage } from '@/utils/safeAsyncStorage';
import { concurrencyTelemetry } from '@/utils/concurrencyTelemetry';
import { ApiClient } from '@/services/api/ApiClient';
import { API_BASE_URL } from '@/constants/apiConfig';
import { ENDPOINTS } from '@/services/api/Endpoints';
import { getAuthHeaders } from '@/services/api/authHeaders';
import { backendSyncEmitter } from '@/services/ipo/BackendSyncEmitter';

function generateUUID(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Crypto = require('expo-crypto');
    return Crypto.randomUUID();
  } catch {
    return 'notif-' + Date.now() + '-' + Math.random().toString(36).substring(2, 9);
  }
}

export type NotificationType =
  | 'NEW_IPO'
  | 'IPO_OPEN'
  | 'IPO_CLOSING_SOON'
  | 'IPO_CLOSING_TODAY'
  | 'IPO_ALLOTMENT_EXPECTED'
  | 'IPO_LISTING_TODAY'
  | 'IPO_LISTED_PRICE'
  | 'ALLOTTED'
  | 'PARTIALLY_ALLOTTED'
  | 'NOT_ALLOTTED'
  | 'GMP_CHANGE'
  | 'RADAR_UPGRADE';

export interface NotificationRecord {
  id: string;
  type: NotificationType;
  ipo_id: string | null;
  application_id: string | null;
  title: string;
  body: string;
  created_at: string;
  read_at: string | null;
  delivered_at: string | null;
  dedupe_key: string;
}

export const GMP_THRESHOLD_CONFIG = {
  MIN_ABS_CHANGE: 10,  // ₹10 change
  MIN_PCT_CHANGE: 15,  // 15% change
};

// ── Native Module Accessor & Test Mock Injection ─────────────────────────────
let mockNotificationsModule: any = null;

export function __setMockNotificationsModule(mock: any) {
  mockNotificationsModule = mock;
  channelsConfigured = false;
}

export function getNotificationsModule(): any {
  if (mockNotificationsModule) return mockNotificationsModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-notifications');
  } catch {
    return null;
  }
}

let mockPlatform: string | null = null;
export function __setPlatformForTest(platform: string | null) {
  mockPlatform = platform;
}

function getPlatform(): string {
  if (mockPlatform) return mockPlatform;
  return 'android';
}

// ── Notification Channel Configuration (Android 8.0+ / API 26+) ───────────────
export const DEFAULT_NOTIFICATION_CHANNEL_ID = 'ipovault-alerts';

let channelsConfigured = false;

export function __resetChannelsConfiguredForTest(): void {
  channelsConfigured = false;
}

export async function setupNotificationChannels(): Promise<boolean> {
  const rnPlatform = getPlatform();
  if (rnPlatform !== 'android') return true;
  if (channelsConfigured) return true;

  try {
    const Notifications = getNotificationsModule();
    if (Notifications && typeof Notifications.setNotificationChannelAsync === 'function') {
      await Notifications.setNotificationChannelAsync(DEFAULT_NOTIFICATION_CHANNEL_ID, {
        name: 'IPOVault Alerts',
        description: 'Alerts for new IPOs, opening/closing dates, allotment results, and GMP updates.',
        importance: Notifications.AndroidImportance?.HIGH ?? 4,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#3B82F6',
        sound: 'default',
        enableLights: true,
        enableVibrate: true,
        showBadge: true,
      });
      channelsConfigured = true;
      return true;
    }
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] Channel setup error:', err);
  }
  return false;
}

// ── Permission Management (Android 13+ / iOS) ─────────────────────────────────
export const NOTIFICATION_PROMPTED_STORAGE_KEY = '@ipovault_has_prompted_notification_permission';

export async function getNotificationPermissionStatus(): Promise<{
  granted: boolean;
  canAskAgain: boolean;
  status: string;
}> {
  try {
    const Notifications = getNotificationsModule();
    if (Notifications && typeof Notifications.getPermissionsAsync === 'function') {
      const perms = await Notifications.getPermissionsAsync();
      const isGranted = !!(perms.granted || perms.status === 'granted');
      return {
        granted: isGranted,
        canAskAgain: perms.canAskAgain ?? true,
        status: perms.status ?? (isGranted ? 'granted' : 'denied'),
      };
    }
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] getPermissionsAsync error:', err);
  }
  return { granted: false, canAskAgain: true, status: 'undetermined' };
}

export async function requestNotificationPermission(
  userInitiated = false,
  userId?: string
): Promise<boolean> {
  try {
    const Notifications = getNotificationsModule();
    if (!Notifications || typeof Notifications.requestPermissionsAsync !== 'function') {
      return false;
    }

    // Check existing permissions first
    const current = await getNotificationPermissionStatus();
    if (current.granted) {
      await setupNotificationChannels();
      if (userId) {
        registerDevicePushTokenAsync(userId).catch(() => {});
      }
      return true;
    }

    // Avoid repeatedly prompting users unless explicitly triggered by a user action
    if (!userInitiated) {
      const alreadyPrompted = await safeAsyncStorage.getItem(NOTIFICATION_PROMPTED_STORAGE_KEY);
      if (alreadyPrompted === 'true') {
        return false;
      }
    }

    await safeAsyncStorage.setItem(NOTIFICATION_PROMPTED_STORAGE_KEY, 'true');

    const requested = await Notifications.requestPermissionsAsync();
    const isGranted = !!(requested.granted || requested.status === 'granted');
    if (isGranted) {
      await setupNotificationChannels();
      registerDevicePushTokenAsync(userId).catch(() => {});
    }
    return isGranted;
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] requestPermissionsAsync error:', err);
    return false;
  }
}

// ── Notification Preferences Storage Keys ────────────────────────────────────
export const NOTIFICATION_PREF_KEYS = {
  IPO_UPDATES: '@ipovault_notif_ipo_updates',
  ALLOTMENT_RESULTS: '@ipovault_notif_allotment_results',
  PRICE_ALERTS: '@ipovault_notif_price_alerts',
  APP_UPDATES: '@ipovault_notif_app_updates',
  SOUND: '@ipovault_notif_sound',
} as const;

export interface NotificationPreferences {
  ipoUpdates: boolean;
  allotmentResults: boolean;
  priceAlerts: boolean;
  appUpdates: boolean;
  sound: boolean;
}

let cachedSoundEnabled: boolean | null = null;

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  try {
    const [ipo, allotment, price, app, sound] = await Promise.all([
      safeAsyncStorage.getItem(NOTIFICATION_PREF_KEYS.IPO_UPDATES),
      safeAsyncStorage.getItem(NOTIFICATION_PREF_KEYS.ALLOTMENT_RESULTS),
      safeAsyncStorage.getItem(NOTIFICATION_PREF_KEYS.PRICE_ALERTS),
      safeAsyncStorage.getItem(NOTIFICATION_PREF_KEYS.APP_UPDATES),
      safeAsyncStorage.getItem(NOTIFICATION_PREF_KEYS.SOUND),
    ]);
    cachedSoundEnabled = sound !== 'false';
    return {
      ipoUpdates: ipo !== 'false',
      allotmentResults: allotment !== 'false',
      priceAlerts: price !== 'false',
      appUpdates: app !== 'false',
      sound: cachedSoundEnabled,
    };
  } catch {
    return {
      ipoUpdates: true,
      allotmentResults: true,
      priceAlerts: true,
      appUpdates: true,
      sound: true,
    };
  }
}

const BACKEND_PREF_MAPPING: Partial<
  Record<keyof typeof NOTIFICATION_PREF_KEYS, string[]>
> = {
  IPO_UPDATES: ['IPO_OPENED', 'IPO_CLOSED', 'IPO_LISTING_SOON', 'IPO_DATA_CHANGED'],
  ALLOTMENT_RESULTS: ['ALLOTTED_RESULT_AVAILABLE'],
};

async function syncPreferenceToBackend(
  key: keyof typeof NOTIFICATION_PREF_KEYS,
  enabled: boolean,
): Promise<void> {
  const backendTypes = BACKEND_PREF_MAPPING[key];
  if (!backendTypes || backendTypes.length === 0) return;

  try {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) return;

    const apiClient = new ApiClient({
      baseUrl: API_BASE_URL || 'https://api.getipovault.in',
      timeoutMs: 8000,
    });
    await Promise.all(
      backendTypes.map((type) =>
        apiClient.put(
          ENDPOINTS.NOTIFICATION_PREFERENCE_BY_TYPE(type),
          { enabled },
          authHeaders,
        ),
      ),
    );
  } catch (err) {
    if (__DEV__) {
      console.warn('[Notifications] syncPreferenceToBackend error:', err);
    }
  }
}

export async function syncNotificationPreferencesFromBackend(): Promise<NotificationPreferences> {
  const localPrefs = await getNotificationPreferences();
  try {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) return localPrefs;

    const apiClient = new ApiClient({
      baseUrl: API_BASE_URL || 'https://api.getipovault.in',
      timeoutMs: 8000,
    });
    const res = await apiClient.get<{
      preferences?: Array<{ type: string; enabled: boolean; isDefault?: boolean }>;
    }>(ENDPOINTS.NOTIFICATION_PREFERENCES, undefined, authHeaders);

    const list = res.data?.preferences;
    if (!Array.isArray(list) || list.length === 0) return localPrefs;

    const explicitByType = new Map<string, { enabled: boolean; isDefault: boolean }>();
    for (const p of list) {
      explicitByType.set(p.type, {
        enabled: p.enabled,
        isDefault: Boolean(p.isDefault),
      });
    }

    const updated: NotificationPreferences = { ...localPrefs };
    const ipoOpenPref = explicitByType.get('IPO_OPENED');
    if (ipoOpenPref && !ipoOpenPref.isDefault) {
      updated.ipoUpdates = ipoOpenPref.enabled;
      await safeAsyncStorage.setItem(
        NOTIFICATION_PREF_KEYS.IPO_UPDATES,
        ipoOpenPref.enabled ? 'true' : 'false',
      );
    }
    const allotPref = explicitByType.get('ALLOTTED_RESULT_AVAILABLE');
    if (allotPref && !allotPref.isDefault) {
      updated.allotmentResults = allotPref.enabled;
      await safeAsyncStorage.setItem(
        NOTIFICATION_PREF_KEYS.ALLOTMENT_RESULTS,
        allotPref.enabled ? 'true' : 'false',
      );
    }

    return updated;
  } catch {
    return localPrefs;
  }
}

export async function setNotificationPreference(
  key: keyof typeof NOTIFICATION_PREF_KEYS,
  value: boolean
): Promise<void> {
  try {
    if (key === 'SOUND') {
      cachedSoundEnabled = value;
    }
    await safeAsyncStorage.setItem(NOTIFICATION_PREF_KEYS[key], value ? 'true' : 'false');
    if (value) {
      // User explicitly turned on an alert type; request notification permissions if not yet granted
      await requestNotificationPermission(true);
    }
    // Propagate preference change to backend so server push notifications honor it too
    void syncPreferenceToBackend(key, value);
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] setNotificationPreference error:', err);
  }
}

// ── Local Notification Scheduling ─────────────────────────────────────────────
export async function scheduleLocalNotification(
  title: string,
  body: string,
  data?: Record<string, any>,
  trigger?: Date | number | null,
  identifier?: string
): Promise<string | null> {
  try {
    // 1. Check user notification category preferences
    if (data?.type) {
      const type = data.type as NotificationType;
      if (
        type === 'NEW_IPO' ||
        type === 'IPO_OPEN' ||
        type === 'IPO_CLOSING_SOON' ||
        type === 'IPO_CLOSING_TODAY' ||
        type === 'IPO_LISTING_TODAY' ||
        type === 'IPO_LISTED_PRICE'
      ) {
        const pref = await safeAsyncStorage.getItem(NOTIFICATION_PREF_KEYS.IPO_UPDATES);
        if (pref === 'false') return null;
      } else if (
        type === 'ALLOTTED' ||
        type === 'PARTIALLY_ALLOTTED' ||
        type === 'NOT_ALLOTTED' ||
        type === 'IPO_ALLOTMENT_EXPECTED'
      ) {
        const pref = await safeAsyncStorage.getItem(NOTIFICATION_PREF_KEYS.ALLOTMENT_RESULTS);
        if (pref === 'false') return null;
      } else if (type === 'GMP_CHANGE') {
        const pref = await safeAsyncStorage.getItem(NOTIFICATION_PREF_KEYS.PRICE_ALERTS);
        if (pref === 'false') return null;
      }
    }

    // 2. Check permission status
    const permStatus = await getNotificationPermissionStatus();
    if (!permStatus.granted) {
      if (__DEV__) console.log(`[Notifications] Skipped native notification "${title}" (permission not granted)`);
      return null;
    }

    const Notifications = getNotificationsModule();
    if (Notifications && typeof Notifications.scheduleNotificationAsync === 'function') {
      await setupNotificationChannels();

      const soundPref = await safeAsyncStorage.getItem(NOTIFICATION_PREF_KEYS.SOUND);
      const playSound = soundPref !== 'false';
      const rnPlatform = getPlatform();

      let triggerConfig: any = null;
      if (trigger) {
        const targetMs = trigger instanceof Date ? trigger.getTime() : typeof trigger === 'number' ? trigger : 0;
        if (targetMs > Date.now()) {
          triggerConfig = {
            type: Notifications.SchedulableTriggerInputTypes?.DATE ?? 'date',
            date: targetMs,
            ...(rnPlatform === 'android' ? { channelId: DEFAULT_NOTIFICATION_CHANNEL_ID } : {}),
          };
        } else {
          // Trigger time has already elapsed; skip scheduling past notification
          return null;
        }
      }

      const requestPayload: any = {
        content: {
          title,
          body,
          data: data || {},
          sound: playSound ? 'default' : undefined,
          ...(rnPlatform === 'android' ? { channelId: DEFAULT_NOTIFICATION_CHANNEL_ID } : {}),
        },
        trigger: triggerConfig,
      };

      if (identifier) {
        requestPayload.identifier = identifier;
      }

      const notificationId = await Notifications.scheduleNotificationAsync(requestPayload);

      return notificationId;
    }
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] scheduleLocalNotification error:', err);
  }
  return null;
}

const inFlightNotificationDedupeKeys = new Set<string>();

// Generate deduplicated notification in SQLite
export async function createDeduplicatedNotification(
  db: SQLiteDatabase,
  params: {
    type: NotificationType;
    ipo_id?: string | null;
    application_id?: string | null;
    title: string;
    body: string;
    dedupe_key: string;
    trigger?: Date | number | null;
    skipNativeAlert?: boolean;
    identifier?: string;
  },
  existingDedupeKeys?: Set<string>
): Promise<NotificationRecord | null> {
  if (inFlightNotificationDedupeKeys.has(params.dedupe_key)) {
    return null;
  }
  inFlightNotificationDedupeKeys.add(params.dedupe_key);

  try {
    if (existingDedupeKeys) {
      if (existingDedupeKeys.has(params.dedupe_key)) {
        return null; // Already generated! Instant $O(1)$ memory check
      }
    } else {
      const existing = await safeGetFirstAsync<NotificationRecord>(
        db,
        'SELECT * FROM notifications WHERE dedupe_key = ?',
        [params.dedupe_key],
        'createDeduplicatedNotification.check'
      );

      if (existing) {
        return null; // Already generated! Prevents duplicates from repeated syncs
      }
    }

    const id = generateUUID();
    const now = new Date().toISOString();

    await safeRunAsync(
      db,
      `INSERT INTO notifications (id, type, ipo_id, application_id, title, body, created_at, read_at, delivered_at, dedupe_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [
        id,
        params.type,
        params.ipo_id || null,
        params.application_id || null,
        params.title,
        params.body,
        now,
        now, // delivered timestamp
        params.dedupe_key,
      ],
      'createDeduplicatedNotification.insert'
    );

    if (existingDedupeKeys) {
      existingDedupeKeys.add(params.dedupe_key);
    }

    backendSyncEmitter.notifyChange('notifications');

    // Trigger local device alert unless explicitly skipped (e.g. pre-scheduled native alarm)
    if (!params.skipNativeAlert) {
      await scheduleLocalNotification(
        params.title,
        params.body,
        { ipoId: params.ipo_id, type: params.type },
        params.trigger,
        params.identifier
      );
    }

    return {
      id,
      type: params.type,
      ipo_id: params.ipo_id || null,
      application_id: params.application_id || null,
      title: params.title,
      body: params.body,
      created_at: now,
      read_at: null,
      delivered_at: now,
      dedupe_key: params.dedupe_key,
    };
  } finally {
    inFlightNotificationDedupeKeys.delete(params.dedupe_key);
  }
}

/**
 * Automatically purges legacy or stale NEW_IPO notifications for IPOs that are already closed or listed.
 */
export async function purgeStaleNotifications(db: SQLiteDatabase): Promise<number> {
  if (!db) return 0;
  try {
    const res = await safeRunAsync(
      db,
      `DELETE FROM notifications
       WHERE type = 'NEW_IPO'
         AND ipo_id IN (
           SELECT id FROM ipo_master
           WHERE UPPER(COALESCE(lifecycle_status, status, '')) IN ('CLOSED', 'LISTED', 'ALLOTTED', 'ALLOTMENT_OUT', 'ALLOTMENT_COMPLETED')
              OR (close_date IS NOT NULL AND close_date < date('now', '-3 days'))
              OR (listing_date IS NOT NULL AND listing_date <= date('now'))
         )`,
      [],
      'purgeStaleNotifications'
    );
    return res?.changes || 0;
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] purgeStaleNotifications error:', err);
    return 0;
  }
}

function formatIpoLifecycleCopy(ipoName: string) {
  return {
    newIpo: {
      title: `New IPO: ${ipoName}`,
      body: 'Dates, price band, and lot details are now live.',
    },
    open: {
      title: `${ipoName} Opens for Bidding`,
      body: 'Subscription window is open. Track lot sizes and bid details.',
    },
    closingSoon: {
      title: `${ipoName} Closes Tomorrow`,
      body: 'Submit your bids and approve UPI mandates before the deadline.',
    },
    closingToday: {
      title: `Last Day: ${ipoName} Closes Today`,
      body: 'Final day for subscription. Ensure pending UPI mandates are approved.',
    },
    allotmentExpected: {
      title: `${ipoName} Allotment Expected Today`,
      body: 'Check registrar allotment status once results are published.',
    },
    listingToday: {
      title: `${ipoName} Lists Today`,
      body: 'Listing today on exchanges. Track opening price and listing gains.',
    },
  };
}

/**
 * Schedules upcoming lifecycle milestone notifications in advance with the native OS.
 * Deterministically schedules:
 * - IPO Open (10:00 AM IST on open_date)
 * - IPO Closing Soon (10:00 AM IST 1 day before close_date)
 * - IPO Closing Today (09:30 AM IST on close_date)
 * - Allotment Expected (11:00 AM IST on allotment_date)
 * - Listing Today (09:45 AM IST on listing_date)
 */
export async function scheduleAdvanceIPONotifications(
  db: SQLiteDatabase,
  ipos: Array<{
    id?: string;
    ipo_name?: string;
    company_name?: string;
    open_date?: string | null;
    close_date?: string | null;
    allotment_date?: string | null;
    listing_date?: string | null;
  }>,
  existingDedupeKeys?: Set<string>
): Promise<number> {
  if (!ipos || ipos.length === 0) return 0;

  const permStatus = await getNotificationPermissionStatus();
  if (!permStatus.granted) {
    return 0;
  }

  let keysSet = existingDedupeKeys;
  let storedScheduledKeys: string[] = [];
  if (!keysSet) {
    try {
      const raw = await safeAsyncStorage.getItem(SCHEDULED_KEYS_STORAGE_KEY);
      if (raw) storedScheduledKeys = JSON.parse(raw);
    } catch {}
    keysSet = new Set(storedScheduledKeys);
  }

  const todayStr = new Date().toISOString().split('T')[0];

  const newlyScheduledKeys: string[] = [];
  let scheduledCount = 0;

  for (const ipo of ipos) {
    if (!ipo || !ipo.id) continue;
    const ipoName = ipo.company_name || ipo.ipo_name || 'IPO';
    const copy = formatIpoLifecycleCopy(ipoName);

    // 1. Advance schedule for IPO OPEN (09:30 AM IST on open_date)
    if (ipo.open_date && ipo.open_date > todayStr) {
      const openSchedDedupe = `sched_open_${ipo.id}_${ipo.open_date}`;
      if (!keysSet.has(openSchedDedupe)) {
        const targetOpenDate = new Date(`${ipo.open_date}T09:30:00+05:30`);
        if (targetOpenDate.getTime() > Date.now()) {
          const schedId = await scheduleLocalNotification(
            copy.open.title,
            copy.open.body,
            { ipoId: ipo.id, type: 'IPO_OPEN' },
            targetOpenDate,
            openSchedDedupe
          );
          if (schedId) {
            keysSet.add(openSchedDedupe);
            newlyScheduledKeys.push(openSchedDedupe);
            scheduledCount++;
          }
        }
      }
    }

    // 2. Advance schedule for IPO CLOSING TODAY (09:30 AM IST on close_date)
    if (ipo.close_date && ipo.close_date > todayStr) {
      const closeTodaySchedDedupe = `sched_close_today_${ipo.id}_${ipo.close_date}`;
      if (!keysSet.has(closeTodaySchedDedupe)) {
        const targetCloseDate = new Date(`${ipo.close_date}T09:30:00+05:30`);
        if (targetCloseDate.getTime() > Date.now()) {
          const schedId = await scheduleLocalNotification(
            copy.closingToday.title,
            copy.closingToday.body,
            { ipoId: ipo.id, type: 'IPO_CLOSING_TODAY' },
            targetCloseDate,
            closeTodaySchedDedupe
          );
          if (schedId) {
            keysSet.add(closeTodaySchedDedupe);
            newlyScheduledKeys.push(closeTodaySchedDedupe);
            scheduledCount++;
          }
        }
      }
    }

    // 3. Advance schedule for ALLOTMENT EXPECTED TODAY (09:30 AM IST on allotment_date)
    if (ipo.allotment_date && ipo.allotment_date > todayStr) {
      const allotmentSchedDedupe = `sched_allotment_${ipo.id}_${ipo.allotment_date}`;
      if (!keysSet.has(allotmentSchedDedupe)) {
        const targetAllotmentDate = new Date(`${ipo.allotment_date}T09:30:00+05:30`);
        if (targetAllotmentDate.getTime() > Date.now()) {
          const schedId = await scheduleLocalNotification(
            copy.allotmentExpected.title,
            copy.allotmentExpected.body,
            { ipoId: ipo.id, type: 'IPO_ALLOTMENT_EXPECTED' },
            targetAllotmentDate,
            allotmentSchedDedupe
          );
          if (schedId) {
            keysSet.add(allotmentSchedDedupe);
            newlyScheduledKeys.push(allotmentSchedDedupe);
            scheduledCount++;
          }
        }
      }
    }

    // 4. Advance schedule for LISTING DATE (09:30 AM IST on listing_date)
    if (ipo.listing_date && ipo.listing_date > todayStr) {
      const listingSchedDedupe = `sched_listing_${ipo.id}_${ipo.listing_date}`;
      if (!keysSet.has(listingSchedDedupe)) {
        const targetListingDate = new Date(`${ipo.listing_date}T09:30:00+05:30`);
        if (targetListingDate.getTime() > Date.now()) {
          const schedId = await scheduleLocalNotification(
            copy.listingToday.title,
            copy.listingToday.body,
            { ipoId: ipo.id, type: 'IPO_LISTING_TODAY' },
            targetListingDate,
            listingSchedDedupe
          );
          if (schedId) {
            keysSet.add(listingSchedDedupe);
            newlyScheduledKeys.push(listingSchedDedupe);
            scheduledCount++;
          }
        }
      }
    }
  }

  if (newlyScheduledKeys.length > 0) {
    try {
      const updatedKeys = Array.from(new Set([...storedScheduledKeys, ...newlyScheduledKeys]))
        .filter((k) => {
          const m = k.match(/(\d{4}-\d{2}-\d{2})$/);
          return m ? m[1] >= todayStr : true;
        })
        .slice(-300);
      await safeAsyncStorage.setItem(SCHEDULED_KEYS_STORAGE_KEY, JSON.stringify(updatedKeys));
    } catch {}
  }

  return scheduledCount;
}

/**
 * Cancels all scheduled OS notifications associated with a specific IPO (e.g. on deletion or date extension).
 */
export async function cancelIPONotifications(ipoId: string): Promise<void> {
  if (!ipoId) return;
  try {
    const Notifications = getNotificationsModule();
    if (Notifications) {
      if (typeof Notifications.getAllScheduledNotificationsAsync === 'function' &&
          typeof Notifications.cancelScheduledNotificationAsync === 'function') {
        const scheduled = await Notifications.getAllScheduledNotificationsAsync();
        for (const item of scheduled || []) {
          const id = item.identifier;
          const dataIpoId = (item as any)?.content?.data?.ipoId;
          const dedupeKey = (item as any)?.content?.data?.dedupeKey;
          const matches =
            (id && id.includes(`_${ipoId}_`)) ||
            dataIpoId === ipoId ||
            (typeof dedupeKey === 'string' && dedupeKey.includes(`_${ipoId}_`));
          if (matches && id) {
            await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
          }
        }
      }
    }

    const raw = await safeAsyncStorage.getItem(SCHEDULED_KEYS_STORAGE_KEY);
    if (raw) {
      const keys: string[] = JSON.parse(raw);
      const filtered = keys.filter((k) => !k.includes(`_${ipoId}_`));
      await safeAsyncStorage.setItem(SCHEDULED_KEYS_STORAGE_KEY, JSON.stringify(filtered));
    }
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] cancelIPONotifications error:', err);
  }
}

/**
 * Reconciles the OS scheduled notification queue against current SQLite database state.
 * Reschedules missing future notifications after device restart, app update, or permission grant.
 */
export async function reconcileScheduledNotifications(db: SQLiteDatabase): Promise<number> {
  if (!db) return 0;
  try {
    const todayStr = new Date().toISOString().split('T')[0];

    const [upcomingListings, upcomingMaster] = await Promise.all([
      safeGetAllAsync<{
        id: string;
        ipo_name: string;
        company_name?: string;
        open_date: string;
        close_date: string;
        allotment_date?: string;
        listing_date?: string;
      }>(
        db,
        `SELECT id, ipo_name, company_name, open_date, close_date, allotment_date, listing_date
         FROM ipo_listings
         WHERE deleted_at IS NULL AND archived = 0
           AND (close_date >= ? OR open_date >= ? OR listing_date >= ?)`,
        [todayStr, todayStr, todayStr],
        'reconcileScheduledNotifications.listings'
      ),
      safeGetAllAsync<{
        id: string;
        ipo_name: string;
        company_name?: string;
        open_date: string;
        close_date: string;
        allotment_date?: string;
        listing_date?: string;
      }>(
        db,
        `SELECT id, ipo_name, company_name, open_date, close_date, allotment_date, listing_date
         FROM ipo_master
         WHERE deleted_at IS NULL
           AND (close_date >= ? OR open_date >= ? OR listing_date >= ?)`,
        [todayStr, todayStr, todayStr],
        'reconcileScheduledNotifications.master'
      ),
    ]);

    const mergedMap = new Map<string, any>();
    for (const item of upcomingMaster || []) {
      if (item && item.id) mergedMap.set(item.id, item);
    }
    for (const item of upcomingListings || []) {
      if (item && item.id) mergedMap.set(item.id, item);
    }

    const mergedList = Array.from(mergedMap.values());
    if (mergedList.length === 0) return 0;

    const Notifications = getNotificationsModule();
    if (Notifications && typeof Notifications.getAllScheduledNotificationsAsync === 'function') {
      try {
        const osScheduled = await Notifications.getAllScheduledNotificationsAsync();
        const activeIdentifiers = new Set(
          (osScheduled || []).map((s: any) => s.identifier).filter(Boolean)
        );
        let storedScheduledKeys: string[] = [];
        const raw = await safeAsyncStorage.getItem(SCHEDULED_KEYS_STORAGE_KEY);
        if (raw) storedScheduledKeys = JSON.parse(raw);

        const reconciledKeys = storedScheduledKeys.filter((k) => activeIdentifiers.has(k));
        await safeAsyncStorage.setItem(SCHEDULED_KEYS_STORAGE_KEY, JSON.stringify(reconciledKeys));
      } catch {}
    }

    return await scheduleAdvanceIPONotifications(db, mergedList);
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] reconcileScheduledNotifications error:', err);
    return 0;
  }
}

// Main Notification Engine Runner (Called after Automatic Background Sync)
export async function runNotificationEngine(
  db: SQLiteDatabase,
  syncedIPOs: IPOMasterRecord[]
): Promise<number> {
  if (!syncedIPOs || syncedIPOs.length === 0) return 0;

  const probe = concurrencyTelemetry.startExecuting('NOTIFICATION_RUN', 'notificationEngine.run');
  try {
    // Auto-purge stale notifications for IPOs already listed or closed in the past
    await purgeStaleNotifications(db);

  // Pre-load all existing notification dedupe keys in ONE single query (avoids 100+ separate checks)
  const existingNotifRows = await safeGetAllAsync<{ dedupe_key: string }>(
    db,
    'SELECT dedupe_key FROM notifications',
    [],
    'runNotificationEngine.preloadDedupeKeys'
  );
  const existingDedupeKeys = new Set((existingNotifRows || []).map((r) => r.dedupe_key));

  // Load persisted scheduled notification dedupe keys
  let storedScheduledKeys: string[] = [];
  try {
    const raw = await safeAsyncStorage.getItem(SCHEDULED_KEYS_STORAGE_KEY);
    if (raw) storedScheduledKeys = JSON.parse(raw);
  } catch {}
  for (const k of storedScheduledKeys) {
    existingDedupeKeys.add(k);
  }
  const newlyScheduledKeys: string[] = [];

  let generatedCount = 0;
  const todayStr = new Date().toISOString().split('T')[0];

  // Check whether user has an authenticated push session; when signed in, backend push
  // orchestrates New IPO, Open, Closing Today, Listing Soon, and Allotment Out/Allotted alerts.
  let hasAuthenticatedPushSession = false;
  try {
    const authHeaders = await getAuthHeaders();
    hasAuthenticatedPushSession = Boolean(authHeaders?.Authorization);
  } catch {
    hasAuthenticatedPushSession = false;
  }

  // Check notification permission once before evaluating 80+ IPOs
  const permStatus = await getNotificationPermissionStatus();
  const hasPermission = permStatus.granted;

  for (let i = 0; i < syncedIPOs.length; i++) {
    const ipo = syncedIPOs[i];
    if (!ipo || !ipo.id) continue;

    // Cooperative yield every 10 items to prevent starving user interaction / UI threads
    if (i > 0 && i % 10 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    const ipoName = ipo.company_name || ipo.ipo_name || 'IPO';
    const copy = formatIpoLifecycleCopy(ipoName);

    // 1. EVENT: NEW IPO PUBLISHED
    // Strictly verify eligibility: Must be ACTIVE/UPCOMING and NOT listed/closed months ago!
    const rawStatus = (ipo.lifecycle_status || ipo.status || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
    const isPastStatus = [
      'CLOSED',
      'ALLOTTED',
      'ALLOTMENT_OUT',
      'ALLOTMENT_COMPLETED',
      'ALLOTMENT_PENDING',
      'ALLOTTED_PENDING',
      'ALLOTTED_AVAILABLE',
      'LISTED',
      'EXPIRED',
      'WITHDRAWN',
      'CANCELLED',
      'ARCHIVED',
      'DRAFT',
    ].includes(rawStatus);

    const isListingPast = ipo.listing_date ? ipo.listing_date <= todayStr : false;
    const isClosePast = ipo.close_date ? ipo.close_date < todayStr : false;

    // Verify it didn't open months ago
    let isRecentlyOpenedOrUpcoming = true;
    if (ipo.open_date) {
      const openDateMs = new Date(ipo.open_date).getTime();
      const todayMs = new Date(todayStr).getTime();
      const diffDays = (todayMs - openDateMs) / (1000 * 60 * 60 * 24);
      if (diffDays > 5) {
        isRecentlyOpenedOrUpcoming = false;
      }
    }

    const isEligibleNewIpo = !isPastStatus && !isListingPast && !isClosePast && isRecentlyOpenedOrUpcoming;

    if (!hasAuthenticatedPushSession && isEligibleNewIpo) {
      const newIpoDedupe = `new_ipo_${ipo.id}`;
      const notifNew = await createDeduplicatedNotification(db, {
        type: 'NEW_IPO',
        ipo_id: ipo.id,
        title: copy.newIpo.title,
        body: copy.newIpo.body,
        dedupe_key: newIpoDedupe,
      }, existingDedupeKeys);
      if (notifNew) generatedCount++;
    }

    // 2. EVENT: IPO OPENING, CLOSING TODAY, LISTING TODAY & LISTED PRICE
    // (Local fallback only when unauthenticated; backend owns real-time pushes when signed in)
    if (!hasAuthenticatedPushSession) {
      if (ipo.open_date === todayStr) {
        const openSchedDedupe = `sched_open_${ipo.id}_${todayStr}`;
        const openDedupe = `ipo_open_${ipo.id}_${todayStr}`;
        const wasPreScheduled = existingDedupeKeys.has(openSchedDedupe);

        const notifOpen = await createDeduplicatedNotification(
          db,
          {
            type: 'IPO_OPEN',
            ipo_id: ipo.id,
            title: copy.open.title,
            body: copy.open.body,
            dedupe_key: openDedupe,
            skipNativeAlert: wasPreScheduled,
          },
          existingDedupeKeys
        );
        if (notifOpen) generatedCount++;
      } else if (hasPermission && ipo.open_date && ipo.open_date > todayStr) {
        const openSchedDedupe = `sched_open_${ipo.id}_${ipo.open_date}`;
        if (!existingDedupeKeys.has(openSchedDedupe)) {
          const targetOpenDate = new Date(`${ipo.open_date}T09:30:00+05:30`);
          if (targetOpenDate.getTime() > Date.now()) {
            const schedId = await scheduleLocalNotification(
              copy.open.title,
              copy.open.body,
              { ipoId: ipo.id, type: 'IPO_OPEN' },
              targetOpenDate,
              openSchedDedupe
            );
            if (schedId) {
              existingDedupeKeys.add(openSchedDedupe);
              newlyScheduledKeys.push(openSchedDedupe);
            }
          }
        }
      }

      // 3. EVENT: IPO CLOSING TODAY
      if (ipo.close_date === todayStr) {
        const closeTodaySchedDedupe = `sched_close_today_${ipo.id}_${ipo.close_date}`;
        const closeTodayDedupe = `ipo_closing_today_${ipo.id}_${todayStr}`;
        const wasPreScheduled = existingDedupeKeys.has(closeTodaySchedDedupe);

        const notifCloseToday = await createDeduplicatedNotification(
          db,
          {
            type: 'IPO_CLOSING_TODAY',
            ipo_id: ipo.id,
            title: copy.closingToday.title,
            body: copy.closingToday.body,
            dedupe_key: closeTodayDedupe,
            skipNativeAlert: wasPreScheduled,
          },
          existingDedupeKeys
        );
        if (notifCloseToday) generatedCount++;
      } else if (hasPermission && ipo.close_date && ipo.close_date > todayStr) {
        const closeTodaySchedDedupe = `sched_close_today_${ipo.id}_${ipo.close_date}`;
        if (!existingDedupeKeys.has(closeTodaySchedDedupe)) {
          const targetCloseDate = new Date(`${ipo.close_date}T09:30:00+05:30`);
          if (targetCloseDate.getTime() > Date.now()) {
            const schedId = await scheduleLocalNotification(
              copy.closingToday.title,
              copy.closingToday.body,
              { ipoId: ipo.id, type: 'IPO_CLOSING_TODAY' },
              targetCloseDate,
              closeTodaySchedDedupe
            );
            if (schedId) {
              existingDedupeKeys.add(closeTodaySchedDedupe);
              newlyScheduledKeys.push(closeTodaySchedDedupe);
            }
          }
        }
      }

      // 4. EVENT: ALLOTMENT EXPECTED TODAY (when allotment not already declared/listed)
      const isAlreadyAllotmentDeclaredOrListed =
        rawStatus === 'ALLOTMENT_COMPLETED' ||
        rawStatus === 'ALLOTMENT_OUT' ||
        rawStatus === 'LISTED';

      if (ipo.allotment_date === todayStr && !isAlreadyAllotmentDeclaredOrListed) {
        const allotmentSchedDedupe = `sched_allotment_${ipo.id}_${ipo.allotment_date}`;
        const allotmentExpectedDedupe = `ipo_allotment_expected_${ipo.id}`;
        const wasPreScheduled = existingDedupeKeys.has(allotmentSchedDedupe);

        const notifAllotmentExpected = await createDeduplicatedNotification(
          db,
          {
            type: 'IPO_ALLOTMENT_EXPECTED',
            ipo_id: ipo.id,
            title: copy.allotmentExpected.title,
            body: copy.allotmentExpected.body,
            dedupe_key: allotmentExpectedDedupe,
            skipNativeAlert: wasPreScheduled,
          },
          existingDedupeKeys
        );
        if (notifAllotmentExpected) generatedCount++;
      } else if (hasPermission && ipo.allotment_date && ipo.allotment_date > todayStr) {
        const allotmentSchedDedupe = `sched_allotment_${ipo.id}_${ipo.allotment_date}`;
        if (!existingDedupeKeys.has(allotmentSchedDedupe)) {
          const targetAllotmentDate = new Date(`${ipo.allotment_date}T09:30:00+05:30`);
          if (targetAllotmentDate.getTime() > Date.now()) {
            const schedId = await scheduleLocalNotification(
              copy.allotmentExpected.title,
              copy.allotmentExpected.body,
              { ipoId: ipo.id, type: 'IPO_ALLOTMENT_EXPECTED' },
              targetAllotmentDate,
              allotmentSchedDedupe
            );
            if (schedId) {
              existingDedupeKeys.add(allotmentSchedDedupe);
              newlyScheduledKeys.push(allotmentSchedDedupe);
            }
          }
        }
      }

      // 5. EVENT: IPO LISTING TODAY (only when listing price is not yet available)
      const listingPriceVal = (ipo as { listing_price?: number | null }).listing_price;
      const hasListingPrice =
        typeof listingPriceVal === 'number' && Number.isFinite(listingPriceVal) && listingPriceVal > 0;

      if (ipo.listing_date === todayStr && !hasListingPrice) {
        const listingSchedDedupe = `sched_listing_${ipo.id}_${ipo.listing_date}`;
        const listingTodayDedupe = `ipo_listing_today_${ipo.id}`;
        const wasPreScheduled = existingDedupeKeys.has(listingSchedDedupe);

        const notifListToday = await createDeduplicatedNotification(
          db,
          {
            type: 'IPO_LISTING_TODAY',
            ipo_id: ipo.id,
            title: copy.listingToday.title,
            body: copy.listingToday.body,
            dedupe_key: listingTodayDedupe,
            skipNativeAlert: wasPreScheduled,
          },
          existingDedupeKeys
        );
        if (notifListToday) generatedCount++;
      } else if (hasPermission && ipo.listing_date && ipo.listing_date > todayStr) {
        const listingSchedDedupe = `sched_listing_${ipo.id}_${ipo.listing_date}`;
        if (!existingDedupeKeys.has(listingSchedDedupe)) {
          const targetListingDate = new Date(`${ipo.listing_date}T09:30:00+05:30`);
          if (targetListingDate.getTime() > Date.now()) {
            const schedId = await scheduleLocalNotification(
              copy.listingToday.title,
              copy.listingToday.body,
              { ipoId: ipo.id, type: 'IPO_LISTING_TODAY' },
              targetListingDate,
              listingSchedDedupe
            );
            if (schedId) {
              existingDedupeKeys.add(listingSchedDedupe);
              newlyScheduledKeys.push(listingSchedDedupe);
            }
          }
        }
      }

      // 5. EVENT: IPO LISTED PRICE & % GAIN (recent listings within last 2 days only)
      const twoDaysAgoDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split('T')[0];
      const isRecentListingForAlert =
        !ipo.listing_date || (ipo.listing_date >= twoDaysAgoDate && ipo.listing_date <= todayStr);

      if (hasListingPrice && isRecentListingForAlert) {
        const lp = Number(listingPriceVal);
        const formattedPrice = Number(lp.toFixed(2)).toString();
        const issuePrice =
          ipo.price_band_max && ipo.price_band_max > 0
            ? ipo.price_band_max
            : ipo.price_band_min && ipo.price_band_min > 0
            ? ipo.price_band_min
            : 0;
        const pct =
          issuePrice > 0 ? Number((((lp - issuePrice) / issuePrice) * 100).toFixed(2)) : null;
        const pctText =
          pct !== null
            ? ` (${pct > 0 ? '+' : ''}${pct}%, ${
                pct > 0 ? 'listing gain' : pct < 0 ? 'listing discount' : 'flat vs issue price'
              })`
            : '';

        const listedPriceDedupe = `ipo_listed_price_${ipo.id}`;
        const notifListedPrice = await createDeduplicatedNotification(
          db,
          {
            type: 'IPO_LISTED_PRICE',
            ipo_id: ipo.id,
            title: `${ipoName} Listed at ₹${formattedPrice}`,
            body: `${ipoName} listed at ₹${formattedPrice}${pctText}.`,
            dedupe_key: listedPriceDedupe,
          },
          existingDedupeKeys
        );
        if (notifListedPrice) generatedCount++;
      }
    }

    // 7. EVENT: IPO ALLOTMENT OUT & ALLOTMENT RECEIVED FOR MANAGED ACCOUNTS
    const statusUpper = (ipo.status || ipo.lifecycle_status || '').toUpperCase();
    const isAllotmentOut =
      statusUpper === 'ALLOTMENT_COMPLETED' ||
      statusUpper === 'ALLOTMENT_OUT' ||
      statusUpper === 'ALLOTMENT OUT';

    if (!hasAuthenticatedPushSession && isAllotmentOut) {
      const localApps = await safeGetAllAsync<{
        id: string;
        user_id: string;
        user_name?: string;
        status?: string;
        allotment_status?: string;
        allotted_shares?: number;
        allotted_lots?: number;
      }>(
        db,
        `SELECT a.id, a.user_id, u.name as user_name, a.status,
                alt.allotment_status, alt.allotted_shares, alt.allotted_lots
         FROM ipo_applications a
         JOIN users_table u ON a.user_id = u.id
         LEFT JOIN ipo_allotments alt ON a.id = alt.application_id
         WHERE a.ipo_id = ? OR a.ipo_id IN (SELECT id FROM ipo_listings WHERE backend_ipo_id = ?)`,
        [ipo.id, ipo.id],
        'runNotificationEngine.checkAllotmentApplications'
      );

      if (localApps && localApps.length > 0) {
        // Check if one or more managed accounts received allotment
        const allottedApps = localApps.filter((app) => {
          const altStatus = (app.allotment_status || '').toUpperCase();
          const appStatus = (app.status || '').toLowerCase();
          return (
            altStatus === 'ALLOTTED' ||
            altStatus === 'PARTIALLY_ALLOTTED' ||
            appStatus === 'allotted' ||
            appStatus === 'partially allotted'
          );
        });

        const canonicalNotifIpoId =
          ((ipo as { backend_ipo_id?: string | null }).backend_ipo_id || '').trim() || ipo.id;
        const alreadyHasAllottedNotif =
          existingDedupeKeys.has(`ipo_allotment_received_${canonicalNotifIpoId}`) ||
          existingDedupeKeys.has(`ipo_allotment_received_${ipo.id}`);
        const alreadyHasAllotmentOutNotif =
          existingDedupeKeys.has(`ipo_allotment_out_${canonicalNotifIpoId}`) ||
          existingDedupeKeys.has(`ipo_allotment_out_${ipo.id}`);

        if (allottedApps.length > 0 && !alreadyHasAllottedNotif) {
          const allottedDedupe = `ipo_allotment_received_${canonicalNotifIpoId}`;
          const notifAllotted = await createDeduplicatedNotification(db, {
            type: 'ALLOTTED',
            ipo_id: canonicalNotifIpoId,
            title: `${ipoName}: Allotment Confirmed`,
            body: `Shares allotted across ${allottedApps.length} tracked application${allottedApps.length === 1 ? '' : 's'}.`,
            dedupe_key: allottedDedupe,
          }, existingDedupeKeys);
          if (notifAllotted) generatedCount++;
        } else if (allottedApps.length === 0) {
          // Only notify "Allotment Out" once per IPO when none of the tracked applications are already resolved
          const hasAlreadyCheckedApps = localApps.some((app) => {
            const altStatus = (app.allotment_status || '').toUpperCase();
            const appStatus = (app.status || '').toLowerCase();
            return altStatus === 'NOT_ALLOTTED' || appStatus === 'not allotted';
          });
          if (!hasAlreadyCheckedApps && !alreadyHasAllottedNotif && !alreadyHasAllotmentOutNotif) {
            const allotmentOutDedupe = `ipo_allotment_out_${canonicalNotifIpoId}`;
            const notifAllotmentOut = await createDeduplicatedNotification(db, {
              type: 'ALLOTTED',
              ipo_id: canonicalNotifIpoId,
              title: `${ipoName} Allotment Out`,
              body: 'Registrar results are live. Tap to check your applications.',
              dedupe_key: allotmentOutDedupe,
            }, existingDedupeKeys);
            if (notifAllotmentOut) generatedCount++;
          }
        }
      }
    }
  }

  // Advance schedule all future calendar milestones only when unauthenticated (server pushes handle signed-in users)
  if (!hasAuthenticatedPushSession) {
    await scheduleAdvanceIPONotifications(db, syncedIPOs, existingDedupeKeys);
  }

    if (newlyScheduledKeys.length > 0) {
      try {
        const updatedKeys = Array.from(new Set([...storedScheduledKeys, ...newlyScheduledKeys]))
          .filter((k) => {
            const m = k.match(/(\d{4}-\d{2}-\d{2})$/);
            return m ? m[1] >= todayStr : true;
          })
          .slice(-200);
        await safeAsyncStorage.setItem(SCHEDULED_KEYS_STORAGE_KEY, JSON.stringify(updatedKeys));
      } catch {}
    }

    probe.finish();
    return generatedCount;
  } catch (err) {
    probe.finish(err);
    throw err;
  } finally {
    probe.finish();
  }
}

// Allotment Result Notification Trigger (Strictly 1 per IPO and only when allotted)
export async function triggerAllotmentNotification(
  db: SQLiteDatabase,
  params: {
    applicationId: string;
    ipoId: string;
    ipoName: string;
    userName: string;
    allotmentStatus: string;
    allottedShares?: number;
  }
): Promise<NotificationRecord | null> {
  const statusUpper = params.allotmentStatus.toUpperCase();

  // Never emit notifications for NOT_ALLOTTED, UNKNOWN, or technical errors
  if (!['ALLOTTED', 'PARTIALLY_ALLOTTED'].includes(statusUpper)) {
    return null;
  }

  let type: NotificationType = 'ALLOTTED';
  let title = `${params.ipoName}: Allotment Confirmed`;
  let body = `${params.userName} was allotted ${params.allottedShares || 'their'} shares.`;

  if (statusUpper === 'PARTIALLY_ALLOTTED') {
    type = 'PARTIALLY_ALLOTTED';
    title = `${params.ipoName}: Partially Allotted`;
    body = `${params.userName} received partial allotment of ${params.allottedShares || 'some'} shares.`;
  }

  const dedupeKey = `ipo_allotment_received_${params.ipoId}`;

  return await createDeduplicatedNotification(db, {
    type,
    ipo_id: params.ipoId,
    application_id: params.applicationId,
    title,
    body,
    dedupe_key: dedupeKey,
  });
}

/**
 * Configures foreground notification presentation options.
 */
export function setupNotificationPresentation() {
  try {
    void getNotificationPreferences();
    const Notifications = getNotificationsModule();
    if (Notifications && typeof Notifications.setNotificationHandler === 'function') {
      Notifications.setNotificationHandler({
        handleNotification: async () => {
          const soundPref =
            cachedSoundEnabled !== null
              ? cachedSoundEnabled
              : (await safeAsyncStorage.getItem(NOTIFICATION_PREF_KEYS.SOUND)) !== 'false';
          return {
            shouldShowAlert: true,
            shouldPlaySound: soundPref,
            shouldSetBadge: false,
            shouldShowBanner: true,
            shouldShowList: true,
          };
        },
      });
    }
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] setNotificationHandler error:', err);
  }
}

export const SCHEDULED_KEYS_STORAGE_KEY = '@ipovault_scheduled_dedupe_keys';
export const PUSH_TOKEN_CACHE_KEY_PREFIX = '@ipovault_registered_push_token_';

/**
 * Registers the device push token with the IPOVault backend.
 * - Guards against web, test environments, and non-granted permissions
 * - Requests Expo push token using configured EAS project ID
 * - Caches registered token to avoid redundant network registrations
 * - Transmits to backend POST /api/v1/notifications/push-token with Bearer auth
 * - Gracefully handles failures without throwing
 */
export async function registerDevicePushTokenAsync(
  userId?: string,
  forceRefresh = false
): Promise<string | null> {
  try {
    const rnPlatform = getPlatform();
    if (rnPlatform === 'web') return null;

    // Check permission status
    const permStatus = await getNotificationPermissionStatus();
    if (!permStatus.granted) {
      if (__DEV__) console.log('[Notifications] Push token skipped (permission not granted)');
      return null;
    }

    const Notifications = getNotificationsModule();
    if (!Notifications || typeof Notifications.getExpoPushTokenAsync !== 'function') {
      return null;
    }

    const cacheKey = `${PUSH_TOKEN_CACHE_KEY_PREFIX}${userId || 'anonymous'}`;
    if (!forceRefresh) {
      const cached = await safeAsyncStorage.getItem(cacheKey);
      if (cached) {
        return cached; // Token already registered for this user session
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    let projectId = 'cee9106f-87cd-4458-86d2-46d6341a959d';
    try {
      const Constants = require('expo-constants').default;
      projectId =
        Constants?.expoConfig?.extra?.eas?.projectId ||
        Constants?.easConfig?.projectId ||
        projectId;
    } catch {}

    let pushTokenData: any = null;
    try {
      pushTokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    } catch (tokenErr) {
      if (__DEV__) console.warn('[Notifications] getExpoPushTokenAsync failed:', tokenErr);
      return null;
    }

    const token = typeof pushTokenData === 'string' ? pushTokenData : pushTokenData?.data || null;
    if (!token) return null;

    // Register with backend if user session is active
    const authHeaders = await getAuthHeaders();
    if (authHeaders.Authorization) {
      try {
        const apiClient = new ApiClient({
          baseUrl: API_BASE_URL || 'https://api.getipovault.in',
        });
        await apiClient.post(
          ENDPOINTS.PUSH_TOKEN,
          { token, platform: rnPlatform },
          authHeaders
        );
      } catch (apiErr) {
        if (__DEV__) console.warn('[Notifications] Push token backend registration error:', apiErr);
        // Do not cache token if backend transmission failed for authenticated user so it retries
        return token;
      }
    }

    await safeAsyncStorage.setItem(cacheKey, token);
    return token;
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] registerDevicePushTokenAsync error:', err);
    return null;
  }
}

/**
 * Attaches a listener for native Expo/FCM push token rotation events.
 * Automatically synchronizes updated token with backend.
 */
export function setupPushTokenRefreshListener(userId?: string) {
  try {
    const Notifications = getNotificationsModule();
    if (Notifications && typeof Notifications.addPushTokenListener === 'function') {
      const subscription = Notifications.addPushTokenListener((tokenData: any) => {
        const token = typeof tokenData === 'string' ? tokenData : tokenData?.data;
        if (token) {
          registerDevicePushTokenAsync(userId, true).catch(() => {});
        }
      });
      return subscription;
    }
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] setupPushTokenRefreshListener error:', err);
  }
  return null;
}

/**
 * Unregisters the device push token on logout / account switch.
 * - Deactivates the token mapping on the backend for this user
 * - Clears the local storage cache key
 */
export async function unregisterDevicePushTokenAsync(userId?: string): Promise<boolean> {
  try {
    const cacheKey = `${PUSH_TOKEN_CACHE_KEY_PREFIX}${userId || 'anonymous'}`;
    const token = await safeAsyncStorage.getItem(cacheKey);
    if (!token) return true;

    const authHeaders = await getAuthHeaders();
    if (authHeaders.Authorization) {
      const apiClient = new ApiClient({
        baseUrl: API_BASE_URL || 'https://api.getipovault.in',
      });
      await apiClient.delete(
        `${ENDPOINTS.PUSH_TOKEN}/${encodeURIComponent(token)}`,
        undefined,
        authHeaders
      );
    }

    await safeAsyncStorage.removeItem(cacheKey);
    return true;
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] unregisterDevicePushTokenAsync error:', err);
    return false;
  }
}

// ── Deep Linking & Notification Tap Routing ───────────────────────────────────

export interface NotificationRoutingTarget {
  pathname: string;
  params?: Record<string, any>;
}

/**
 * Resolves the destination route based on notification category and identifier availability.
 * - Allotment notifications → /allotment-checker (or /applications if missing ipoId)
 * - IPO-related notifications → /ipo-details (or /notifications if missing ipoId)
 * - General/unclassified notifications → /notifications safe fallback
 */
export function resolveNotificationRoute(data?: Record<string, any> | null): NotificationRoutingTarget {
  if (!data || typeof data !== 'object') {
    return { pathname: '/notifications' };
  }

  const rawType = typeof data.type === 'string' ? data.type.trim().toUpperCase() : '';
  const candidateId = data.ipoId || data.ipo_id || data.id;
  const rawIpoId = typeof candidateId === 'string' && candidateId.trim().length > 0 ? candidateId.trim() : null;
  const rawSymbol = typeof data.symbol === 'string' && data.symbol.trim().length > 0 ? data.symbol.trim() : undefined;

  const isAllotmentType =
    rawType === 'ALLOTTED' ||
    rawType === 'PARTIALLY_ALLOTTED' ||
    rawType === 'NOT_ALLOTTED' ||
    rawType === 'ALLOTTED_RESULT_AVAILABLE' ||
    rawType === 'IPO_ALLOTMENT_OUT' ||
    rawType === 'IPO_ALLOTMENT_EXPECTED';

  if (isAllotmentType) {
    if (rawIpoId) {
      return {
        pathname: '/allotment-checker',
        params: { ipoId: rawIpoId, ...(rawSymbol ? { symbol: rawSymbol } : {}) },
      };
    }
    return { pathname: '/applications' };
  }

  const isIpoType =
    rawType === 'NEW_IPO' ||
    rawType === 'IPO_OPEN' ||
    rawType === 'IPO_OPENED' ||
    rawType === 'IPO_CLOSED' ||
    rawType === 'IPO_CLOSING_SOON' ||
    rawType === 'IPO_CLOSING_TODAY' ||
    rawType === 'IPO_LISTING_SOON' ||
    rawType === 'IPO_LISTING_TODAY' ||
    rawType === 'IPO_LISTED_PRICE' ||
    rawType === 'IPO_DATA_CHANGED' ||
    rawType === 'GMP_CHANGE' ||
    rawType === 'RADAR_UPGRADE';

  if (isIpoType) {
    if (rawIpoId) {
      return {
        pathname: '/ipo-details',
        params: { id: rawIpoId },
      };
    }
    return { pathname: '/notifications' };
  }

  // Fallback if data has a valid IPO ID but no recognized type
  if (rawIpoId) {
    return {
      pathname: '/ipo-details',
      params: { id: rawIpoId },
    };
  }

  return { pathname: '/notifications' };
}

// ── Duplicate Response Tracking ───────────────────────────────────────────────
const processedResponseIds = new Set<string>();

export function isNotificationResponseProcessed(responseId: string): boolean {
  return processedResponseIds.has(responseId);
}

export function __resetProcessedNotificationResponsesForTest(): void {
  processedResponseIds.clear();
}

export function getNotificationResponseIdentifier(response: any): string | null {
  if (!response) return null;
  const reqId = response?.notification?.request?.identifier;
  if (typeof reqId === 'string' && reqId.trim()) {
    return reqId.trim();
  }
  const date = response?.notification?.date;
  if (date) {
    return `resp-date-${date}`;
  }
  const contentData = response?.notification?.request?.content?.data;
  if (contentData && typeof contentData === 'object') {
    try {
      return `resp-data-${JSON.stringify(contentData)}`;
    } catch {}
  }
  return null;
}

/**
 * Processes a single notification tap response (cold start or live listener).
 * Returns true if navigation was triggered, false if skipped/already processed.
 */
export async function handleNotificationResponse(response: any, router: any): Promise<boolean> {
  if (!response) return false;

  const responseId = getNotificationResponseIdentifier(response);
  if (responseId && processedResponseIds.has(responseId)) {
    if (__DEV__) {
      console.log(`[Notifications] Response already processed: ${responseId}`);
    }
    return false;
  }

  if (responseId) {
    processedResponseIds.add(responseId);
    if (processedResponseIds.size > 100) {
      const oldest = Array.from(processedResponseIds).slice(0, 50);
      for (const id of oldest) {
        processedResponseIds.delete(id);
      }
    }
  }

  const data = response?.notification?.request?.content?.data;
  const target = resolveNotificationRoute(data);

  if (router && typeof router.push === 'function') {
    try {
      router.push({
        pathname: target.pathname,
        ...(target.params ? { params: target.params } : {}),
      } as any);
      return true;
    } catch (err) {
      if (__DEV__) console.warn('[Notifications] Navigation error on response:', err);
    }
  }

  return false;
}

let coldStartChecked = false;

export function __resetColdStartForTest(): void {
  coldStartChecked = false;
}

/**
 * Handles cold-start notification response when the application is launched from a terminated state
 * via a notification tap. Guaranteed to run only once per app session.
 */
export async function handleColdStartNotificationResponse(router: any): Promise<boolean> {
  if (coldStartChecked) return false;
  coldStartChecked = true;

  try {
    const Notifications = getNotificationsModule();
    if (Notifications && typeof Notifications.getLastNotificationResponseAsync === 'function') {
      const lastResponse = await Notifications.getLastNotificationResponseAsync();
      if (lastResponse) {
        return await handleNotificationResponse(lastResponse, router);
      }
    }
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] Cold-start response error:', err);
  }
  return false;
}

/**
 * Attaches notification response listener for deep linking on tap.
 * Evaluates cold-start response on initial attach and manages runtime listener.
 */
export function setupNotificationResponseListener(router: any) {
  try {
    // 1. Process cold-start response if app was opened via notification tap
    handleColdStartNotificationResponse(router).catch(() => {});

    // 2. Attach runtime listener for foreground/background response taps
    const Notifications = getNotificationsModule();
    if (Notifications && typeof Notifications.addNotificationResponseReceivedListener === 'function') {
      const subscription = Notifications.addNotificationResponseReceivedListener((response: any) => {
        handleNotificationResponse(response, router).catch(() => {});
      });
      return subscription;
    }
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] setupNotificationResponseListener error:', err);
  }
  return null;
}

/**
 * Listens for arriving push notifications while app is running and triggers
 * an inbox sync refresh so remote notifications appear immediately in the Inbox.
 */
export function setupForegroundNotificationReceivedListener(onReceive?: () => void) {
  try {
    const Notifications = getNotificationsModule();
    if (Notifications && typeof Notifications.addNotificationReceivedListener === 'function') {
      return Notifications.addNotificationReceivedListener(() => {
        backendSyncEmitter.notifyChange('push_received');
        onReceive?.();
      });
    }
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] setupForegroundNotificationReceivedListener error:', err);
  }
  return null;
}

function mapBackendNotificationTypeToLocal(
  backendType: string,
  metadata?: Record<string, any> | null,
  title?: string,
): NotificationType {
  const eventKind = typeof metadata?.eventKind === 'string' ? metadata.eventKind.toUpperCase() : '';
  const titleLower = (title || '').toLowerCase();

  if (eventKind === 'NEW_IPO' || titleLower.startsWith('new ipo:')) {
    return 'NEW_IPO';
  }
  if (eventKind === 'IPO_CLOSING_TODAY' || titleLower.startsWith('last day:')) {
    return 'IPO_CLOSING_TODAY';
  }
  if (eventKind === 'IPO_ALLOTMENT_EXPECTED' || titleLower.includes('allotment expected')) {
    return 'IPO_ALLOTMENT_EXPECTED';
  }
  if (eventKind === 'IPO_LISTED_PRICE' || titleLower.includes('listed at ₹')) {
    return 'IPO_LISTED_PRICE';
  }
  if (eventKind === 'IPO_LISTING_TODAY' || titleLower.endsWith('lists today')) {
    return 'IPO_LISTING_TODAY';
  }

  switch ((backendType || '').toUpperCase()) {
    case 'ALLOTTED_RESULT_AVAILABLE':
      return 'ALLOTTED';
    case 'IPO_OPENED':
      return 'IPO_OPEN';
    case 'IPO_CLOSED':
      return 'IPO_CLOSING_TODAY';
    case 'IPO_LISTING_SOON':
      return 'IPO_LISTING_TODAY';
    default:
      return 'NEW_IPO';
  }
}

/**
 * Pulls recent backend notifications into local SQLite cleanly (deduplicated against local entries),
 * prunes old read entries (> 60 days), and refreshes NotificationContext.
 */
export async function syncBackendNotificationsToLocal(db: SQLiteDatabase): Promise<number> {
  if (!db) return 0;
  try {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) return 0;

    const apiClient = new ApiClient({
      baseUrl: API_BASE_URL || 'https://api.getipovault.in',
      timeoutMs: 8000,
    });
    const res = await apiClient.get<{
      items?: Array<{
        id: string;
        type: string;
        title: string;
        message: string;
        relatedEntityId?: string | null;
        metadata?: Record<string, any> | null;
        isRead?: boolean;
        readAt?: string | null;
        createdAt?: string;
      }>;
    }>(ENDPOINTS.NOTIFICATIONS, { limit: 50 }, authHeaders);

    const remoteItems = res.data?.items;
    if (!Array.isArray(remoteItems)) return 0;

    const existingRows = await safeGetAllAsync<{ id: string; dedupe_key: string; read_at: string | null }>(
      db,
      'SELECT id, dedupe_key, read_at FROM notifications',
      [],
      'syncBackendNotificationsToLocal.existing',
    );
    const existingIds = new Set((existingRows || []).map((r) => r.id));
    const existingDedupe = new Set((existingRows || []).map((r) => r.dedupe_key));

    let insertedCount = 0;
    let updatedCount = 0;

    for (const item of remoteItems) {
      if (!item?.id) continue;
      const ipoId =
        item.relatedEntityId ||
        (item.metadata && typeof item.metadata.ipoId === 'string' ? item.metadata.ipoId : null);

      const localType = mapBackendNotificationTypeToLocal(
        item.type,
        item.metadata,
        item.title,
      );
      const isAllotmentOutTitle = (item.title || '').toLowerCase().includes('allotment out');
      const semanticDedupeKey =
        localType === 'IPO_ALLOTMENT_EXPECTED' && ipoId
          ? `ipo_allotment_expected_${ipoId}`
          : item.type === 'ALLOTTED_RESULT_AVAILABLE' && ipoId
            ? isAllotmentOutTitle
              ? `ipo_allotment_out_${ipoId}`
              : `ipo_allotment_received_${ipoId}`
          : localType === 'NEW_IPO' && ipoId
            ? `new_ipo_${ipoId}`
            : localType === 'IPO_LISTING_TODAY' && ipoId
              ? `ipo_listing_today_${ipoId}`
              : localType === 'IPO_LISTED_PRICE' && ipoId
                ? `ipo_listed_price_${ipoId}`
                : `backend_${item.id}`;

      if (existingIds.has(item.id)) {
        if (item.isRead && item.readAt) {
          const cur = existingRows.find((r) => r.id === item.id);
          if (cur && !cur.read_at) {
            await safeRunAsync(
              db,
              'UPDATE notifications SET read_at = ? WHERE id = ?',
              [item.readAt, item.id],
              'syncBackendNotificationsToLocal.markRead',
            );
            updatedCount++;
          }
        }
        continue;
      }

      if (existingDedupe.has(semanticDedupeKey) || existingDedupe.has(`backend_${item.id}`)) {
        continue;
      }

      if (
        isAllotmentOutTitle &&
        ipoId &&
        existingDedupe.has(`ipo_allotment_received_${ipoId}`)
      ) {
        continue;
      }

      const createdAt = item.createdAt || new Date().toISOString();
      const readAt = item.isRead ? item.readAt || createdAt : null;

      await safeRunAsync(
        db,
        `INSERT OR IGNORE INTO notifications (id, type, ipo_id, application_id, title, body, created_at, read_at, delivered_at, dedupe_key)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
        [
          item.id,
          localType,
          ipoId,
          item.title || 'Notification',
          item.message || '',
          createdAt,
          readAt,
          createdAt,
          semanticDedupeKey,
        ],
        'syncBackendNotificationsToLocal.insert',
      );
      existingIds.add(item.id);
      existingDedupe.add(semanticDedupeKey);
      insertedCount++;
    }

    // Prune read notifications older than 60 days to keep SQLite small
    const sixtyDaysAgoIso = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
    await safeRunAsync(
      db,
      'DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < ?',
      [sixtyDaysAgoIso],
      'syncBackendNotificationsToLocal.prune',
    ).catch(() => {});

    if (insertedCount > 0 || updatedCount > 0) {
      backendSyncEmitter.notifyChange('notifications');
    }
    return insertedCount;
  } catch (err) {
    if (__DEV__) console.warn('[Notifications] syncBackendNotificationsToLocal error:', err);
    return 0;
  }
}

export async function markBackendNotificationRead(id: string): Promise<void> {
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return;
  }
  try {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) return;
    const apiClient = new ApiClient({
      baseUrl: API_BASE_URL || 'https://api.getipovault.in',
      timeoutMs: 8000,
    });
    await apiClient.post(ENDPOINTS.NOTIFICATION_READ(id), {}, authHeaders);
  } catch {}
}

export async function markAllBackendNotificationsRead(): Promise<void> {
  try {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) return;
    const apiClient = new ApiClient({
      baseUrl: API_BASE_URL || 'https://api.getipovault.in',
      timeoutMs: 8000,
    });
    await apiClient.post(ENDPOINTS.NOTIFICATION_READ_ALL, {}, authHeaders);
  } catch {}
}

