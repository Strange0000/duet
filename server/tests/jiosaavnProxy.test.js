import { describe, expect, it, vi } from 'vitest';
// index.js imports PrismaClient at module load; stub it so this suite runs
// where the generated Prisma client is unavailable (VM limit).
vi.mock('@prisma/client', () => ({ PrismaClient: class {} }));
import request from 'supertest';
import { createApp } from '../src/index.js';
import {
  createJiosaavnProxy,
  jiosaavnUpstreamPath,
  JiosaavnRateLimitError,
} from '../src/services/jiosaavnProxy.js';

const params = (obj) => new URLSearchParams(obj);
const okJson = (body) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });

describe('jiosaavn proxy path allowlist', () => {
  it('normalizes search and song routes and rejects everything else', () => {
    expect(jiosaavnUpstreamPath('/search/songs', params({ query: '  a   b ', limit: '999' })))
      .toBe('/search/songs?limit=40&query=a%20b');
    expect(jiosaavnUpstreamPath('/search/songs', params({ query: 'x' })))
      .toBe('/search/songs?limit=10&query=x');
    expect(jiosaavnUpstreamPath('/songs/abc_123-XYZ', params({}))).toBe('/songs/abc_123-XYZ');
    expect(jiosaavnUpstreamPath('/search/songs', params({ query: ' ' }))).toBeNull();
    expect(jiosaavnUpstreamPath('/songs/../admin', params({}))).toBeNull();
    expect(jiosaavnUpstreamPath('/albums', params({}))).toBeNull();
    expect(jiosaavnUpstreamPath('/', params({}))).toBeNull();
  });
});

