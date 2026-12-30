import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p) => readFileSync(p, 'utf8');
describe('1.0.22 layout/scroll/avatar/dock/theme/update-notification', () => {
  it('ships 1.0.22 and last-loaded theme-aware sheet', () => {
    expect(read('android/app/build.gradle')).toContain("appVersionName = '1.0.22'");
    expect(read('android/app/build.gradle')).toContain('appVersionCode = 421');
    expect(read('src/main.jsx')).toContain("import './android1022.css';");
    const css = read('src/android1022.css');
    expect(css).toContain('[data-theme="light"]');
    expect(css).toContain('.social-inbox-list');
    expect(css).toContain('.room-activity-content');
    expect(css).toContain('overflow-x: hidden');
    expect(css).toContain('.studio-sidebar-appearance-row');
    expect(css).toContain('.ig-settings-search input::placeholder');
    expect(css).toContain('dock-edge-nw');
  });
  it('avatar matches everywhere and dock drags from title', () => {
    const shell = read('src/components/StudioShell.jsx');
    expect(shell).toContain('renderableAvatar');
    expect(shell).toContain('cachedAvatar');
    expect(read('src/components/RoomView.jsx')).toContain('dockMovedRef');
  });
  it('update notification once per version, tap opens install', () => {
    const js = read('src/services/nativePlatform.js');
    expect(js).toContain('showUpdateNotification');
    expect(js).toContain('duet-update-notified-version');
    expect(js).toContain('6 * 60 * 60 * 1000');
    const java = read('android/app/src/main/java/in/sumitjaiswal/duet/DuetNotifications.java');
    expect(java).toContain('showUpdate');
    expect(java).toContain('duet_updates');
    expect(java).toContain('Download & install');
  });
});
