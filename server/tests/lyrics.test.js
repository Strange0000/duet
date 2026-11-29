import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/index.js';
import { createLyricsService } from '../src/services/lyricsService.js';

const track = { title: 'Test Track', artist: 'Test Artist', duration: '180' };
const lrc = '[00:01.00] First test line\n[00:04.00] Second test line';

describe('GET /api/lyrics', () => {
  let app;
  let cleanupInterval;
  let fetchLyrics;

  function start(response, cache = new Map()) {
    const lyricsCache = {
      findUnique: async ({ where }) => cache.get(where.trackKey) ?? null,
      create: async ({ data }) => {
        cache.set(data.trackKey, data);
        return data;
      },
    };
    const transaction = { lyricsCache, $queryRaw: async () => [] };
    const prisma = {
      lyricsCache,
      $transaction: async (callback) => callback(transaction),
    };
    fetchLyrics = vi.fn().mockResolvedValue(response);
    ({ app, cleanupInterval } = createApp({ getLyrics: createLyricsService(prisma, fetchLyrics) }));
  }

  afterEach(() => clearInterval(cleanupInterval));

  it('serves a matching song from the database cache after the first request', async () => {
    start(Response.json({ trackName: track.title, artistName: track.artist, duration: 180, syncedLyrics: lrc }));
    await request(app).get('/api/lyrics').query(track).expect(200, { lrc, source: 'lrclib' });
    await request(app).get('/api/lyrics').query({ ...track, title: '  test track ' }).expect(200, { lrc, source: 'lrclib' });
    expect(fetchLyrics).toHaveBeenCalledTimes(1);
    const url = new URL(fetchLyrics.mock.calls[0][0]);
    expect(url.origin).toBe('https://lrclib.net');
    expect(url.searchParams.get('duration')).toBe('180');
  });

  it('matches punctuation variants in the title and artist and reuses the result', async () => {
    const query = { title: 'Midnight City', artist: 'M83', duration: '244' };
    start(Response.json({ trackName: 'Midnight City!', artistName: 'M83.', duration: 246, syncedLyrics: lrc }));

    await request(app).get('/api/lyrics').query(query).expect(200, { lrc, source: 'lrclib' });
    await request(app).get('/api/lyrics').query({ ...query, title: 'Midnight City!', artist: 'M83.' })
      .expect(200, { lrc, source: 'lrclib' });
    expect(fetchLyrics).toHaveBeenCalledTimes(1);
  });

  it('looks up a song again when the old cache key holds a miss', async () => {
    const oldKey = createHash('sha256').update(JSON.stringify(['midnight city', 'm83', 244])).digest('hex');
    const cache = new Map([[oldKey, { lrc: null, source: 'lrclib' }]]);
    const query = { title: 'Midnight City', artist: 'M83', duration: '244' };
    start(Response.json({ trackName: 'Midnight City', artistName: 'M83.', duration: 244, syncedLyrics: lrc }), cache);

    await request(app).get('/api/lyrics').query(query).expect(200, { lrc, source: 'lrclib' });
    await request(app).get('/api/lyrics').query(query).expect(200, { lrc, source: 'lrclib' });
    expect(fetchLyrics).toHaveBeenCalledTimes(1);
    expect(cache.get(oldKey)).toEqual({ lrc: null, source: 'lrclib' });
  });

  it('caches a missing result and returns a normal unavailable response', async () => {
    start(new Response(null, { status: 404 }));
    await request(app).get('/api/lyrics').query(track).expect(200, { lrc: null });
    await request(app).get('/api/lyrics').query(track).expect(200, { lrc: null });
    expect(fetchLyrics).toHaveBeenCalledTimes(1);
  });

  it.each([
    { trackName: 'Different recording', artistName: track.artist, duration: 180, syncedLyrics: lrc },
    { trackName: track.title, artistName: track.artist, duration: 183, syncedLyrics: lrc },
    { trackName: track.title, artistName: 'Other Artist.', duration: 180, syncedLyrics: lrc },
    { trackName: track.title, artistName: track.artist, duration: 180, syncedLyrics: 'Untimed text' },
  ])('does not return mismatched or unsynced lyrics', async (record) => {
    start(Response.json(record));
    await request(app).get('/api/lyrics').query(track).expect(200, { lrc: null });
  });

  it('does not store a temporary provider error as a missing song', async () => {
    start(new Response(null, { status: 429 }));
    await request(app).get('/api/lyrics').query(track).expect(503, { lrc: null });
    fetchLyrics.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await request(app).get('/api/lyrics').query(track).expect(200, { lrc: null });
    expect(fetchLyrics).toHaveBeenCalledTimes(2);
  });
});


it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('shares a single LRClib lookup across concurrent cache misses', async () => {
  const prisma = new PrismaClient();
  const title = `Lyrics integration ${randomUUID().replaceAll('-', '')}`;
  const artist = track.artist;
  const duration = 180;
  const trackKey = createHash('sha256')
    .update(JSON.stringify(['lyrics-v2', title.toLowerCase(), artist.toLowerCase(), duration])).digest('hex');
  const fetchLyrics = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    return Response.json({ trackName: title, artistName: artist, duration, syncedLyrics: lrc });
  });

  try {
    const first = createLyricsService(prisma, fetchLyrics);
    const second = createLyricsService(prisma, fetchLyrics);
    const query = { title, artist, duration };
    expect(await Promise.all([first(query), second(query)])).toEqual([
      { lrc, source: 'lrclib' }, { lrc, source: 'lrclib' },
    ]);
    expect(fetchLyrics).toHaveBeenCalledTimes(1);
    expect(await prisma.lyricsCache.findUnique({ where: { trackKey } })).toMatchObject({ lrc, source: 'lrclib' });
  } finally {
    await prisma.lyricsCache.deleteMany({ where: { trackKey } });
    await prisma.$disconnect();
  }
});
