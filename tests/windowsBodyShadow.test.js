import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/desktop/desktop.css', 'utf8');

describe('windows body size + top shadow (theme unchanged)', () => {
  it('body uses the full window width on desktop, not the 80rem cap', () => {
    expect(css).toContain('--studio-content-width: none');
    expect(css).toContain('.studio-lobby { max-width: none');
  });

  it('pink toolbar is compact and casts no shadow on the body', () => {
    // Must outrank glass-themes' light-mode liquid-shadow !important rule.
    expect(css).toContain(
      'html.duet-desktop #root .studio-application[data-theme] .studio-app-toolbar',
    );
    expect(css).toContain('box-shadow: none !important');
    expect(css).toContain('min-height: 3rem !important');
    expect(css).toContain('pink bar visible');
    expect(css).toContain('.studio-app-brand {\n  display: inline-flex !important;');
  });

  it('pink bar gradient moves slowly, still for reduced motion', () => {
    expect(css).toContain('@keyframes duet-pink-bar-drift');
    expect(css).toContain('animation: duet-pink-bar-drift 18s ease-in-out infinite alternate');
    expect(css).toContain('background-size: 200% 100% !important');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('bar brand uses the real app-icon logo', () => {
    const shell = readFileSync('src/components/StudioShell.jsx', 'utf8');
    expect(shell).toContain('<img src="/duet-512.png"');
  });

  it('lobby boxes are clean cards with no Switch partner source', () => {
    const lobby = readFileSync('src/components/RoomLobby.jsx', 'utf8');
    const room = readFileSync('src/components/RoomView.jsx', 'utf8');
    expect(lobby).not.toContain('Switch partner source');
    expect(lobby).not.toContain('onSwitchDemoSource');
    expect(room).not.toContain('Switch Source');
    expect(room).not.toContain('Following at');
    expect(room).not.toContain('Leading at');
    expect(lobby).toContain('room-lobby-person-main');
    expect(css).toContain('Lobby people boxes: clean cards');
    expect(css).toContain('.room-lobby-person[data-self="true"]');
  });

  it('one light/dark switch and one Settings entry (no titlebar duplicates)', () => {
    const js = readFileSync('src/desktop/desktop.js', 'utf8');
    expect(js).not.toContain('data-action="theme"');
    expect(js).not.toContain('data-action="settings"');
    const pages = readFileSync('src/components/SettingsPages.jsx', 'utf8');
    expect(pages).toContain('openDesktopSettings');
    expect(js).toContain('<img class="duet-titlebar-logo" src="/duet-512.png"');
    const room = readFileSync('src/components/RoomView.jsx', 'utf8');
    expect(room).toContain('room-lobby-settings-btn');
    expect(room).toContain('!isDesktopApp && (<div className="room-header-appearance"');
  });

  it('no Install Duet PWA popup in the Windows app', () => {
    const app = readFileSync('src/App.jsx', 'utf8');
    expect(app).toContain('{!isDesktopApp && !Capacitor.isNativePlatform() && <PWAInstallBanner />}');
    expect(app).toContain('if (isDesktopApp || !deferredPrompt || dismissed) return null;');
    expect(css).toContain('html.duet-desktop .duet-install-banner { display: none !important; }');
  });

  it('windows splash is v5: pair, real logo, tagline, 2.8s click-to-skip', () => {
    const html = readFileSync('splash.html', 'utf8');
    expect(html).toContain('id="pair-man"');
    expect(html).toContain('id="pair-woman"');
    expect(html).toContain('<img class="logo" src="/duet-512.png"');
    expect(html).toContain('Music hits different <b>together.</b>');
    expect(html).toContain('Checking for updates');
    const js = readFileSync('src/splash.js', 'utf8');
    expect(js).toContain("from './assets-splash-pair.js'");
    expect(js).toContain('const SPLASH_MIN_MS = 2800;');
    expect(js).toContain('splashRemainingMs()');
    const conf = readFileSync('src-tauri/tauri.conf.json', 'utf8');
    expect(conf).toContain('"width": 960');
    expect(conf).toContain('"height": 600');
  });

  it('windows splash animation is smooth: compositor-only, decode-gated, fade exit', () => {
    const html = readFileSync('splash.html', 'utf8');
    // No per-frame repaint on moving layers.
    expect(html).not.toContain('drop-shadow');
    expect(html).not.toContain('backdrop-filter');
    // Gentle long ease-out entrances, gated on decoded images.
    expect(html).toContain('body.ready #pair-man');
    expect(html).toContain('in-left 1400ms cubic-bezier(.16,1,.3,1)');
    expect(html).toContain('will-change: transform, opacity');
    expect(html).toContain('body.leaving');
    const js = readFileSync('src/splash.js', 'utf8');
    expect(js).toContain('markSplashReady');
    expect(js).toContain("classList.add('ready')");
    expect(js).toContain("classList.add('leaving')");
    // Progress bar moves by transform, not layout width.
    expect(js).toContain('fill.style.transform');
    expect(js).not.toContain('fill.style.width');
  });

  it('settings buttons: no global bounce, whole toggle row clicks', () => {
    const js = readFileSync('src/desktop/desktop.js', 'utf8');
    expect(js).toContain('.room-dock-bar, .ig-settings-list');
    const pages = readFileSync('src/components/SettingsPages.jsx', 'utf8');
    expect(pages).toContain('onClick={rowClick}');
    expect(css).toContain('button.ig-settings-row:active');
  });
});
