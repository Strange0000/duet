import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read=(p)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
describe('1.0.15 popup + profile grid',()=>{
 it('popup pointer drag pinch resize, width var',()=>{
  const room=read('src/components/RoomView.jsx');
  expect(room).toContain('dockPointersRef');expect(room).toContain('dock-catcher');expect(room).toContain("'--dock-w'");
  expect(read('src/components/RoomDock.css')).toContain('var(--dock-w');
 });
 it('profile grid only, tap opens viewer, version',()=>{
  const prof=read('src/components/CommunityProfile.jsx');
  expect(prof).not.toContain('social-profile-layout');expect(prof).toContain('duet-post-viewer');expect(prof).toContain('setOpenPostId(id)');
  expect(read('android/app/build.gradle')).toMatch(/appVersionName = '1\.0\.\d+'/);
 });
});
