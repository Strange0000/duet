// Regression tests for the 2026-12-30 karaoke/UI audit fixes.
// These read the shipped CSS/HTML/JSX so a future edit that reverts a
// target size, the safe-area viewport, or the unified breakpoint fails.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('safe-area viewport', () => {
  it('index.html opts into viewport-fit=cover so env(safe-area-inset-*) works on iOS', () => {
    expect(read('index.html')).toContain('viewport-fit=cover');
  });
});

describe('unified studio/room breakpoint (no 761-767 double chrome)', () => {
  it('StudioShell compact query matches the room mobile breakpoint', () => {
    expect(read('src/components/StudioShell.jsx')).toContain("'(max-width: 767px)'");
  });

  it('no stylesheet keeps the old 760/761 studio breakpoint', () => {
    for (const path of [
      'src/studio.css',
      'src/glass-themes.css',
      'src/atlantic.css',
      'src/editorial.css',
      'src/components/HoverRail.css',
    ]) {
      const css = read(path);
      expect(css, path).not.toMatch(/@media[^{]*\b76[01]px/);
    }
  });
});

describe('karaoke touch targets and layout', () => {
  const css = read('src/components/KaraokeStage.css');

  it('gives every karaoke control a 44px minimum height', () => {
    expect(css).toContain('.karaoke-mini-pill');
    expect(css).toMatch(/\.karaoke-action-chip,[\s\S]*?min-height: 44px;/);
  });

  it('topbar strip shows a scrollbar affordance instead of hiding it', () => {
    expect(css).toContain('.karaoke-topbar-actions::-webkit-scrollbar { display: block;');
  });

  it('mini panel and landscape phones give lyrics real height', () => {
    expect(css).toContain('.karaoke-stage[data-view="mini"]');
    expect(css).toMatch(/data-view="mini"\][\s\S]*?height: min\(64dvh/);
    expect(css).toContain('@media (orientation: landscape) and (max-height: 540px)');
  });
});

describe('room toasts, cover art and fullscreen', () => {
  const jsx = read('src/components/RoomView.jsx');
  const css = read('src/components/RoomView.css');

  it('toast dismiss and Accept/Decline are 44px targets below the header', () => {
    expect(jsx).toContain('room-toast-dismiss');
    expect(jsx).toContain('room-toast-action');
    expect(css).toMatch(/\.room-toast-dismiss \{[^}]*width: 44px;/);
    expect(css).toMatch(/\.room-incoming \{[^}]*top: calc\(var\(--room-top/);
  });

  it('cover art is a play/pause button', () => {
    expect(jsx).toContain('room-artwork-button');
    expect(jsx).toContain('(cover art)');
  });

  it('YouTube stage has a Duet fullscreen toggle on the container', () => {
    expect(jsx).toContain('room-video-fullscreen');
    expect(jsx).toContain('videoStageRef.current.requestFullscreen');
    expect(css).toContain('.room-video:fullscreen');
  });

  it('chat list flexes instead of overflowing short screens', () => {
    expect(css).toMatch(/\.room-messages \{\s*flex: 1 1 0;/);
  });
});
