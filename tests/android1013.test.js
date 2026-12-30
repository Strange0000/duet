import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
describe('1.0.13 phone fixes', () => {
  it('fullscreen sensor-landscape, exit portrait, manifest unspecified', () => {
    const main = read('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java');
    expect(main).toContain('SCREEN_ORIENTATION_SENSOR_LANDSCAPE');
    expect(main).toContain('enabled ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT');
    expect(read('android/app/src/main/AndroidManifest.xml')).toContain('screenOrientation="unspecified"');
  });
  it('PiP state synchronous + onPause fallback', () => {
    const main = read('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java');
    expect(main).toContain('volatile boolean pipPlaying');
    expect(main).toContain('protected void onPause()');
  });
  it('profile calm buttons + Feed/Grid icons, QR sheet, version', () => {
    expect(read('src/components/CommunityProfile.jsx')).toContain('LayoutGrid');
    expect(read('src/components/DuetProfile.css')).toContain('1.0.13 phone fix');
    expect(read('src/components/RoomAndroid.css')).toContain('1.0.13 QR/share page');
    expect(read('android/app/build.gradle')).toContain("appVersionName = '1.0.15'");
    expect(read('android/app/build.gradle')).toContain('appVersionCode = 414');
  });
});
