import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
describe('android 1.0.25 startup crash guard', () => {
  it('version bumped', () => {
    const g = read('android/app/build.gradle');
    expect(g).toMatch(/appVersionName = '1\.0\.\d+'/);
    expect(g).toMatch(/appVersionCode = \d+/);
  });
  it('update check deferred and Throwable-guarded, no checkNow on launch', () => {
    const m = read('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java');
    expect(m).toContain('postDelayed');
    expect(m).toContain('catch (Throwable ignored)');
    expect(m).not.toContain('DuetUpdateWorker.checkNow(this);\n        if (Build.VERSION');
  });
  it('worker never crashes process', () => {
    const w = read('android/app/src/main/java/in/sumitjaiswal/duet/DuetUpdateWorker.java');
    expect(w).toContain('catch (Throwable');
    expect(w).not.toContain('import androidx.work');
  });
  it('no WorkManager keep rule needed (plain class since 1.0.30)', () => {
    expect(read('android/app/proguard-rules.pro')).not.toContain('androidx.work.WorkerParameters');
  });
});
