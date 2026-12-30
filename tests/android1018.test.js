import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p) => readFileSync(p, 'utf8');
describe('1.0.18 lyrics/chat inner scroll', () => {
  it('outer fixed, inner lyrics/messages scroll, version', () => {
    const css = read('src/components/RoomAndroid.css');
    expect(css).toContain('1.0.18: Lyrics + Chat inner scroll only');
    expect(css).toContain('data-android-tab="lyrics"] .room-lyrics-panel');
    expect(css).toContain('data-android-tab="chat"] .room-messages');
    expect(read('android/app/build.gradle')).toContain("appVersionName = '1.0.18'");
    expect(read('android/app/build.gradle')).toContain('appVersionCode = 417');
  });
});
