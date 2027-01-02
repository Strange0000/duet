import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const room = readFileSync('src/components/RoomView.jsx', 'utf8');
const desktop = readFileSync('src/desktop/desktop.js', 'utf8');
const css = readFileSync('src/desktop/desktop.css', 'utf8');
const karaoke = readFileSync('src/components/KaraokeStage.jsx', 'utf8');

describe('Windows room fixes 2027-01-02', () => {
  it('dock drags from Return/title and suppresses click after drag', () => {
    expect(desktop).toContain("button:not(.dock-restore)");
    expect(desktop).toContain('duetDragMoved');
    expect(room).toContain('docked && !isDesktopApp');
    expect(room).toContain('dock-cover-wrap');
    expect(room).toContain('event.currentTarget.hidden = true');
  });
  it('song card text is light on dark in every mode', () => {
    expect(css).toContain('.social-song strong { color: #fff !important; }');
    expect(css).toContain('.social-song small { color: #dcb2e8 !important; }');
  });
  it('room rail has dark, theme and room-settings; app settings separate', () => {
    expect(room).toContain('duet-desktop-rail-theme');
    expect(room).toContain('aria-label="Room settings"');
    expect(room).toContain("'App settings'");
    expect(room).toContain('chooseRoomAppearance');
  });
  it('no bell in room header on Windows; titlebar bell stays in room', () => {
    expect(room).toContain('{!isDesktopApp && (<button');
    expect(room).toContain('duet:open-room-notifications');
    expect(desktop).toContain("'.studio-room:not([data-docked=\"true\"])'");
  });
  it('karaoke hide bar glides out with floating show pill and H key', () => {
    expect(karaoke).toContain('karaoke-bars-leaving');
    expect(karaoke).toContain('EyeOff');
    expect(css).toContain('.karaoke-show-bar-btn');
    expect(css).toContain('bottom: max(1.1rem');
  });
});

describe('back button + theme glass', () => {
  it('proper back arrow pill on Windows', () => {
    expect(room).toContain('room-back-btn');
    expect(room).toContain('room-back-label');
    expect(css).toContain('.room-back-btn:hover .room-back-arrow');
  });
  it('upper and side glass follow light theme', () => {
    expect(css).toContain('data-appearance="light"');
    expect(css).toContain('.duet-titlebar');
    expect(css).toContain('backdrop-filter: blur(22px)');
  });
});