describe('jiosaavn proxy cache/dedupe/breaker', () => {
  it('caches for the TTL and dedupes in-flight identical requests', async () => {
    let release;
    const fetcher = vi.fn(() => new Promise((resolve) => { release = () => resolve(okJson({ data: { results: [] } })); }));
    let nowMs = 1000;
    const proxy = createJiosaavnProxy({ upstream: 'https://catalog.test/api/', fetcher, now: () => nowMs });
    const a = proxy.get('/search/songs', params({ query: 'Midnight', limit: '10' }));
    const b = proxy.get('/search/songs', params({ query: ' Midnight ', limit: '10' }));
    release();
    await expect(a).resolves.toEqual({ data: { results: [] } });
    await expect(b).resolves.toEqual({ data: { results: [] } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe('https://catalog.test/api/search/songs?limit=10&query=Midnight');
    // Within TTL: served from cache, no upstream call.
    nowMs += 9 * 60 * 1000;
    await proxy.get('/search/songs', params({ query: 'Midnight', limit: '10' }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    // After TTL: one fresh upstream call.
    nowMs += 2 * 60 * 1000;
    const c = proxy.get('/search/songs', params({ query: 'Midnight', limit: '10' }));
    release();
    await c;
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('bounds the cache by evicting the oldest entries', async () => {
    const fetcher = vi.fn(async () => okJson({ data: [] }));
    const proxy = createJiosaavnProxy({ upstream: 'https://catalog.test/api', fetcher, maxEntries: 2 });
    for (const id of ['one', 'two', 'three']) await proxy.get(`/songs/${id}`, params({}));
    expect(proxy.cacheSize()).toBe(2);
    await proxy.get('/songs/one', params({})); // evicted -> upstream again
    expect(fetcher).toHaveBeenCalledTimes(4);
    await proxy.get('/songs/three', params({})); // still cached
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('opens the circuit breaker on upstream 429 and recovers after cooldown', async () => {
    let nowMs = 0;
    const fetcher = vi.fn(async () => ({
      ok: false, status: 429,
      headers: new Headers({ 'retry-after': '120' }),
      json: async () => ({}),
    }));
    const proxy = createJiosaavnProxy({ upstream: 'https://catalog.test/api', fetcher, now: () => nowMs });
    const first = await proxy.get('/search/songs', params({ query: 'x' })).catch((e) => e);
    expect(first).toBeInstanceOf(JiosaavnRateLimitError);
    expect(first.retryAfterMs).toBe(120000);
    // During cooldown no upstream request is spent, even for another song.
    await expect(proxy.get('/songs/abc', params({}))).rejects.toBeInstanceOf(JiosaavnRateLimitError);
    expect(fetcher).toHaveBeenCalledTimes(1);
    nowMs += 121000;
    fetcher.mockImplementation(async () => okJson({ data: [] }));
    await expect(proxy.get('/songs/abc', params({}))).resolves.toEqual({ data: [] });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('answers honestly on upstream failure/timeout without leaking the upstream', async () => {
    const failing = createJiosaavnProxy({
      upstream: 'https://secret-catalog.test/api',
      fetcher: async () => { throw new Error('connect secret-catalog.test failed'); },
    });
    const error = await failing.get('/songs/abc', params({})).catch((e) => e);
    expect(error.message).toBe('JioSaavn is unavailable. Try again later.');
    expect(error.message).not.toContain('secret-catalog');
    const badJson = createJiosaavnProxy({
      upstream: 'https://catalog.test/api',
      fetcher: async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => { throw new Error('nope'); } }),
    });
    await expect(badJson.get('/songs/abc', params({}))).rejects.toThrow('unavailable');
  });
});

describe('jiosaavn proxy HTTP surface + capabilities', () => {
  it('serves search/songs, 404s unknown routes, 429s with Retry-After, and reports capabilities', async () => {
    const fetcher = vi.fn(async (url) => (url.includes('query=limited')
      ? { ok: false, status: 429, headers: new Headers({ 'retry-after': '60' }), json: async () => ({}) }
      : okJson({ success: true, data: { results: [{ id: 's1' }] } })));
    vi.stubEnv('ENABLE_JIOSAAVN', 'true');
    const proxy = createJiosaavnProxy({ upstream: 'https://catalog.test/api', fetcher });
    // No autoDj injected: free Auto-DJ (no Last.fm key) is available by default.
    const backend = createApp({ jiosaavnProxy: proxy });
    try {
      const search = await request(backend.app).get('/api/jiosaavn/search/songs?query=Midnight&limit=10');
      expect(search.status).toBe(200);
      expect(search.body.data.results).toEqual([{ id: 's1' }]);
      const again = await request(backend.app).get('/api/jiosaavn/search/songs?query=Midnight&limit=10');
      expect(again.status).toBe(200);
      expect(fetcher).toHaveBeenCalledTimes(1); // shared backend cache

      const unknown = await request(backend.app).get('/api/jiosaavn/albums');
      expect(unknown.status).toBe(404);

      const limited = await request(backend.app).get('/api/jiosaavn/search/songs?query=limited');
      expect(limited.status).toBe(429);
      expect(limited.headers['retry-after']).toBe('60');
      expect(limited.body.code).toBe('SAAVN_RATE_LIMITED');
      expect(JSON.stringify(limited.body)).not.toContain('catalog.test');

      const providers = await request(backend.app).get('/api/providers');
      expect(providers.body.jiosaavn).toMatchObject({ available: true, via: 'backend-proxy' });
      expect(providers.body.autoDj).toEqual({ available: true, reason: 'Enabled' });
      expect(JSON.stringify(providers.body)).not.toMatch(/api_key|LASTFM/i);
    } finally {
      clearInterval(backend.cleanupInterval);
      backend.io.close();
      vi.unstubAllEnvs();
    }
  });

  it('reports Auto-DJ available with an injected service too', async () => {
    const backend = createApp({ autoDj: async () => ({ tracks: [] }) });
    try {
      const providers = await request(backend.app).get('/api/providers');
      expect(providers.body.autoDj).toEqual({ available: true, reason: 'Enabled' });
    } finally {
      clearInterval(backend.cleanupInterval);
      backend.io.close();
    }
  });
});
