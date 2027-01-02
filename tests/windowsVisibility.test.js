import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('Windows visibility fixes (theme unchanged)', () => {
  it('sidebar pushes content instead of overlaying it', () => {
    const css = read('src/components/HoverRail.css');
    expect(css).toContain('grid-template-columns: 14.5rem minmax(0, 1fr)');
    expect(css).not.toContain('box-shadow: 12px 10px 30px');
  });

  it('reserves space for the return-to-room dock on every page', () => {
    const css = read('src/desktop/desktop.css');
    expect(css).toContain('body:has(.studio-room[data-docked="true"])');
    expect(css).toContain('padding-bottom: 19rem');
    expect(css).toContain('.dock-warning');
  });

  it('hides empty-room lyrics and duplicate Add/Share on desktop', () => {
    const room = read('src/components/RoomView.jsx');
    const css = read('src/desktop/desktop.css');
    expect(room).toContain('showDesktopLyrics = !isMobileLayout && Boolean(currentTrack)');
    expect(room).toContain('volumeControl = !currentTrack ? null');
    expect(css).toContain('.room-player-empty-add { display: none; }');
    expect(css).toContain('.room-waiting-invite { display: none; }');
  });

  it('auto-retries create once on cold-start timeout with readable error', () => {
    const landing = read('src/components/LandingPage.jsx');
    expect(landing).toContain('Server was waking up — trying again');
    expect(landing).toContain('usually works on the second try');
  });
});
