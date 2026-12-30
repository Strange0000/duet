import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read=(p)=>readFileSync(p,'utf8');
describe('1.0.19 pip/fullscreen/chat/dock/nav',()=>{
 it('fixes',()=>{
  const css=read('src/components/RoomAndroid.css');
  expect(css).toContain('html[data-android-pip="true"]');
  expect(css).toContain('data-android-tab="chat"] .room-messages');
  expect(read('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java')).toContain('SCREEN_ORIENTATION_LANDSCAPE');
  expect(read('src/components/RoomView.jsx')).toContain('data-dock-edge');
  expect(read('src/components/DuetProfile.css')).toContain('floating purple pill bottom nav everywhere');
  expect(read('src/components/StudioShell.jsx')).toContain('metadata.avatar_url');
  expect(read('android/app/build.gradle')).toContain("appVersionName = '1.0.19'");
  expect(read('android/app/build.gradle')).toContain('appVersionCode = 418');
 });
});
