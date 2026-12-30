// @vitest-environment jsdom
// Android launch splash v5: pair corners, icon faders, wordmark/tagline,
// auto-finish, tap-to-skip, reduced-motion short hold, Android-only gate.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AndroidSplash, { SPLASH_MS, SPLASH_REDUCED_MS } from '../src/components/AndroidSplash';

let container; let root;
beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.useRealTimers();
  localStorage.clear();
});

async function render(onDone) {
  await act(async () => { root.render(<AndroidSplash onDone={onDone} />); });
}

describe('Android splash v5', () => {
  it('shows pair, three faders, wordmark and tagline, then finishes', async () => {
    const onDone = vi.fn();
    await render(onDone);
    expect(container.querySelector('.duet-splash-man')).toBeTruthy();
    expect(container.querySelector('.duet-splash-woman')).toBeTruthy();
    expect(container.querySelectorAll('.duet-splash-fader')).toHaveLength(3);
    expect(container.textContent).toContain('Duet');
    expect(container.textContent).toContain('together.');
    await act(async () => { vi.advanceTimersByTime(SPLASH_MS); });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('tap skips', async () => {
    const onDone = vi.fn();
    await render(onDone);
    await act(async () => {
      container.querySelector('[data-testid="android-splash"]').click();
      vi.advanceTimersByTime(200);
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('reduced motion gets the short static hold', async () => {
    localStorage.setItem('duet-accessibility-prefs', JSON.stringify({ reduceMotion: true }));
    const onDone = vi.fn();
    await render(onDone);
    expect(container.querySelector('.is-reduced')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(SPLASH_REDUCED_MS); });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('is gated to Android in App.jsx and ships 1.0.13 / 412', () => {
    const app = readFileSync('src/App.jsx', 'utf8');
    expect(app).toContain('useState(isAndroidApp || devSplash)');
    expect(app).toContain("lazy(() => import('./components/AndroidSplash'))");
    const gradle = readFileSync('android/app/build.gradle', 'utf8');
    expect(gradle).toContain("appVersionName = '1.0.13'");
    expect(gradle).toContain('appVersionCode = 412');
  });
});
