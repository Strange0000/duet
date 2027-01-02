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

  it('bar brand uses the real app-icon logo', () => {
    const shell = readFileSync('src/components/StudioShell.jsx', 'utf8');
    expect(shell).toContain('<img src="/duet-512.png"');
  });

  it('settings buttons: no global bounce, whole toggle row clicks', () => {
    const js = readFileSync('src/desktop/desktop.js', 'utf8');
    expect(js).toContain('.room-dock-bar, .ig-settings-list');
    const pages = readFileSync('src/components/SettingsPages.jsx', 'utf8');
    expect(pages).toContain('onClick={rowClick}');
    expect(css).toContain('button.ig-settings-row:active');
  });
});
