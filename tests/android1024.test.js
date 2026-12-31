import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p) => readFileSync(p, 'utf8');
describe('1.0.24 automatic background update notification', () => {
  it('ships versioned APK (WorkManager removed in 1.0.30)', () => {
    expect(read('android/app/build.gradle')).toMatch(/appVersionName = '1\.0\.\d+'/);
    expect(read('android/app/build.gradle')).toMatch(/appVersionCode = \d+/);
    expect(read('android/app/build.gradle')).not.toContain("implementation 'androidx.work:work-runtime");
  });
  it('worker checks manifest periodically even when closed', () => {
    const worker = read('android/app/src/main/java/in/sumitjaiswal/duet/DuetUpdateWorker.java');
    expect(worker).toContain('setInexactRepeating');
    expect(worker).toContain('AlarmManager');
    expect(worker).toContain('manifest.json');
    expect(worker).toContain('DuetNotifications.showUpdate');
    expect(worker).toContain('compareVersions');
  });
  it('launch schedules worker, checks now, asks permission', () => {
    const main = read('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java');
    expect(main).toContain('DuetUpdateWorker.schedule(this)');
    expect(main).toContain('DuetUpdateWorker.checkNow(this)');
    expect(main).toContain('POST_NOTIFICATIONS');
  });
  it('settings check is a test trigger for the worker', () => {
    expect(read('src/components/AppSettingsSections.jsx')).toContain('checkUpdateNow');
    expect(read('android/app/src/main/java/in/sumitjaiswal/duet/DuetNativeBridge.java'))
      .toContain('DuetUpdateWorker.checkNow(activity)');
  });
});
