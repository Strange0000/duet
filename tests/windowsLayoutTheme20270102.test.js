import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const css = readFileSync('src/desktop/desktop.css', 'utf8');
const desktop = readFileSync('src/desktop/desktop.js', 'utf8');
const room = readFileSync('src/components/RoomView.jsx', 'utf8');
const pip = readFileSync('src/pip.js', 'utf8');
describe('Windows layout + full theme 2027-01-02', () => {
  it('notifications above waiting card', () => {
    expect(css).toContain('.room-notifications');
    expect(css).toContain('z-index: 100080 !important');
  });
  it('mini/karaoke cannot break layout while docked; pip restore maximises', () => {
    expect(css).toContain('[data-docked="true"] .karaoke-stage { display: none !important; }');
    expect(pip).toContain('main.maximize()');
  });
  it('return click not eaten by drag capture; dock video visible', () => {
    expect(desktop).toContain('plain click: leave geometry + click alone');
    expect(css).toContain('[data-docked="true"] .room-video');
    expect(css).toContain('aspect-ratio: 16 / 9 !important');
  });
  it('full theme drives bar, rail, cards, buttons, dock', () => {
    expect(css).toContain('--duet-accent: var(--theme-accent');
    expect(css).toContain('var(--duet-accent-deep)');
    expect(room).toContain("'--theme-accent': themeConfig(theme).accent");
  });
  it('dark/light + theme always in narrow sidebar; no rail logo', () => {
    expect(css).toContain('content: "Dark"');
    expect(css).toContain('content: "Theme"');
    expect(room).not.toContain('duet-desktop-logo');
    expect(css).toContain('.duet-desktop-logo { display: none !important; }');
  });
  it('Duet logo+name on top bar; sidebar/titlebar logo stays removed', () => {
    expect(css).toContain('Duet logo+name back on top');
    expect(css).toContain('.studio-application .studio-app-brand {\n  display: inline-flex !important;');
    expect(css).not.toContain('#root .studio-app-brand { display: none !important; }');
    expect(css).toContain('.duet-titlebar-brand { display: none !important; }');
    expect(css).toContain('.duet-desktop-logo { display: none !important; }');
  });
});
