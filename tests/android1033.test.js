// Duet 1.0.33 approved fix + arrangement plan guards.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SETTINGS_GROUPS } from '../src/components/SettingsPages.jsx';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('1.0.33 bottom inset + theme tokens', () => {
  const css = read('src/android1033.css');
  it('defines one bottom-inset token used by pages and room', () => {
    expect(css).toContain('--duet-bottom-inset:');
    expect(css).toContain('padding-bottom: var(--duet-bottom-inset)');
    expect(css).toContain('--duet-bottom-inset-mini');
    expect(read('src/main.jsx')).toContain("import './android1033.css';");
  });
  it('sidebar above nav, edit save pinned, dock fixed mini', () => {
    expect(css).toContain('.studio-app-rail');
    expect(css).toContain('z-index: 9450');
    expect(css).toContain('.ig-edit-actions');
    expect(css).toContain('[data-docked="true"]');
    expect(css).toContain('height: 64px');
  });
  it('thin scrollbar, splash bg, reply label hidden, word-break safe', () => {
    expect(css).toContain('scrollbar-width: thin');
    expect(css).toContain('.chat-reply-trigger { display: none');
    expect(css).toContain('word-break: normal');
    expect(read('index.html')).toContain('background:#0f0d13');
    expect(read('android/app/src/main/res/values/colors.xml')).toContain('#0f0d13');
  });
});

describe('1.0.33 settings mapping', () => {
  it('exact groups and tabs from the approved plan', () => {
    expect(SETTINGS_GROUPS.map((g) => [g.label, g.tabs.map((t) => t[1])])).toEqual([
      ['Account', ['Profile', 'Security', 'Connected']],
      ['Appearance', ['Mode', 'Theme', 'Motion']],
      ['Notifications', ['General', 'Social', 'Rooms']],
      ['Playback', ['Audio', 'Auto-DJ', 'Timer']],
      ['Privacy & Storage', ['Privacy', 'Storage', 'Blocked']],
      ['App', ['Updates', 'Data']],
      ['Help', ['Support', 'About', 'Legal']],
    ]);
  });
  it('storage only in Privacy & Storage, logout last on home', () => {
    const pages = read('src/components/SettingsPages.jsx');
    expect(pages.match(/<StorageSettingsSection \/>/g)).toHaveLength(1);
    expect(pages).toContain("group.id === 'privacy' && tab === 'storage'");
    expect(pages.indexOf('duet-settings-logout')).toBeGreaterThan(pages.indexOf('SETTINGS_GROUPS.filter'));
  });
});

describe('1.0.33 duplicates removed', () => {
  it('Live single Create, Queue no add-song, Inbox no Dedications', () => {
    const live = read('src/components/LiveRooms.jsx');
    expect(live.match(/Create a room/g)).toHaveLength(2); // button + empty-state copy
    expect(read('src/components/RoomView.jsx')).not.toContain('room-android-add-song');
    expect(read('src/components/CommunityInbox.jsx')).not.toContain('>Dedications<');
  });
  it('Friends tabs + dedications loading label', () => {
    const friends = read('src/components/MusicFriends.jsx');
    expect(friends).toContain("'Dedications'");
    expect(friends).toContain('Loading dedications…');
    expect(friends).not.toContain('Loading songs…');
  });
  it('karaoke sheet tabs with pinned Add/End, duplicates hidden in CSS', () => {
    const karaoke = read('src/components/KaraokeStage.jsx');
    expect(karaoke).toContain("['sing', 'Sing'], ['sound', 'Sound'], ['room', 'Room']");
    expect(karaoke).toContain('karaoke-sheet-pinned');
    expect(read('src/android1033.css')).toContain('.karaoke-android-sheet .screen-start');
  });
  it('version 1.0.33 / 432', () => {
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain("appVersionName = '1.0.33'");
    expect(gradle).toContain('appVersionCode = 432');
  });
});
