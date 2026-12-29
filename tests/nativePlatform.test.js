import { describe, expect, it, vi } from 'vitest';
import {
  checkAndroidUpdate,
  compareVersions,
  handleNativeBackButton,
  parseAppDeepLink,
  syncNativeMediaNotification,
} from '../src/services/nativePlatform.js';

describe('nativePlatform helpers', () => {
  it('parseAppDeepLink accepts Duet room and party HTTPS links and ignores unrelated URLs', () => {
    expect(parseAppDeepLink('https://duet-music-app.pages.dev/room/ABC234?ref=share')).toBe('/room/ABC234?ref=share');
    expect(parseAppDeepLink('https://duet-music-app.pages.dev/party/friday-mix')).toBe('/party/friday-mix');
    expect(parseAppDeepLink('https://evil.example/room/ABC234')).toBeNull();
    expect(parseAppDeepLink('https://duet-music-app.pages.dev/studio')).toBeNull();
    expect(parseAppDeepLink('not-a-url')).toBeNull();
  });

  it('compareVersions orders semantic versions accurately', () => {
    expect(compareVersions('0.4.1', '0.4.0')).toBe(1);
    expect(compareVersions('1.0.0', '0.9.9')).toBe(1);
    expect(compareVersions('v0.4.0', '0.4.0')).toBe(0);
    expect(compareVersions('0.3.9', '0.4.0')).toBe(-1);
  });

  it('checkAndroidUpdate reports available updates only when manifest version is newer', async () => {
    const newerFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        android: true,
        androidVersion: '0.5.0',
        androidUrl: 'https://duet-music-app.pages.dev/downloads/duet-0.5.0.apk',
      }),
    });
    const update = await checkAndroidUpdate({ fetchImpl: newerFetch, currentVersion: '0.4.0' });
    expect(update).toEqual({
      currentVersion: '0.4.0',
      latestVersion: '0.5.0',
      downloadUrl: 'https://duet-music-app.pages.dev/downloads/duet-0.5.0.apk',
    });

    const sameFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ android: true, androidVersion: '0.4.0' }),
    });
    expect(await checkAndroidUpdate({ fetchImpl: sameFetch, currentVersion: '0.4.0' })).toBeNull();

    const disabledFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ android: false, androidVersion: '9.0.0' }),
    });
    expect(await checkAndroidUpdate({ fetchImpl: disabledFetch, currentVersion: '0.4.0' })).toBeNull();
  });

  it('handleNativeBackButton prioritizes dialog > karaoke > settings > history > exit', () => {
    const close = vi.fn();
    const click = vi.fn();
    const dispatchEvent = vi.fn();
    const back = vi.fn();
    const exitApp = vi.fn();

    const dialogDoc = { querySelector: (sel) => (sel === 'dialog[open]' ? { close } : null) };
    expect(handleNativeBackButton({ canGoBack: true }, { document: dialogDoc, window: { dispatchEvent }, exitApp })).toBe('closed-dialog');
    expect(close).toHaveBeenCalledOnce();

    const karaokeDoc = { querySelector: (sel) => (sel === '.karaoke-stage' ? {} : null) };
    expect(handleNativeBackButton({ canGoBack: true }, { document: karaokeDoc, window: { dispatchEvent }, exitApp })).toBe('closed-karaoke');
    expect(dispatchEvent).toHaveBeenCalledOnce();

    const settingsDoc = { querySelector: (sel) => (sel.includes('.room-settings') ? { click } : null) };
    expect(handleNativeBackButton({ canGoBack: true }, { document: settingsDoc, window: { dispatchEvent }, exitApp })).toBe('closed-settings');
    expect(click).toHaveBeenCalledOnce();

    const emptyDoc = { querySelector: () => null };
    expect(handleNativeBackButton({ canGoBack: true }, { document: emptyDoc, window: { history: { length: 2, back } }, exitApp })).toBe('history-back');
    expect(back).toHaveBeenCalledOnce();

    expect(handleNativeBackButton({ canGoBack: false }, { document: emptyDoc, window: { history: { length: 1 } }, exitApp })).toBe('exit');
    expect(exitApp).toHaveBeenCalledOnce();
  });
  it('syncNativeMediaNotification forwards PiP control/video state to the bridge', () => {
    const startMediaSession = vi.fn();
    globalThis.window = { DuetNative: { startMediaSession } };
    try {
      syncNativeMediaNotification({ title: 'Song', artist: 'Artist', isPlaying: true, canControl: true, hasVideo: true });
      expect(startMediaSession).toHaveBeenCalledWith('Song', 'Artist', true, false, true, true);
    } finally {
      delete globalThis.window;
    }
  });
});
