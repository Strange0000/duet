import { describe, expect, it, vi } from 'vitest';
import {
  checkAndroidUpdate,
  compareVersions,
  enterNativePip,
  handleNativeBackButton,
  parseAppDeepLink,
  pipSourceRect,
  syncNativeMediaNotification,
  syncNativePipSourceRect,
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

    expect(handleNativeBackButton({ canGoBack: false }, { document: emptyDoc, window: { history: { length: 1 }, dispatchEvent: vi.fn() }, exitApp })).toBe('exit-confirm');
    expect(exitApp).not.toHaveBeenCalled();
    expect(handleNativeBackButton({ canGoBack: false }, { document: emptyDoc, window: { history: { length: 1 }, dispatchEvent: vi.fn() }, exitApp })).toBe('exit');
    expect(exitApp).toHaveBeenCalledOnce();
  });
  it('syncNativeMediaNotification forwards PiP control/video state to the bridge', () => {
    const startMediaSession = vi.fn();
    globalThis.window = { DuetNative: { startMediaSession } };
    try {
      syncNativeMediaNotification({ title: 'Song', artist: 'Artist', isPlaying: true, canControl: true, canStep: false, hasVideo: true });
      expect(startMediaSession).toHaveBeenCalledWith('Song', 'Artist', true, false, true, false, true);
    } finally {
      delete globalThis.window;
    }
  });

  it('pipSourceRect clamps to viewport, scales by DPR, rejects tiny rects', () => {
    expect(pipSourceRect({ left: 10, top: 20, right: 210, bottom: 132 }, 2, { width: 390, height: 844 }))
      .toEqual({ left: 20, top: 40, right: 420, bottom: 264 });
    expect(pipSourceRect({ left: -50, top: 0, right: 500, bottom: 200 }, 1, { width: 390, height: 844 }))
      .toEqual({ left: 0, top: 0, right: 390, bottom: 200 });
    expect(pipSourceRect({ left: 0, top: 0, right: 2, bottom: 2 }, 2, { width: 390, height: 844 })).toBeNull();
    expect(pipSourceRect(null)).toBeNull();
  });

  it('PiP rect falls back to the mini-player when the stage is tiny/off-screen (bug 22)', () => {
    const setPipSourceRect = vi.fn();
    const win = {
      DuetNative: { setPipSourceRect },
      devicePixelRatio: 1, innerWidth: 390, innerHeight: 844,
      addEventListener: vi.fn(),
    };
    globalThis.window = win;
    try {
      const rects = {
        // Non-Listen tab: stage video hidden (0-size), artwork off-screen.
        '.room-video': { left: 0, top: 0, right: 0, bottom: 0 },
        '.room-artwork': { left: 0, top: 900, right: 200, bottom: 1100 },
        '.room-android-mini img': { left: 16, top: 700, right: 64, bottom: 748 },
      };
      const doc = {
        querySelector: (sel) => (rects[sel]
          ? { getBoundingClientRect: () => rects[sel] }
          : null),
      };
      expect(syncNativePipSourceRect(doc, win))
        .toEqual({ left: 16, top: 711, right: 64, bottom: 738 }); // 1.0.34: 16:9 PiP crop
      expect(setPipSourceRect).toHaveBeenCalledWith(16, 711, 64, 738);

      // A usable stage rect still wins over the mini-player.
      rects['.room-video'] = { left: 0, top: 100, right: 390, bottom: 320 };
      expect(syncNativePipSourceRect(doc, win))
        .toEqual({ left: 0, top: 100, right: 390, bottom: 320 });
    } finally {
      delete globalThis.window;
    }
  });

  it('enterNativePip recomputes a fresh rect instead of reusing a stale one (bug 22)', () => {
    const setPipSourceRect = vi.fn();
    const enterPip = vi.fn();
    let rect = { left: 0, top: 100, right: 390, bottom: 320 };
    globalThis.window = {
      DuetNative: { setPipSourceRect, enterPip },
      devicePixelRatio: 1, innerWidth: 390, innerHeight: 844,
      addEventListener: vi.fn(),
    };
    globalThis.document = {
      querySelector: (sel) => (sel === '.room-video'
        ? { getBoundingClientRect: () => rect }
        : null),
    };
    try {
      syncNativePipSourceRect();
      expect(setPipSourceRect).toHaveBeenLastCalledWith(0, 100, 390, 320);
      // User scrolled/rotated since the last sync: enter must re-measure.
      rect = { left: 0, top: 40, right: 390, bottom: 260 };
      enterNativePip();
      expect(setPipSourceRect).toHaveBeenLastCalledWith(0, 40, 390, 260);
      expect(enterPip).toHaveBeenCalledOnce();
    } finally {
      delete globalThis.window;
      delete globalThis.document;
    }
  });
});
