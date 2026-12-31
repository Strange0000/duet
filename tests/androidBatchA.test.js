import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p) => readFileSync(p, 'utf8');
const shell = read('src/android1022.css');
const community = read('src/components/Community.css');
const profile = read('src/components/DuetProfile.css');

// Batch A layout regressions (A1-A11). CSS contract tests: they pin
// the rules that keep the last item reachable, light mode light,
// horizontal swipe working and fixed sheets full-screen.
describe('batch A Android layout contract', () => {
  it('A1: one shell scroller, pages never fixed-height clipped', () => {
    expect(shell).toContain('flex: 1 1 auto; min-height: 0');
    expect(shell).toContain('overflow-y: auto !important');
    expect(shell).toContain('calc(6.5rem + env(safe-area-inset-bottom))');
    for (const css of [shell, community, profile]) {
      expect(css).not.toContain('height:calc(100dvh - 130px)');
      expect(css).not.toContain('height: calc(100dvh - 130px)');
      expect(css).not.toContain('height:calc(100dvh - 140px)');
      expect(css).not.toContain('.studio-app-content:has(.social-page){overflow:hidden');
    }
    expect(community).toContain('.social-page{display:block;min-height:0;height:auto;max-height:none;overflow:visible');
    expect(community).toContain('.social-feed{display:grid;gap:.85rem;overflow:visible');
    // Chat/inbox keep the inner list scroller that can shrink.
    expect(shell).toContain('.social-inbox-list');
    expect(community).toContain('flex:1 1 auto;min-height:0;overflow-y:auto !important');
  });

  it('A2/A8: lazy CSS uses theme vars, never dark-only fills', () => {
    for (const css of [community, profile]) {
      expect(css).not.toContain('#17101f');
      expect(css).not.toContain('#241832');
      expect(css).not.toContain('#1d1229');
    }
    expect(community).toContain('background:var(--studio-panel) !important;color:var(--studio-ink) !important');
    expect(community).toContain('.social-tabs{position:sticky;top:-1rem;z-index:4;background:var(--studio-ground) !important');
    expect(shell).toContain('[data-theme="light"]');
    expect(shell).toContain('--a22-ink: #241432');
    expect(shell).toContain('--a22-ink: #f7f0ff');
    // Dialogs/sheets/popovers themed in both sheets.
    expect(shell).toContain('.social-dialog, .duet-friend-picker');
    expect(community).toContain('.social-dialog,.duet-friend-picker');
  });

  it('A3: followers/following horizontal swipe is not blocked', () => {
    expect(shell).toContain('touch-action: pan-x pan-y');
    expect(shell).toContain('.duet-people-track');
    expect(profile).toContain('.duet-people-track{flex:1;min-height:0;display:flex;overflow-x:auto');
    expect(profile).toContain('touch-action:pan-x pan-y;overscroll-behavior-x:contain');
  });

  it('A4: fixed sheets/viewers are full-screen, not paint-contained', () => {
    for (const css of [shell, community, profile]) {
      expect(css).not.toContain('contain:layout paint');
      expect(css).not.toContain('contain: layout paint');
    }
    expect(shell).toContain(':is(.duet-post-viewer, .duet-people-page)');
    expect(shell).toContain('z-index: 9600; width: 100%; height: 100dvh');
    expect(profile).toContain('.duet-people-page{position:fixed;inset:0;z-index:9600;width:100%;height:100dvh');
    expect(profile).toContain('.duet-post-viewer{position:fixed;inset:0;z-index:9600;width:100%;height:100dvh');
  });

  it('A5: sidebar is an overlay drawer with internal scroll + scrim', () => {
    expect(shell).toContain('.studio-app-rail[hidden] { display: none !important; }');
    expect(shell).toContain('position: fixed !important; inset: 0 auto 0 0; z-index: 9450');
    expect(shell).toContain('width: min(84vw, 20rem)');
    expect(shell).toContain('height: 100dvh; max-height: 100dvh; min-height: 0');
    expect(shell).toContain('.studio-rail-scrim');
    const studioShell = read('src/components/StudioShell.jsx');
    expect(studioShell).toContain('className="studio-rail-scrim"');
    expect(studioShell).toContain('aria-label="Close sidebar"');
    // Real avatar + appearance stay in the drawer/footer.
    expect(studioShell).toContain('studio-sidebar-appearance');
    expect(studioShell).toContain('ListenerAvatar');
  });

  it('A6: edit profile has one scroller and theme surfaces', () => {
    expect(profile).toContain('.ig-edit-form{display:grid;gap:1.25rem;min-height:0;height:auto;max-height:none;overflow:visible;background:transparent');
    expect(shell).toContain('.ig-edit-form {\n    height: auto; max-height: none; overflow: visible;');
  });

  it('A7: theme backdrop/glass shows, cards stay readable', () => {
    expect(shell).toContain('var(--studio-mesh-dark, none)');
    expect(shell).toContain('var(--studio-mesh-light, none)');
    expect(shell).toContain('var(--studio-backdrop, none) center top / cover');
    expect(shell).toContain('background: transparent !important; color: var(--a22-ink)');
    expect(shell).toContain('color-mix(in srgb, var(--a22-surface) 95%, transparent)');
    expect(shell).toContain('[data-glass="on"] :is(.studio-app-toolbar, .studio-app-rail)');
    expect(shell).toContain('backdrop-filter: blur(18px) saturate(160%) !important');
  });

  it('A9: offline bar sits below the toolbar', () => {
    const settings = read('src/components/AppSettingsSections.css');
    expect(settings).toContain('top: calc(env(safe-area-inset-top, 0px) + 4.5rem)');
    expect(settings).not.toContain('top: calc(env(safe-area-inset-top, 0px) + 0.6rem)');
  });

  it('A10: scheduled/recap back link contrast in both modes', () => {
    for (const page of ['src/components/ScheduledParties.jsx', 'src/components/MonthlyRecap.jsx']) {
      expect(read(page)).toContain('duet-back-link');
      expect(read(page)).not.toContain('text-green-800');
    }
    const editorial = read('src/editorial.css');
    expect(editorial).toContain('.duet-library[data-theme="light"] :is(.duet-back-link');
    expect(shell).toContain('.duet-back-link, .text-green-800, .text-green-900');
    expect(shell).toContain('color: var(--a22-accent) !important');
  });

  it('A11: version asserts are patterns, not stale pins', () => {
    const gradle = read('android/app/build.gradle');
    expect(gradle).toMatch(/appVersionName = '1\.0\.\d+'/);
    expect(gradle).toMatch(/appVersionCode = \d+/);
    // CI wiring for these layout tests lives in
    // .github/workflows/android-apk.yml (layout-tests job); the
    // GitHub integration cannot push workflow files (403), so that
    // change is applied separately and not asserted here.
  });

  it('preserves floating purple pill nav + fixed toolbar/dock', () => {
    expect(shell).toContain('.studio-mobile-dock');
    expect(shell).toContain('position: fixed !important; left: .85rem !important; right: .85rem !important');
    expect(shell).toContain('z-index: 9400 !important');
    expect(profile).toContain('border-radius:999px !important');
    expect(shell).toContain('.studio-app-toolbar');
    expect(shell).toContain('flex: none; position: relative; z-index: 40');
  });
});
