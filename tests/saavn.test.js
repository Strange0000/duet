import { afterEach, expect, it, vi } from 'vitest';
import { RoomAudioPlayer, saavnCatalog, trialCatalog, roomPlaybackSource, saavn, saavnSearchEnabled } from '../src/players/SaavnPlayer';

import { resetSaavnApiState } from '../src/services/saavnApi';

afterEach(() => { vi.unstubAllGlobals(); resetSaavnApiState(); });
const catalog = saavnCatalog('https://catalog.test/api');
const song = { id: 'test_42', name: 'Midnight', duration: 190, artists: { primary: [{ name: 'Artist' }] },
  downloadUrl: [{ url: 'https://catalog.test/audio.mp3' }] };

it('searches only the selected source and shares IDs without audio links', async () => {
  const request = vi.fn(async () => Response.json({ data: { results: [song, { ...song, downloadUrl: [] }] } }));
  vi.stubGlobal('fetch', request);
  const results = await catalog.search('A & B', new AbortController().signal);
  expect(request.mock.calls[0][0]).toContain('query=A%20%26%20B');
  expect(results).toHaveLength(1);
  await catalog.search('A & B', new AbortController().signal);
  expect(request).toHaveBeenCalledTimes(1);
  expect(results[0]).toMatchObject({ title: 'Midnight', artist: 'Artist', saavnId: 'test_42' });
  expect(JSON.stringify(results)).not.toContain('audio.mp3');
});

it('rejects unexpected media hosts and invalid IDs', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ data: [{ ...song, downloadUrl: [{ url: 'https://saavncdn.com.example.org/a' }] }] }));
  const signal = new AbortController().signal;
  await expect(catalog.resolve(song.id, signal)).rejects.toThrow('unavailable');
  await expect(catalog.resolve('../anything', signal)).rejects.toThrow('Invalid');
});

it('keeps the newest song when requests finish out of order and handles blocked autoplay', async () => {
  vi.stubGlobal('Audio', class {
    pause() {}
    load() {}
    removeAttribute() {}
    play() { throw new DOMException('Gesture required', 'NotAllowedError'); }
  });
  const blocked = vi.fn();
  let release;
  const player = new RoomAudioPlayer({ onAutoplayBlocked: blocked }, {
    resolve: id => id === 'old' ? new Promise(resolve => { release = resolve; }) : 'new.mp3',
  });
  const old = player.loadTrack({ saavnId: 'old' });
  await player.loadTrack({ saavnId: 'new' }, 4500, true);
  release('old.mp3');
  await old;
  expect(blocked).toHaveBeenCalledOnce();
  expect(player.audio.src).toBe('new.mp3');
  expect(await player.getPosition()).toBe(4500);
  await player.seek(8650);
  expect(await player.getPosition()).toBe(8650);
  await player.destroy();
  expect(await player.getLoadedVideoId()).toBeNull();
});

it('keeps the catalog trial in one tab until opted out and ignores arbitrary endpoints', () => {
  const data = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: key => data.get(key), setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  });
  expect(trialCatalog('?saavn=https://example.org')).toBeUndefined();
  expect(trialCatalog('?saavn=1')).toBe('https://saavn.sumit.co/api');
  expect(trialCatalog('')).toBe('https://saavn.sumit.co/api');
  expect(trialCatalog('?saavn=0')).toBeUndefined();
  expect(trialCatalog('')).toBeUndefined();
});

it('plays a shared song for an invite guest without enabling search or changing their next source', async () => {
  expect(saavnSearchEnabled).toBe(false);
  const track = { saavnId: song.id };
  expect(roomPlaybackSource(track, 'youtube')).toBe('saavn');
  const url = 'https://aac.saavncdn.com/test.mp4';
  const request = vi.fn(async () => Response.json({ data: [{ ...song, downloadUrl: [{ url }] }] }));
  vi.stubGlobal('fetch', request);
  await expect(saavn.resolve(track.saavnId, new AbortController().signal)).resolves.toBe(url);
  expect(request.mock.calls[0][0]).toBe('https://saavn.sumit.co/api/songs/' + song.id);
  expect(roomPlaybackSource({ youtubeId: 'video' }, 'youtube')).toBe('youtube');
  expect(roomPlaybackSource({}, 'spotify')).toBe('spotify');
});

it('browses English tracks and checks beyond the first ten covers for a typed search', async () => {
  const results = [
    ...Array(10).fill({ ...song, language: 'instrumental' }),
    { ...song, language: 'English', name: 'Ride It' },
    { ...song, language: 'hindi' },
    { ...song, language: 'english', downloadUrl: [] },
  ];
  const request = vi.fn(async () => Response.json({ data: { results } }));
  vi.stubGlobal('fetch', request);
  for (const term of ['', 'Ride It']) {
    const tracks = await catalog.search(term, new AbortController().signal, true);
    expect(tracks.map(track => track.title)).toEqual(['Ride It']);
    const url = new URL(request.mock.calls.at(-1)[0]);
    expect(url.searchParams.get('limit')).toBe('40');
    expect(url.searchParams.get('query')).toBe(term || 'English songs');
  }
});

it('stops calling a rate-limited catalog and explains the limit', async () => {
  const limited = saavnCatalog('https://limited.test/api');
  const request = vi.fn(async () => new Response('error code: 1027', { status: 429 }));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  await expect(limited.search('test', signal)).rejects.toThrow('JioSaavn limit reached');
  // Circuit breaker: a second search must not spend another upstream request.
  await expect(limited.search('other', signal)).rejects.toThrow('JioSaavn limit reached');
  expect(request).toHaveBeenCalledTimes(1);
});

it('dedupes identical catalog requests across callers', async () => {
  const shared = saavnCatalog('https://shared.test/api');
  const request = vi.fn(async () => Response.json({ data: { results: [song] } }));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  const [a, b] = await Promise.all([shared.search('Midnight', signal), shared.search('Midnight', signal)]);
  expect(a).toEqual(b);
  expect(request).toHaveBeenCalledTimes(1);
});
