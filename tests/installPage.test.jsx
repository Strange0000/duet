// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

it('offers web access instead of missing Android downloads across the page', async () => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ windows: true, android: false }) }));
  const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android');
  const node = document.createElement('div');
  const root = createRoot(node);
  try {
    const { default: InstallPage } = await import('../src/components/InstallPage');
    await act(async () => root.render(<InstallPage appearance="dark" />));
    expect(node.querySelector('[data-kind="android"] a')?.getAttribute('href')).toBe('/studio');
    expect(node.querySelector('a[href$=".apk"]')).toBeNull();
    expect(node.querySelector('a[href$=".exe"]')).toBeTruthy();
    expect(node.querySelector('.install-sticky-bar')).toBeNull();
  } finally {
    act(() => root.unmount());
    ua.mockRestore();
    vi.unstubAllGlobals();
  }
});
