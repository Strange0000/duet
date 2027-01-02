import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('Windows screenshot fixes 2027-01-02', () => {
  const css = read('src/desktop/desktop.css');
  it('hides duplicate lower toolbar icons, keeps titlebar', () => {
    expect(css).toContain('.studio-app-toolbar-actions :is(.studio-notifications, .backdrop-picker, .studio-app-theme, .studio-profile-menu)');
    expect(css).not.toContain('display: revert');
  });
  it('light social buttons readable, feed tabs static, room header in-flow', () => {
    expect(css).toContain('[data-theme="light"] .social-card');
    expect(css).toContain('.social-tabs { position: static !important;');
    expect(css).toContain('.studio-room .room-header {\n  position: relative !important;');
  });
  it('restored room full width, no hover shadow glitch', () => {
    expect(css).toContain('.studio-room:not([data-docked="true"])');
    expect(css).toContain('width: 100% !important; max-width: none !important;');
    expect(css).toContain('transform: none; filter: none; box-shadow: none;');
  });
  it('return click clears dock geometry', () => {
    const room = read('src/components/RoomView.jsx');
    expect(room).toContain('setDockPos(null); setDockWidth(null);');
    expect(room).not.toContain('dockMovedRef.current > 250');
  });
  it('rejoin hidden when already in same room', () => {
    expect(read('src/desktop/desktop.js')).toContain('inSameRoom');
  });
  it('karaoke hide bar button', () => {
    expect(read('src/components/KaraokeStage.jsx')).toContain('Hide bar');
    expect(read('src/components/KaraokeStage.css')).toContain('karaoke-bars-hidden');
  });
  it('buffering: desktop quality cap + relaxed sync', () => {
    expect(read('src/players/YouTubePlayer.js')).toContain('isDesktopBuild()');
    expect(read('src/context/RoomContext.jsx')).toContain("VITE_DUET_DESKTOP === '1'");
  });
  it('post video thumbnail preload metadata', () => {
    expect(read('src/components/CommunityPage.jsx')).toContain('preload="metadata"');
  });
});
