import { expect, it, vi } from 'vitest';
import { createAutoDj } from '../src/services/autoDj.js';

// Free Auto-DJ (no Last.fm key): picks only from JioSaavn/Audius/iTunes/
// YouTube sources Duet already uses, mocked here. Never fake results.

const seed = { title: 'Midnight City', artist: 'M83', youtubeId: 'dX3k_QDnzHE', durationSec: 243 };
const okJson = (data) => ({ ok: true, status: 200, json: async () => data });

const saavnSong = (id, name, artist = 'M83') => ({
  id, name, duration: 240,
  artists: { primary: [{ name: artist }] },
  album: { name: 'Album' },
  image: [{ url: 'https://c.saavncdn.com/cover.jpg' }],
  downloadUrl: [{ url: 'https://aac.saavncdn.com/song.mp4' }],
});
const audiusTrack = (id, title, extra = {}) => ({
  id, title, duration: 230, is_streamable: true, is_stream_gated: false,
  user: { name: 'M83' }, artwork: { '150x150': 'https://example.com/a.jpg' }, ...extra,
});

// Routes the free HTTP sources (Audius + iTunes) by URL; Last.fm must
// never be called without a key.
function freeFetcher({ audius = [], itunes = [], genre = [] } = {}) {
  return vi.fn(async (url) => {
    const u = String(url);
    if (u.includes('audioscrobbler')) throw new Error('Last.fm called without a key');
    if (u.includes('api.audius.co')) return okJson({ data: audius });
    if (u.includes('itunes.apple.com')) {
      return okJson({ results: u.includes('term=Electronic') ? genre : itunes });
    }
    throw new Error(`Unexpected fetch ${u}`);
  });
}
const itunesSong = (trackName, artistName = 'M83') => ({
  trackName, artistName, primaryGenreName: 'Electronic',
});
const ytPick = (title, artist = 'M83') => ({
  item: {
    id: `yt-${title}`, youtubeId: `id-${title}`.padEnd(11, 'x').slice(0, 11),
    title: `${title} (Official Audio)`, artist, durationSec: 240,
    coverImage: 'https://i.ytimg.com/vi/x/hqdefault.jpg', sourceAttribution: 'YouTube',
  },
});

it('picks free JioSaavn + Audius songs by the artist, deduped vs seed/queue/history', async () => {
  const jiosaavn = {
    get: vi.fn(async () => ({
      data: {
        results: [
          saavnSong('s0', 'Midnight City'), // the seed itself
          saavnSong('s1', 'Wait'),
          saavnSong('s2', 'Outro'),
          saavnSong('s3', 'Reunion'),
          saavnSong('s4', 'Wait (Karaoke Version)'),
          saavnSong('s5', 'Other Artist Song', 'Someone Else'),
        ],
      },
    })),
  };
  const fetcher = freeFetcher({
    audius: [
      audiusTrack('a1', 'Steve McQueen'),
      audiusTrack('a2', 'Gated Song', { is_stream_gated: true }),
      audiusTrack('a3', 'Claudia Lewis'),
      audiusTrack('a4', 'Wait'), // same title as a Saavn pick: deduped
    ],
  });
  const resolve = vi.fn();
  const autoDj = createAutoDj({
    apiKey: '', jiosaavn, saavnEnabled: true, fetcher, resolve,
    searchYouTube: vi.fn(),
  });
  expect(autoDj).toBeTypeOf('function'); // no key, still available

  const exclude = [
    seed,
    { title: 'Outro', artist: 'M83', saavnId: 's2' }, // already queued
    { title: 'Steve McQueen', artist: 'M83', audiusId: 'a1' }, // already played
  ];
  const { tracks, unavailable, quotaExceeded } = await autoDj(seed, { exclude });
  expect(unavailable).toBeUndefined();
  expect(quotaExceeded).toBeUndefined();
  expect(tracks.map((t) => t.title)).toEqual(['Wait', 'Claudia Lewis', 'Reunion']);
  expect(tracks[0]).toMatchObject({ saavnId: 's1', sourceAttribution: 'JioSaavn' });
  expect(tracks[1]).toMatchObject({ audiusId: 'a3', sourceAttribution: 'Audius' });
  // Pool was healthy, so no quota-spending YouTube resolves ran.
  expect(resolve).not.toHaveBeenCalled();
});

