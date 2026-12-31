import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cacheOverLimit,
  formatBytes,
  loadStoragePrefs,
  saveStoragePrefs,
  totalUsedBytes,
} from '../src/services/storageInfo.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  };
}

describe('storage settings 1.0.31', () => {
  it('version at least 1.0.31/430', () => {
    const g = read('android/app/build.gradle');
    expect(g).toMatch(/appVersionName = '1\.0\.(3[1-9]|[4-9][0-9])'/);
    expect(Number(g.match(/appVersionCode = (\d+)/)[1])).toBeGreaterThanOrEqual(430);
  });

  it('formats bytes honestly', () => {
    expect(formatBytes(null)).toBe('Unavailable');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe('2.0 GB');
  });

  it('prefs default 500 MB auto-clear on, invalid limit rejected', () => {
    const storage = fakeStorage();
    expect(loadStoragePrefs(storage)).toEqual({ autoClearCache: true, cacheLimitMB: 500 });
    expect(saveStoragePrefs({ autoClearCache: false, cacheLimitMB: 999 }, storage))
      .toEqual({ autoClearCache: false, cacheLimitMB: 500 });
    expect(loadStoragePrefs(storage)).toEqual({ autoClearCache: false, cacheLimitMB: 500 });
    saveStoragePrefs({ autoClearCache: true, cacheLimitMB: 250 }, storage);
    expect(loadStoragePrefs(storage).cacheLimitMB).toBe(250);
  });

  it('total and over-limit only from real numbers', () => {
    expect(totalUsedBytes(null)).toBeNull();
    expect(totalUsedBytes({ cacheBytes: 10, appDataBytes: 5, tempBytes: null })).toBe(15);
    const prefs = { autoClearCache: true, cacheLimitMB: 100 };
    expect(cacheOverLimit({ cacheBytes: 101 * 1024 * 1024 }, prefs)).toBe(true);
    expect(cacheOverLimit({ cacheBytes: 50 * 1024 * 1024 }, prefs)).toBe(false);
    expect(cacheOverLimit({ cacheBytes: 999 * 1024 * 1024 }, { ...prefs, autoClearCache: false })).toBe(false);
  });

  it('no downloads or uploads in storage UI', () => {
    const ui = read('src/components/AppSettingsSections.jsx');
    const storageSection = ui.slice(ui.indexOf('StorageSettingsSection'));
    expect(storageSection).not.toMatch(/My uploads|Downloads|Download songs/);
    expect(storageSection).toContain('Auto-clear cache');
    expect(storageSection).toContain('Temp files');
    expect(storageSection).toContain('App data');
  });

  it('native bridge measures and clears only cache/temp dirs', () => {
    const bridge = read('android/app/src/main/java/in/sumitjaiswal/duet/DuetNativeBridge.java');
    expect(bridge).toContain('getStorageInfo');
    expect(bridge).toContain('clearAppCache');
    expect(bridge).toContain('clearTempFiles');
    expect(bridge).toContain('StatFs');
    // Clear paths never touch filesDir root / shared_prefs / databases.
    const clearCacheBody = bridge.slice(bridge.indexOf('public String clearAppCache'));
    expect(clearCacheBody.slice(0, 700)).not.toContain('getFilesDir()');
    expect(clearCacheBody.slice(0, 700)).not.toContain('shared_prefs');
  });

  it('settings list renders storage section', () => {
    const history = read('src/components/SettingsPages.jsx');
    expect(history).toContain('<StorageSettingsSection />');
    expect(history).toContain("tab === 'storage'"); // storage only in Privacy & Storage
  });
});
