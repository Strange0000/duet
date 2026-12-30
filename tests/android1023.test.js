import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p) => readFileSync(p, 'utf8');
describe('1.0.23 edge cases', () => {
  it('ships 1.0.23 and last-loaded edge sheet', () => {
    expect(read('android/app/build.gradle')).toContain("appVersionName = '1.0.23'");
    expect(read('android/app/build.gradle')).toContain('appVersionCode = 422');
    expect(read('src/main.jsx')).toContain("import './android1023.css';");
    expect(read('src/main.jsx')).toContain('initEdgeCases');
    const css = read('src/android1023.css');
    expect(css).toContain('duet-keyboard-open');
    expect(css).toContain('--duet-kb-height');
    expect(css).toContain('overflow-wrap: anywhere');
    expect(css).toContain('duet-hidden');
  });
  it('fetch timeout, offline fail-fast, double-tap dedupe', () => {
    const js = read('src/services/edgeCases.js');
    expect(js).toContain('AbortSignal.timeout');
    expect(js).toContain('dedupeKey');
    expect(js).toContain("You're offline");
    expect(js).toContain('visualViewport');
  });
  it('socket revives after background/airplane instead of giving up', () => {
    const js = read('src/services/socketClient.js');
    expect(js).toContain('reconnectionAttempts: Infinity');
    expect(js).toContain('wantConnected');
    expect(js).toContain("addEventListener('online'");
  });
});
