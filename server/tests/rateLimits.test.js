import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';

// S6: expensive unauthenticated endpoints carry stricter per-IP quotas
// than the global 120/min limiter. Invalid requests still count toward
// the quota (the limiter runs before the handler), which lets these
// tests exercise the limits without calling external providers.
describe('per-endpoint rate limits (S6)', () => {
  let app;
  let cleanupInterval;

  function start() {
    ({ app, cleanupInterval } = createApp({ getLyrics: async () => ({ lrc: null }) }));
  }

  afterEach(() => clearInterval(cleanupInterval));

  it('limits playlist preview to 10 requests per 15 minutes per IP', async () => {
    start();
    for (let i = 0; i < 10; i += 1) {
      await request(app).post('/api/playlists/preview').send({ link: 'nope' }).expect(400);
    }
    const res = await request(app).post('/api/playlists/preview').send({ link: 'nope' }).expect(429);
    expect(res.body.error).toMatch(/playlist previews/i);
  });

  it('limits search to 30 requests per minute per IP', async () => {
    start();
    for (let i = 0; i < 30; i += 1) {
      await request(app).get('/api/search').expect(400);
    }
    const res = await request(app).get('/api/search').expect(429);
    expect(res.body.error).toMatch(/searches/i);
  });

  it('shares the search quota with YouTube lookup/resolve', async () => {
    start();
    for (let i = 0; i < 30; i += 1) {
      await request(app).get('/api/youtube/video').expect(400);
    }
    await request(app).get('/api/search').expect(429);
  });

  it('limits lyrics to 30 requests per minute per IP', async () => {
    start();
    for (let i = 0; i < 30; i += 1) {
      await request(app).get('/api/lyrics').expect(400);
    }
    const res = await request(app).get('/api/lyrics').expect(429);
    expect(res.body.error).toMatch(/lyrics/i);
  });

  it('upload limiter passes avatar requests through to the account router', async () => {
    start();
    // No accounts service in this app instance: the fallback router
    // answers 503, proving the limiter did not swallow the request.
    await request(app).put('/api/account/avatar').expect(503);
  });
});
