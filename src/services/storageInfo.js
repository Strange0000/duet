/**
 * Storage measurements for Settings → Storage (1.0.31).
 * No Downloads, no My Uploads — cache + app data + temp only.
 *
 * Android: real bytes from the native bridge (cacheDir / filesDir /
 * StatFs). Web: navigator.storage.estimate() + localStorage size,
 * with phone free space honestly unavailable.
 * Clearing only ever happens from a user tap in the UI.
 */

export const STORAGE_PREFS_KEY = 'duet-storage-prefs';
export const CACHE_LIMIT_OPTIONS_MB = [100, 250, 500, 1000, 2000];
export const DEFAULT_STORAGE_PREFS = { autoClearCache: true, cacheLimitMB: 500 };

export function loadStoragePrefs(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(STORAGE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_STORAGE_PREFS };
    const parsed = JSON.parse(raw);
    return {
      autoClearCache: parsed.autoClearCache !== false,
      cacheLimitMB: CACHE_LIMIT_OPTIONS_MB.includes(parsed.cacheLimitMB)
        ? parsed.cacheLimitMB
        : DEFAULT_STORAGE_PREFS.cacheLimitMB,
    };
  } catch {
    return { ...DEFAULT_STORAGE_PREFS };
  }
}

export function saveStoragePrefs(prefs, storage = globalThis.localStorage) {
  const clean = {
    autoClearCache: prefs?.autoClearCache !== false,
    cacheLimitMB: CACHE_LIMIT_OPTIONS_MB.includes(prefs?.cacheLimitMB)
      ? prefs.cacheLimitMB
      : DEFAULT_STORAGE_PREFS.cacheLimitMB,
  };
  try { storage?.setItem(STORAGE_PREFS_KEY, JSON.stringify(clean)); } catch { /* private mode */ }
  return clean;
}

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return 'Unavailable';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = units[0];
  for (let i = 1; i < units.length && value >= 1024; i += 1) {
    value /= 1024;
    unit = units[i];
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

function nativeBridge() {
  return typeof window !== 'undefined' ? window.DuetNative ?? null : null;
}

function localStorageBytes(storage = globalThis.localStorage) {
  try {
    let total = 0;
    for (let i = 0; i < (storage?.length ?? 0); i += 1) {
      const key = storage.key(i);
      const value = storage.getItem(key) ?? '';
      total += (key.length + value.length) * 2; // UTF-16
    }
    return total;
  } catch {
    return null;
  }
}

/**
 * Returns { source: 'android'|'web', cacheBytes, appDataBytes,
 * tempBytes|null, phoneFreeBytes|null, phoneTotalBytes|null }.
 * null = honestly unavailable on this platform.
 */
export async function measureStorage() {
  const bridge = nativeBridge();
  if (bridge?.getStorageInfo) {
    try {
      const info = JSON.parse(bridge.getStorageInfo());
      if (info && typeof info.cacheBytes === 'number') {
        return {
          source: 'android',
          cacheBytes: info.cacheBytes,
          appDataBytes: info.appDataBytes ?? null,
          tempBytes: info.tempBytes ?? null,
          phoneFreeBytes: info.phoneFreeBytes ?? null,
          phoneTotalBytes: info.phoneTotalBytes ?? null,
        };
      }
    } catch { /* fall through to web estimate */ }
  }
  let usage = null;
  let quota = null;
  try {
    const estimate = await navigator.storage?.estimate?.();
    usage = estimate?.usage ?? null;
    quota = estimate?.quota ?? null;
  } catch { /* unavailable */ }
  const appDataBytes = localStorageBytes();
  const cacheBytes = usage !== null && appDataBytes !== null
    ? Math.max(0, usage - appDataBytes)
    : usage;
  return {
    source: 'web',
    cacheBytes,
    appDataBytes,
    tempBytes: null,
    phoneFreeBytes: null,
    phoneTotalBytes: quota,
  };
}

export function totalUsedBytes(info) {
  if (!info) return null;
  const parts = [info.cacheBytes, info.appDataBytes, info.tempBytes]
    .filter((n) => typeof n === 'number');
  return parts.length ? parts.reduce((a, b) => a + b, 0) : null;
}

/** User-tapped clear. Returns freed bytes, or null if unavailable. */
export async function clearCache() {
  const bridge = nativeBridge();
  if (bridge?.clearAppCache) {
    try {
      const result = JSON.parse(bridge.clearAppCache());
      return typeof result?.freedBytes === 'number' ? result.freedBytes : null;
    } catch { return null; }
  }
  try {
    if (!('caches' in globalThis)) return null;
    const keys = await caches.keys();
    let freed = 0;
    for (const key of keys) {
      const cache = await caches.open(key);
      const requests = await cache.keys();
      for (const request of requests) {
        const response = await cache.match(request);
        const blob = response ? await response.clone().blob().catch(() => null) : null;
        if (blob) freed += blob.size;
      }
      await caches.delete(key);
    }
    return freed;
  } catch {
    return null;
  }
}

/** User-tapped temp clear (Android only). Returns freed bytes or null. */
export async function clearTempFiles() {
  const bridge = nativeBridge();
  if (!bridge?.clearTempFiles) return null;
  try {
    const result = JSON.parse(bridge.clearTempFiles());
    return typeof result?.freedBytes === 'number' ? result.freedBytes : null;
  } catch {
    return null;
  }
}

export function cacheOverLimit(info, prefs) {
  if (!info || typeof info.cacheBytes !== 'number' || !prefs?.autoClearCache) return false;
  return info.cacheBytes > prefs.cacheLimitMB * 1024 * 1024;
}
