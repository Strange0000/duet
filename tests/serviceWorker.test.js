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

it('only stores versioned assets and ignores range requests and mutable files', async () => {
  const listeners = {};
  const cache = { match: vi.fn().mockResolvedValue(undefined), put: vi.fn().mockResolvedValue(undefined) };
  const caches = { open: vi.fn(async () => cache) };
  const fetch = vi.fn(async () => new Response('Duet bundle', { headers: { 'Content-Type': 'text/javascript' } }));
  vm.runInNewContext(await readFile(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    self: { location: { origin: 'https://duet.example' }, addEventListener: (name, callback) => { listeners[name] = callback; } },
    URL, Response, caches, fetch,
  });
  function dispatch(path, headers = new Headers()) {
    let response;
    listeners.fetch({
      request: { method: 'GET', url: 'https://duet.example' + path, headers },
      respondWith: value => { response = value; },
    });
    return response;
  }
  expect(dispatch('/hero.webp')).toBeUndefined();
  expect(dispatch('/assets/film-abcdefgh.mp4', new Headers({ range: 'bytes=0-20' }))).toBeUndefined();
  expect(dispatch('/api/example-abcdefgh.js')).toBeUndefined();
  expect(caches.open).not.toHaveBeenCalled();
  const path = '/assets/index-D-w-9D_h.js';
  expect(await (await dispatch(path)).text()).toBe('Duet bundle');
  expect(cache.put).toHaveBeenCalledTimes(1);
  cache.match.mockResolvedValueOnce(new Response('Cached bundle'));
  expect(await (await dispatch(path)).text()).toBe('Cached bundle');
  expect(fetch).toHaveBeenCalledTimes(1);
});
