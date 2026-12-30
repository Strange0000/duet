// @vitest-environment jsdom
// Improvements A (2026-12-30): in-app update check states, app-icon
// shortcut deep links, reduce-motion + font-size settings.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkAndroidUpdate,
  checkAndroidUpdateStatus,
  parseAppDeepLink,
  parseShortcutDeepLink,
  safeApkDownloadUrl,
} from '../src/services/nativePlatform.js';
import {
  applyAccessibilityPrefs,
  effectiveReduceMotion,
  loadAccessibilityPrefs,
  normalizeAccessibilityPrefs,
  saveAccessibilityPrefs,
} from '../src/services/accessibility.js';
import { parseAndroidVersion } from '../scripts/fetch-downloads.mjs';
import {
  AccessibilitySettingsSection,
  AppUpdateSettingsSection,
} from '../src/components/AppSettingsSections.jsx';
import KaraokeEntry, { KARAOKE_INTENT_KEY } from '../src/components/KaraokeEntry.jsx';

const manifestFetch = (data) => vi.fn().mockResolvedValue({ ok: true, json: async () => data });

describe('update check states', () => {
  it('reports update-available with current vs latest and the APK url', async () => {
    const status = await checkAndroidUpdateStatus({
      fetchImpl: manifestFetch({ android: true, androidVersion: '1.0.7', androidUrl: '/downloads/Duet.apk' }),
      currentVersion: '1.0.6',
    });
    expect(status).toEqual({
      state: 'update-available',
      currentVersion: '1.0.6',
      latestVersion: '1.0.7',
      downloadUrl: 'https://duet-music-app.pages.dev/downloads/Duet.apk',
    });
    // Back-compat wrapper used by the launch check/banner.
    await expect(checkAndroidUpdate({
      fetchImpl: manifestFetch({ android: true, androidVersion: '1.0.7' }),
      currentVersion: '1.0.6',
    })).resolves.toMatchObject({ latestVersion: '1.0.7' });
  });

  it('is honest about up-to-date, offline and unpublished states', async () => {
    await expect(checkAndroidUpdateStatus({
      fetchImpl: manifestFetch({ android: true, androidVersion: '1.0.6' }),
      currentVersion: '1.0.6',
    })).resolves.toMatchObject({ state: 'up-to-date', latestVersion: '1.0.6' });

    await expect(checkAndroidUpdateStatus({
      fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
      currentVersion: '1.0.6',
    })).resolves.toMatchObject({ state: 'offline', latestVersion: null });

    // Manifest reachable but no Android version published in it yet
    // (the pre-improvements-A manifest shape).
    await expect(checkAndroidUpdateStatus({
      fetchImpl: manifestFetch({ windows: true, android: true }),
      currentVersion: '1.0.6',
    })).resolves.toMatchObject({ state: 'unavailable', latestVersion: null });

    await expect(checkAndroidUpdateStatus({
      fetchImpl: vi.fn().mockResolvedValue({ ok: false }),
      currentVersion: '1.0.6',
    })).resolves.toMatchObject({ state: 'unavailable' });

    // Wrapper stays null for every non-update state (no banner/toast).
    await expect(checkAndroidUpdate({
      fetchImpl: manifestFetch({ android: true, androidVersion: '1.0.6' }),
      currentVersion: '1.0.6',
    })).resolves.toBeNull();
  });

  it('web build (no current version) shows latest without claiming an update', async () => {
    await expect(checkAndroidUpdateStatus({
      fetchImpl: manifestFetch({ android: true, androidVersion: 'v1.0.7' }),
      currentVersion: null,
    })).resolves.toMatchObject({ state: 'latest-known', currentVersion: null, latestVersion: '1.0.7' });
  });

  it('only ever links a Duet-hosted APK, whatever the manifest says', () => {
    expect(safeApkDownloadUrl('https://evil.example/Duet.apk'))
      .toBe('https://duet-music-app.pages.dev/downloads/Duet.apk');
    expect(safeApkDownloadUrl('http://duet-music-app.pages.dev/downloads/Duet.apk'))
      .toBe('https://duet-music-app.pages.dev/downloads/Duet.apk');
    expect(safeApkDownloadUrl('/downloads/Duet-1.0.7.apk'))
      .toBe('https://duet-music-app.pages.dev/downloads/Duet-1.0.7.apk');
    expect(safeApkDownloadUrl(undefined))
      .toBe('https://duet-music-app.pages.dev/downloads/Duet.apk');
  });

  it('fetch-downloads parses the Android version from the APK asset name only', () => {
    expect(parseAndroidVersion('Duet-1.0.7.apk')).toBe('1.0.7');
    expect(parseAndroidVersion('duet_1.0.6-release.apk')).toBe('1.0.6');
    expect(parseAndroidVersion('Duet.apk')).toBeNull();
    expect(parseAndroidVersion(undefined)).toBeNull();
  });
});

describe('app-icon shortcut deep links', () => {
  it('routes create/join/karaoke and rejects everything else', () => {
    expect(parseShortcutDeepLink('in.sumitjaiswal.duet://shortcut/create')).toBe('/studio/create');
    expect(parseShortcutDeepLink('in.sumitjaiswal.duet://shortcut/join')).toBe('/studio/join');
    expect(parseShortcutDeepLink('in.sumitjaiswal.duet://shortcut/karaoke')).toBe('/studio/karaoke');
    expect(parseShortcutDeepLink('in.sumitjaiswal.duet://shortcut/admin')).toBeNull();
    expect(parseShortcutDeepLink('in.sumitjaiswal.duet://auth-callback')).toBeNull();
    expect(parseShortcutDeepLink('https://evil.example/shortcut/create')).toBeNull();
    // Cold-start launch URLs go through parseAppDeepLink.
    expect(parseAppDeepLink('in.sumitjaiswal.duet://shortcut/karaoke')).toBe('/studio/karaoke');
    expect(parseAppDeepLink('https://duet-music-app.pages.dev/room/ABC234')).toBe('/room/ABC234');
  });
});

