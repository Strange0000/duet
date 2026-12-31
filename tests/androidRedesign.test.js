import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p) => readFileSync(p, 'utf8');

function relativeLuminance(hex) {
  const c = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(c.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

describe('Android-only redesign & P0 bug fixes', () => {
  it('scopes android-redesign.css strictly to html[data-android-app="true"] with floating plum-glass pills', () => {
    const main = read('src/main.jsx');
    expect(main).toContain("import './android-redesign.css';");
    expect(main).toContain("document.documentElement.dataset.androidApp = 'true';");
    const css = read('src/android-redesign.css');
    expect(css).toContain('html[data-android-app="true"]');
    expect(css).toContain('--ar-msg-in-bg');
    expect(css).toContain('--ar-msg-out-bg');
    expect(css).toContain('--ar-pill-bg');
    expect(css).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))');
    expect(css).toContain('grid-template-columns: repeat(6, minmax(0, 1fr))');
    expect(css).toContain('.room-mobile-nav button[aria-current="location"]');
  });

  it('meets WCAG AA (>= 4.5:1) contrast on core Android dark & light token pairs', () => {
    // Dark palette
    expect(contrastRatio('#f4f2f7', '#0f0d13')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#f4f2f7', '#16131c')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#b1a8be', '#16131c')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#b1a8be', '#1f1b27')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#f4f2f7', '#1f1b27')).toBeGreaterThanOrEqual(4.5); // DM incoming dark
    expect(contrastRatio('#ffffff', '#7a4b96')).toBeGreaterThanOrEqual(4.5); // DM outgoing dark
    // Light palette
    expect(contrastRatio('#19161d', '#f7f6f9')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#19161d', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#564e62', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#19161d', '#e9e3f0')).toBeGreaterThanOrEqual(4.5); // DM/Room incoming light
    expect(contrastRatio('#52495e', '#e9e3f0')).toBeGreaterThanOrEqual(4.5); // DM/Room meta light
    expect(contrastRatio('#ffffff', '#6d4384')).toBeGreaterThanOrEqual(4.5); // DM/Room outgoing light
  });

  it('keeps Lobby room-code input theme-aware and room/DM composers above the pill nav', () => {
    const css = read('src/android-redesign.css');
    expect(css).toContain('.lobby-room-launcher .home-join > div');
    expect(css).toContain('.studio-room.duet-android-room .room-message');
    expect(css).toContain('color: var(--ar-msg-in-ink) !important;');
    expect(css).toContain(':has(.room-android-mini) .room-activity-content');
    expect(css).toContain('html[data-android-app="true"].duet-keyboard-open');
    expect(css).toContain('color-mix(in srgb, currentColor 12%, transparent)');
    expect(read('src/glass-themes.css')).toContain('color: var(--room-ink) !important;');
  });

  it('bumps Android version to 1.0.32 / 431', () => {
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain("appVersionName = '1.0.32'");
    expect(gradle).toContain('appVersionCode = 431');
  });

  it('hides docked bar & resize chrome during Android PiP', () => {
    const pipCss = read('src/components/RoomAndroid.css');
    expect(pipCss).toContain('.room-dock-bar');
    expect(pipCss).toContain('.dock-edge');
    expect(pipCss).toContain('.room-reconnect-banner');
    expect(pipCss).toContain('html[data-android-pip="true"] #root .studio-room[data-docked="true"]');
  });

  it('fixes dead keyboard composer selectors in android1023.css', () => {
    const kbCss = read('src/android1023.css');
    expect(kbCss).toContain('.room-composer');
    expect(kbCss).toContain('.social-message-form');
    expect(kbCss).toContain('.studio-mobile-dock');
    expect(kbCss).not.toContain('.room-chat-composer');
    expect(kbCss).not.toContain('.social-thread-composer');
    expect(kbCss).not.toContain('.duet-bottom-nav');
  });

  it('renders Duet splash branding promptly without long opacity-0 delay', () => {
    const splashCss = read('src/components/AndroidSplash.css');
    expect(splashCss).not.toContain('650ms both');
    expect(splashCss).not.toContain('1250ms both');
    expect(splashCss).not.toContain('2000ms');
  });

  it('routes Android guest handles through displayHandle() and syncs active room bar appearance', () => {
    expect(read('src/components/CommunityProfile.jsx')).toContain('const guestHandle = displayHandle(guest);');
    const native = read('src/services/nativePlatform.js');
    expect(native).toContain('.studio-room:not([data-docked="true"])[data-appearance]');
    expect(native).toContain('.studio-application[data-theme]');
  });

  it('uses 4-tab Android bottom nav (Lobby, Live, Inbox, Profile) with Feed in drawer and Playback heading', () => {
    const shell = read('src/components/StudioShell.jsx');
    expect(shell).toContain("['/studio', '/live', '/messages']");
    expect(shell).not.toContain("[UsersRound, 'Feed', '/community']");
    expect(shell).toContain('Profile</a>}');
    expect(read('src/components/RoomView.jsx')).toContain('<h2 id="room-android-menu">Playback</h2>');
  });
});
