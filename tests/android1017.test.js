import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p) => readFileSync(p, 'utf8');
describe('1.0.17 queue scroll', () => {
  it('queue list scrolls above mini-player/bottom bar, version', () => {
    const css = read('src/components/RoomAndroid.css');
    expect(css).toContain('1.0.17: Queue page scrolls');
    expect(css).toContain('touch-action: pan-y');
    expect(read('android/app/build.gradle')).toContain("appVersionName = '1.0.18'");
    expect(read('android/app/build.gradle')).toContain('appVersionCode = 417');
  });
});
