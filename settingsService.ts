import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { HUB_ID, isOwnerRole, type AppSettings, type UserRole } from '../types';
import { sanitizeIdempotencyKey } from './accountingEngine';
import {
  listOutboxRecords,
  markOutboxSynced,
  releaseOutboxReservation,
  reserveOutboxOperation,
  setLastSyncTimestampMs,
  type OutboxRecord,
} from './offlineOutbox';
import {
  DEFAULT_APP_SETTINGS,
  SETTINGS_DOC_ID,
  mergeAppSettings,
  validateAndNormalizeAppSettings,
} from './settingsEngine';

const DISPLAY_PREFS_STORAGE_KEY = 'yahya_hub_display_prefs_v1';

/**
 * Caches ONLY non-security UI display preferences (appearance, regional, preferences)
 * locally so theme/language load smoothly before Firestore connects.
 * Representative security permissions are NEVER read from localStorage.
 */
export function cacheNonSecurityDisplaySettings(settings: AppSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const safePayload = {
      appearance: settings.appearance,
      regional: settings.regional,
      preferences: settings.preferences,
    };
    localStorage.setItem(DISPLAY_PREFS_STORAGE_KEY, JSON.stringify(safePayload));
  } catch {
    // Ignore storage unavailability
  }
}

export function loadCachedDisplayFallback(): AppSettings {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_APP_SETTINGS;
    const raw = localStorage.getItem(DISPLAY_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_APP_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return mergeAppSettings({
      appearance: parsed.appearance,
      regional: parsed.regional,
      preferences: parsed.preferences,
    });
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export interface SaveAppSettingsResult {
  status: 'saved' | 'queued_offline';
  settings: AppSettings;
}

export async function saveAppSettings(params: {
  userId: string;
  role: UserRole;
  settings: AppSettings;
  isOffline?: boolean;
  idempotencyKey?: string;
}): Promise<SaveAppSettingsResult> {
  const { userId, role, settings, isOffline } = params;
  if (!isOwnerRole(role)) {
    throw new Error('Only the Owner can modify application settings.');
  }

  const normalized = validateAndNormalizeAppSettings({
    ...settings,
    updatedBy: userId,
  });

  cacheNonSecurityDisplaySettings(normalized);

  const key = sanitizeIdempotencyKey(params.idempotencyKey || `set_${Date.now()}`);
  const reserved = await reserveOutboxOperation({
    idempotencyKey: key,
    kind: 'SETTINGS',
    label: 'Application Settings Update',
    targetDocId: SETTINGS_DOC_ID,
    status: 'pending',
    createdAtMs: Date.now(),
    settingsPayload: {
      userId,
      role,
      settings: normalized,
    },
  });

  const offlineNow =
    Boolean(isOffline) || (typeof navigator !== 'undefined' && !navigator.onLine);

  if (offlineNow) {
    return {
      status: 'queued_offline',
      settings: normalized,
    };
  }

  const settingsRef = doc(db, 'app_settings', SETTINGS_DOC_ID);
  try {
    await setDoc(settingsRef, {
      ...normalized,
      settingsId: SETTINGS_DOC_ID,
      hubId: HUB_ID,
      updatedBy: userId,
      updatedAt: serverTimestamp(),
    });
    if (reserved) {
      await markOutboxSynced(key);
    }
    setLastSyncTimestampMs(Date.now());
    return {
      status: 'saved',
      settings: normalized,
    };
  } catch (error) {
    const msg =
      error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    const isNetworkOffline =
      msg.includes('offline') ||
      msg.includes('unavailable') ||
      msg.includes('network');
    if (isNetworkOffline) {
      return {
        status: 'queued_offline',
        settings: normalized,
      };
    }
    if (reserved) {
      await releaseOutboxReservation(key);
    }
    handleFirestoreError(error, OperationType.WRITE, `app_settings/${SETTINGS_DOC_ID}`);
  }
}

export async function reconcilePendingSettingsOutbox(
  records?: OutboxRecord[]
): Promise<number> {
  const all = records || (await listOutboxRecords());
  const pendingSettings = all
    .filter((r) => r.kind === 'SETTINGS' && r.status === 'pending' && r.settingsPayload)
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  if (pendingSettings.length === 0) return 0;

  const latest = pendingSettings[pendingSettings.length - 1];
  const payload = latest.settingsPayload;
  if (!payload || !isOwnerRole(payload.role)) {
    return 0;
  }

  const normalized = validateAndNormalizeAppSettings({
    ...payload.settings,
    updatedBy: payload.userId,
  });

  await setDoc(doc(db, 'app_settings', SETTINGS_DOC_ID), {
    ...normalized,
    settingsId: SETTINGS_DOC_ID,
    hubId: HUB_ID,
    updatedBy: payload.userId,
    updatedAt: serverTimestamp(),
  });

  for (const item of pendingSettings) {
    await markOutboxSynced(item.idempotencyKey);
  }
  setLastSyncTimestampMs(Date.now());
  return pendingSettings.length;
}

export function safePlayNotificationBeep(settings?: AppSettings): void {
  if (!settings?.preferences?.enableSoundNotifications) return;
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    gain.gain.setValueAtTime(0.04, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
    osc.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // Audio playback restricted or unavailable
  }
}
