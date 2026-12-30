import { expect, it, vi } from 'vitest';
import { createPlaylistImporter, parsePlaylistLink } from '../src/services/playlistImport.js';
import { createAutoDj } from '../src/services/autoDj.js';

const song = { id: 'yt-matched', youtubeId: 'dX3k_QDnzHE', title: 'Midnight City', artist: 'M83', durationSec: 243 };
const response = (data) => ({ ok: true, json: async () => data });
const listId = 'PL0123456789abcde';
const spotifyId = 'a'.repeat(22);

it('parses trusted playlist URLs, reads pages in order and reports the first-50 limit and missing videos', async () => {
  expect(parsePlaylistLink(`https://music.youtube.com/playlist?list=${listId}`)).toEqual({ source: 'youtube', id: listId });
  expect(parsePlaylistLink(`https://youtube.com.example.com/playlist?list=${listId}`)).toBeNull();
  const entries = Array.from({ length: 51 }, (_, position) => ({
    contentDetails: { videoId: String(position) }, snippet: { title: `Video ${position}` },
  }));
  const tokens = [];
  const fetcher = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('playlistItems')) {
      const token = u.searchParams.get('pageToken');
      tokens.push(token);
      return response({ items: token ? entries.slice(25) : entries.slice(0, 25), pageInfo: { totalResults: 51 },
        ...(token ? {} : { nextPageToken: 'second' }) });
    }
    expect(u.searchParams.get('id').split(',')).toHaveLength(50);
    return response({ items: entries.slice(0, 50).filter((_, index) => index !== 4).map((entry) => ({
      id: entry.contentDetails.videoId, snippet: entry.snippet, status: { embeddable: true },
    })) });
  };
  const quota = vi.fn(() => true);
  const importer = createPlaylistImporter({ config: { YOUTUBE_API_KEY: 'fixture' }, fetcher, useQuota: quota });
  const result = await importer.youtube(listId, () => {});
  expect(tokens).toEqual([null, 'second']);
  expect(result.entries).toHaveLength(50);
  expect(result.limited).toBe(true);
  expect(result.entries[4]).toEqual({ title: 'Video 4', reason: 'Video is private, deleted, or unavailable for embedding.' });
  expect(result.entries[49].track.title).toBe('Video 49');
  expect(quota.mock.calls).toEqual([[1], [1], [1]]);
  await expect(importer.spotify(spotifyId, () => {})).rejects.toThrow('Spotify import is not set up yet.');
});

it('reuses every saved Spotify match and stops uncached searches on quota exhaustion', async () => {
  const saved = new Map();
  const findUnique = vi.fn(async ({ where }) => saved.get(where.spotifyId));
  const upsert = vi.fn(async ({ create }) => saved.set(create.spotifyId, create));
  const tracks = [1, 2].map((id) => ({ item: { id: String(id), name: song.title,
    artists: [{ name: song.artist }], type: 'track', duration_ms: 243000 } }));
  const fetcher = vi.fn(async (url) => url.includes('accounts.spotify')
    ? response({ access_token: 'test-only' }) : response({ total: tracks.length, items: tracks }));
  const resolve = vi.fn().mockResolvedValue({ item: song });
  const config = { YOUTUBE_API_KEY: 'fixture', SPOTIFY_CLIENT_ID: 'fixture', SPOTIFY_CLIENT_SECRET: 'fixture' };
  const importer = createPlaylistImporter({ config, fetcher, resolve, prisma: { spotifyTrackMatch: { findUnique, upsert } } });
  const first = await importer.spotify(spotifyId, () => {});
  const second = await importer.spotify(spotifyId, () => {});
  expect(first.entries).toEqual(second.entries);
  expect(resolve).toHaveBeenCalledTimes(2);
  saved.set('1', { track: {} });
  const recovered = await importer.spotify(spotifyId, () => {});
  expect(recovered.entries).toEqual(first.entries);
  expect(resolve).toHaveBeenCalledTimes(3);
  saved.clear();
  resolve.mockClear().mockResolvedValue({ error: 'YouTube search quota exhausted for today' });
  const failed = await importer.spotify(spotifyId, () => {});
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(failed.entries.every((entry) => entry.reason.includes('quota'))).toBe(true);
});

it('Auto-DJ is free without a Last.fm key; a key only adds Last.fm picks, caches reused', async () => {
  const getTrack = vi.fn().mockResolvedValue({ item: song });
  const fetcher = vi.fn(async (url) => {
    const u = String(url);
    if (u.includes('audioscrobbler')) return response({ similartracks: { track: [{ name: song.title, artist: { name: song.artist } }] } });
    if (u.includes('api.audius.co')) return response({ data: [] });
    if (u.includes('itunes.apple.com')) return response({ results: [] });
    throw new Error(`Unexpected fetch ${u}`);
  });
  let row;
  const similarTrackCache = {
    findUnique: vi.fn(async () => row),
    upsert: vi.fn(async ({ create }) => { row = create; }),
    update: vi.fn(async ({ data }) => { Object.assign(row, data); }),
  };
  const spotifyTrackMatch = { findMany: vi.fn().mockResolvedValue([{ track: song }]) };
  const prisma = { similarTrackCache, spotifyTrackMatch };
  const noKey = createAutoDj({ prisma, apiKey: '', fetcher, resolve: getTrack,
    searchYouTube: vi.fn(async () => ({ items: [], configured: false })) });
  expect(noKey).toBeTypeOf('function'); // free path: available with no key
  expect(await noKey({ title: 'A song', artist: 'An artist' })).toEqual({ tracks: [] });
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('audioscrobbler'))).toBe(false);
  const find = createAutoDj({ prisma, apiKey: 'fixture', fetcher, resolve: getTrack,
    searchYouTube: vi.fn(async () => ({ items: [], configured: false })) });
  expect((await find({ title: 'A song', artist: 'An artist' })).tracks).toEqual([expect.objectContaining(song)]);
  expect((await find({ title: 'A song', artist: 'An artist' })).tracks).toEqual([expect.objectContaining(song)]);
  expect(fetcher.mock.calls.filter(([url]) => String(url).includes('audioscrobbler'))).toHaveLength(1);
  expect(getTrack).not.toHaveBeenCalled();
});
