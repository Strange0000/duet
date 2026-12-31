import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
describe('android 1.0.30 startup crash: no WorkManager auto-init', () => {
  it('version at least 1.0.30/429', () => {
    const g = read('android/app/build.gradle');
    expect(g).toMatch(/appVersionName = '1\.0\.(3[0-9]|[4-9][0-9])'/);
    expect(Number(g.match(/appVersionCode = (\d+)/)[1])).toBeGreaterThanOrEqual(429);
  });
  it('work-runtime dependency removed (auto-init ran before onCreate)', () => {
    const g = read('android/app/build.gradle');
    expect(g).not.toContain("implementation 'androidx.work:work-runtime");
    const w = read('android/app/src/main/java/in/sumitjaiswal/duet/DuetUpdateWorker.java');
    expect(w).not.toContain('import androidx.work');
    expect(w).toContain('AlarmManager');
    expect(w).toContain('catch (Throwable');
  });
  it('alarm receiver runs the check', () => {
    const r = read('android/app/src/main/java/in/sumitjaiswal/duet/DuetNotificationActionReceiver.java');
    expect(r).toContain('ACTION_UPDATE_CHECK');
    expect(r).toContain('DuetUpdateWorker.checkNow(context)');
  });
  it('onCreate non-essential steps Throwable-guarded', () => {
    const m = read('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java');
    for (const step of ['EdgeToEdge.enable(this)', 'registerNoisyReceiver()',
      'registerPipReceiver()', 'handleNotificationIntent(getIntent())']) {
      const at = m.indexOf(step);
      expect(at).toBeGreaterThan(-1);
      expect(m.slice(Math.max(0, at - 200), at)).toContain('try {');
    }
  });
});
