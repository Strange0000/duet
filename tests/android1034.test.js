import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { handleNativeBackButton, pipAspectRect, resetNativeBackExitTimer } from '../src/services/nativePlatform.js';
import { resolveNowPlayingDurationSec } from '../src/utils/playbackSync.js';
import { dedupeBy, dedupeById } from '../src/utils/dedupe.js';
import { cachedChatMedia, clearChatMediaCache } from '../src/components/ChatMediaAttachment.jsx';
import { THEME_IDS, DEFAULT_THEME } from '../src/components/ThemeBackground.jsx';
const ROOM_THEMES = [...readFileSync(new URL('../server/src/validators/events.js', import.meta.url), 'utf8')
  .match(/ROOM_THEMES = \[([^\]]+)\]/)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);

const css = readFileSync(new URL('../src/android1034.css', import.meta.url), 'utf8');
const gradle = readFileSync(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

describe('Duet 1.0.34', () => {
  it('version 1.0.34/433', () => {
    expect(gradle).toContain("appVersionName = '1.0.34'");
    expect(gradle).toContain('appVersionCode = 433');
  });

  it('R1 single inset: inner pages contribute 0, keyboard overrides', () => {
    expect(css).toContain('--duet-bottom-inset:');
    expect(css).toMatch(/\.studio-app-content :is\([\s\S]*?padding-bottom: 8px !important/);
    expect(css).toMatch(/duet-keyboard-open[\s\S]*?padding-bottom: 8px !important/);
    expect(css).toMatch(/duet-keyboard-open[\s\S]*?\.duet-sound-bar/);
  });

  it('no in-app back buttons on Android; Back to current line kept', () => {
    for (const cls of ['.studio-back', '.duet-back-link', '.social-thread-back', '.duet-settings-back']) {
      expect(css).toContain(cls);
    }
    expect(css).not.toContain('.room-lyrics-resume { display: none');
  });

  it('A/B sound bar and lyrics strip pinned above nav', () => {
    expect(css).toMatch(/\.duet-sound-bar \{[\s\S]*?position: fixed/);
    expect(css).toMatch(/\.duet-lyrics-strip \{[\s\S]*?position: fixed/);
    expect(css).toContain('calc(var(--duet-nav-inset) + 2px)');
  });

  it('C splash static fallback inline with plum bg', () => {
    expect(indexHtml).toContain('duet-splash-fallback');
    expect(indexHtml).toContain('#1d1226');
  });

  it('E theme registry matches server enum, velvet default', () => {
    expect([...THEME_IDS].sort()).toEqual([...ROOM_THEMES].sort());
    expect(DEFAULT_THEME).toBe('velvet');
  });

  it('R6 duration threshold: small gap uses track, large gap uses server', () => {
    expect(resolveNowPlayingDurationSec({ trackDurationSec: 253, playbackDurationMs: 257000 })).toBe(253);
    expect(resolveNowPlayingDurationSec({ trackDurationSec: 243, playbackDurationMs: 339000 })).toBe(339);
  });

  it('R2 dedupe by id/handle, first wins, order stable', () => {
    expect(dedupeById([{ id: 1 }, { id: 2 }, { id: 1 }]).map((x) => x.id)).toEqual([1, 2]);
    expect(dedupeBy([{ handle: 'a' }, { handle: 'a' }], (x) => x.handle)).toHaveLength(1);
  });

  it('R5 PiP rect center-cropped to 16:9', () => {
    const out = pipAspectRect({ left: 0, top: 0, right: 390, bottom: 600 });
    expect((out.right - out.left) / (out.bottom - out.top)).toBeCloseTo(16 / 9, 1);
    expect(pipAspectRect(null)).toBeNull();
  });

  it('R4 chat media cache fetches once per url', async () => {
    clearChatMediaCache();
    const fetcher = vi.fn(async () => ({ ok: true, status: 200, blob: async () => new Blob(['x']) }));
    const a = await cachedChatMedia('https://x/1', 't', fetcher);
    const b = await cachedChatMedia('https://x/1', 't', fetcher);
    expect(a).toBe(b);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('phone back: sheet closes first', () => {
    const click = vi.fn();
    const doc = { querySelector: (sel) => (sel.includes('chat-media-lightbox') && !sel.includes('button')
      ? { querySelector: () => ({ click }), classList: { contains: () => true } } : null) };
    expect(handleNativeBackButton({ canGoBack: true }, { document: doc, window: {} })).toBe('closed-sheet');
    expect(click).toHaveBeenCalled();
  });

  it('phone back: room Listen asks exit confirm', () => {
    const dispatchEvent = vi.fn();
    const doc = {
      querySelector: (sel) => (sel === '.duet-android-room[data-android-tab]'
        ? { getAttribute: () => 'player', querySelector: () => null } : null),
    };
    expect(handleNativeBackButton({ canGoBack: true }, { document: doc, window: { dispatchEvent } }))
      .toBe('room-exit-confirm');
    expect(dispatchEvent).toHaveBeenCalled();
  });

  it('phone back: subpage with no history goes to parent, top level exits on double', () => {
    resetNativeBackExitTimer();
    const assign = vi.fn();
    const doc = { querySelector: () => null };
    expect(handleNativeBackButton({ canGoBack: false }, {
      document: doc,
      window: { history: { length: 1 }, location: { pathname: '/settings/profile', search: '', assign }, dispatchEvent: vi.fn() },
    })).toBe('parent-route');
    expect(assign).toHaveBeenCalledWith('/settings');
    const exitApp = vi.fn();
    const deps = {
      document: doc,
      window: { history: { length: 5 }, location: { pathname: '/studio', search: '' }, dispatchEvent: vi.fn() },
      exitApp, now: vi.fn().mockReturnValueOnce(1000).mockReturnValueOnce(1500),
    };
    expect(handleNativeBackButton({ canGoBack: true }, deps)).toBe('exit-confirm');
    expect(handleNativeBackButton({ canGoBack: true }, deps)).toBe('exit');
  });
});
