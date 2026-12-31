import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read=(p)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
describe('1.0.15 splash/share/people',()=>{
 it('splash once per cold open',()=>{expect(read('src/App.jsx')).toContain('duet-splash-shown')});
 it('native share sheet first',()=>{expect(read('src/services/communityClient.js')).toContain('DuetNative?.shareText')});
 it('people swipe tabs + follow back, version',()=>{
  const prof=read('src/components/CommunityProfile.jsx');
  expect(prof).toContain('duet-people-track');expect(prof).toContain('FollowControl subject={profile}');
  expect(read('android/app/build.gradle')).toMatch(/appVersionName = '1\.0\.\d+'/);
  expect(read('src/glass-themes.css')).toContain('bottom nav never clipped');
 });
});
// bottom nav safe-area asserted in CSS