describe('accessibility prefs', () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
    document.documentElement.removeAttribute('style');
    delete document.documentElement.dataset.duetReduceMotion;
    delete document.documentElement.dataset.duetFontSize;
  });

  it('defaults to following the system and medium font', () => {
    expect(normalizeAccessibilityPrefs(null)).toEqual({ reduceMotion: null, fontSize: 'm' });
    expect(normalizeAccessibilityPrefs({ reduceMotion: 'yes', fontSize: 'xl' }))
      .toEqual({ reduceMotion: null, fontSize: 'm' });
    const reducedWin = { matchMedia: () => ({ matches: true }) };
    const fullWin = { matchMedia: () => ({ matches: false }) };
    expect(effectiveReduceMotion({ reduceMotion: null }, reducedWin)).toBe(true);
    expect(effectiveReduceMotion({ reduceMotion: null }, fullWin)).toBe(false);
    // Explicit choice wins over the system both ways.
    expect(effectiveReduceMotion({ reduceMotion: false }, reducedWin)).toBe(false);
    expect(effectiveReduceMotion({ reduceMotion: true }, fullWin)).toBe(true);
  });

  it('persists and applies class, dataset and root font size', () => {
    saveAccessibilityPrefs({ reduceMotion: true, fontSize: 'l' });
    expect(loadAccessibilityPrefs()).toEqual({ reduceMotion: true, fontSize: 'l' });
    const applied = applyAccessibilityPrefs(loadAccessibilityPrefs());
    expect(applied.reduceMotionEffective).toBe(true);
    expect(document.documentElement.classList.contains('duet-reduce-motion')).toBe(true);
    expect(document.documentElement.dataset.duetFontSize).toBe('l');
    expect(document.documentElement.style.fontSize).toBe('17px');

    applyAccessibilityPrefs({ reduceMotion: false, fontSize: 's' });
    expect(document.documentElement.classList.contains('duet-reduce-motion')).toBe(false);
    expect(document.documentElement.style.fontSize).toBe('15px');
  });
});

async function render(node) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(node));
  return {
    container,
    cleanup: () => {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    },
  };
}

describe('settings sections UI', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.documentElement.className = '';
    document.documentElement.removeAttribute('style');
  });

  it('reduce-motion toggle and font-size picker persist + apply', async () => {
    const { container, cleanup } = await render(<AccessibilitySettingsSection />);
    try {
      expect(container.textContent).toContain('Reduce motion');
      expect(container.textContent).toContain('Following your device setting');
      const toggle = container.querySelector('[role="switch"]');
      await act(async () => toggle.click());
      expect(loadAccessibilityPrefs().reduceMotion).toBe(true);
      expect(document.documentElement.classList.contains('duet-reduce-motion')).toBe(true);

      const large = container.querySelector('[data-font-size-option="l"]');
      await act(async () => large.click());
      expect(loadAccessibilityPrefs().fontSize).toBe('l');
      expect(large.getAttribute('aria-checked')).toBe('true');
      expect(document.documentElement.style.fontSize).toBe('17px');
    } finally { cleanup(); }
  });

  it('update section shows current vs latest with a Download APK link', async () => {
    const checkStatus = vi.fn().mockResolvedValue({
      state: 'latest-known',
      currentVersion: null,
      latestVersion: '1.0.7',
      downloadUrl: 'https://duet-music-app.pages.dev/downloads/Duet.apk',
    });
    const { container, cleanup } = await render(<AppUpdateSettingsSection checkStatus={checkStatus} />);
    try {
      expect(container.textContent).toContain('Latest Android version: v1.0.7');
      expect(container.textContent).toContain('Current: Web version');
      expect(container.textContent).toContain('Latest: v1.0.7');
      const download = container.querySelector('a.duet-update-download');
      expect(download.getAttribute('href')).toBe('https://duet-music-app.pages.dev/downloads/Duet.apk');
      expect(download.textContent).toContain('Download v1.0.7 APK');
    } finally { cleanup(); }
  });

  it('update section is honest when offline (no fake download)', async () => {
    const checkStatus = vi.fn().mockResolvedValue({
      state: 'offline', currentVersion: null, latestVersion: null, downloadUrl: null,
    });
    const { container, cleanup } = await render(<AppUpdateSettingsSection checkStatus={checkStatus} />);
    try {
      expect(container.textContent).toContain('Could not check for updates');
      expect(container.querySelector('a.duet-update-download')).toBeNull();
      expect(container.textContent).toContain('Check again');
    } finally { cleanup(); }
  });

  it('karaoke entry sets the one-shot intent for create and join', async () => {
    const { container, cleanup } = await render(<KaraokeEntry />);
    try {
      const create = [...container.querySelectorAll('a')]
        .find((a) => a.getAttribute('href') === '/studio/create');
      expect(create.textContent).toContain('Create a room');
      create.addEventListener('click', (event) => event.preventDefault());
      await act(async () => create.click());
      expect(sessionStorage.getItem(KARAOKE_INTENT_KEY)).toBe('1');
    } finally { cleanup(); }
  });
});