it('caches the pool per seed song and re-applies per-room dedupe', async () => {
  const jiosaavn = { get: vi.fn(async () => ({ data: { results: [saavnSong('s1', 'Wait'), saavnSong('s2', 'Outro')] } })) };
  const fetcher = freeFetcher({ audius: [audiusTrack('a1', 'Reunion')] });
  const autoDj = createAutoDj({
    apiKey: '', jiosaavn, saavnEnabled: true, fetcher,
    resolve: vi.fn(async () => ({ item: null, configured: false })),
    searchYouTube: vi.fn(async () => ({ items: [], configured: false })),
  });
  const first = await autoDj(seed, { exclude: [seed] });
  expect(first.tracks.map((t) => t.title)).toEqual(['Wait', 'Reunion', 'Outro']);
  const calls = fetcher.mock.calls.length + jiosaavn.get.mock.calls.length;
  const second = await autoDj(seed, { exclude: [seed, { title: 'Wait', artist: 'M83' }] });
  expect(second.tracks.map((t) => t.title)).toEqual(['Reunion', 'Outro']);
  expect(fetcher.mock.calls.length + jiosaavn.get.mock.calls.length).toBe(calls);
});

it('fills a thin pool from iTunes artist + genre, resolved to real YouTube videos', async () => {
  const fetcher = freeFetcher({
    audius: [],
    itunes: [itunesSong('Midnight City'), itunesSong('Wait'), itunesSong('Outro')],
    genre: [itunesSong('Genesis', 'Grimes'), itunesSong('Oblivion', 'Grimes')],
  });
  const resolve = vi.fn(async (title, artist) => ytPick(title, artist));
  const autoDj = createAutoDj({
    apiKey: '', fetcher, resolve, searchYouTube: vi.fn(),
  });
  const { tracks } = await autoDj(seed, { exclude: [seed] });
  expect(tracks.map((t) => t.title)).toEqual([
    'Wait (Official Audio)', 'Outro (Official Audio)', 'Genesis (Official Audio)', 'Oblivion (Official Audio)',
  ]);
  expect(tracks.every((t) => t.youtubeId)).toBe(true);
  expect(resolve.mock.calls.length).toBeLessThanOrEqual(7); // capped resolves
});

it('reports unavailable only when every source fails, and does not cache the failure', async () => {
  const fetcher = vi.fn(async () => { throw new Error('network down'); });
  const autoDj = createAutoDj({
    apiKey: '',
    jiosaavn: { get: vi.fn(async () => { throw new Error('429'); }) },
    saavnEnabled: true,
    fetcher,
    resolve: vi.fn(async () => ({ item: null, configured: false })),
    searchYouTube: vi.fn(async () => { throw new Error('down'); }),
  });
  expect(await autoDj(seed, { exclude: [seed] })).toEqual({ tracks: [], unavailable: true });
  const calls = fetcher.mock.calls.length;
  expect(await autoDj(seed, { exclude: [seed] })).toEqual({ tracks: [], unavailable: true });
  expect(fetcher.mock.calls.length).toBeGreaterThan(calls); // retried, not cached
});

it('reports quotaExceeded (not unavailable) when YouTube quota blocks the only fill path', async () => {
  const fetcher = freeFetcher({ audius: [], itunes: [itunesSong('Wait')] });
  const autoDj = createAutoDj({
    apiKey: '',
    fetcher,
    resolve: vi.fn(async () => ({ item: null, configured: true, error: 'YouTube search quota exhausted for today' })),
    searchYouTube: vi.fn(async () => ({ items: [], configured: true, error: 'YouTube search quota exhausted for today' })),
  });
  expect(await autoDj(seed, { exclude: [seed] })).toEqual({ tracks: [], quotaExceeded: true });
});

it('skips JioSaavn when the server has it disabled, Audius still picks', async () => {
  const jiosaavn = { get: vi.fn() };
  const fetcher = freeFetcher({ audius: [audiusTrack('a1', 'Wait')] });
  const autoDj = createAutoDj({
    apiKey: '', jiosaavn, saavnEnabled: false, fetcher,
    resolve: vi.fn(async () => ({ item: null, configured: false })),
    searchYouTube: vi.fn(async () => ({ items: [], configured: false })),
  });
  const { tracks } = await autoDj(seed, { exclude: [seed] });
  expect(tracks.map((t) => t.title)).toEqual(['Wait']);
  expect(jiosaavn.get).not.toHaveBeenCalled();
});

it('never invents picks: sources succeeding with nothing similar returns empty, not unavailable', async () => {
  const fetcher = freeFetcher({ audius: [], itunes: [] });
  const autoDj = createAutoDj({
    apiKey: '', fetcher,
    resolve: vi.fn(async () => ({ item: null, configured: false })),
    searchYouTube: vi.fn(async () => ({ items: [], configured: false })),
  });
  expect(await autoDj(seed, { exclude: [seed] })).toEqual({ tracks: [] });
});
