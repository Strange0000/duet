import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { expect, it, vi } from 'vitest';

it('keeps navigation URLs out of CacheStorage, including offline sign-in returns', async () => {
  const listeners = {};
  const caches = { open: vi.fn(), match: vi.fn() };
  const fetch = vi.fn().mockResolvedValueOnce(new Response('Duet')).mockRejectedValueOnce(new Error('offline'));
  vm.runInNewContext(await readFile(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    self: { location: { origin: 'https://duet.example' }, addEventListener: (name, callback) => { listeners[name] = callback; } },
    URL, Response, caches, fetch,
  });
  const request = { method: 'GET', mode: 'navigate', url: 'https://duet.example/sign-in?code=test-only' };
  for (const content of ['Duet', 'offline']) {
    let response;
    listeners.fetch({ request, respondWith: value => { response = value; } });
    expect(await (await response).text()).toContain(content);
  }
  expect(caches.open).not.toHaveBeenCalled();
  expect(caches.match).not.toHaveBeenCalled();
});
