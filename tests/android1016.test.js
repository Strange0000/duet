import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p) => readFileSync(p, 'utf8');
describe('1.0.16 onPause + Listen rearrange + Lobby scroll + Queue row', () => {
  it('MainActivity.onPause is public (BridgeActivity override)', () => {
    const java = read('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java');
    expect(java).toContain('public void onPause()');
    expect(java).not.toContain('protected void onPause()');
  });
  it('transport is symbol icons only, no Previous/Play/Next words', () => {
    const view = read('src/components/RoomView.jsx');
    expect(view).not.toContain('room-transport-step-label');
    expect(view).toContain('aria-label="Previous"');
    expect(view).toContain('aria-label="Resync"');
  });
  it('lobby waiting fixed top, people list scrolls, invite below', () => {
    expect(read('src/components/RoomLobby.jsx')).toContain('room-lobby-waiting-section');
    const css = read('src/components/RoomAndroid.css');
    expect(css).toContain('room-lobby-people-section .room-lobby-list');
    expect(css).toContain('overflow-y: auto');
  });
  it('queue row single border, version 1.0.16 / 415', () => {
    expect(read('src/components/RoomAndroid.css')).toContain('Queue: one clean row');
    expect(read('android/app/build.gradle')).toContain("appVersionName = '1.0.16'");
    expect(read('android/app/build.gradle')).toContain('appVersionCode = 415');
  });
});
