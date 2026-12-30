import { afterEach, expect, it, vi } from 'vitest';
import { RoomAudioPlayer, saavnCatalog, saavnSearchBase, roomPlaybackSource, saavn, saavnSearchEnabled } from '../src/players/SaavnPlayer';

import { resetSaavnApiState, resolveSaavnApiBase, saavnApiBase } from '../src/services/saavnApi';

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

it('defaults to the backend proxy, keeps the env override, and never accepts a catalog URL from a link', () => {
  // URL resolution: proxy under the Render backend by default.
  expect(resolveSaavnApiBase({ apiUrl: 'https://duet-backend-x9tm.onrender.com/' }))
    .toBe('https://duet-backend-x9tm.onrender.com/api/jiosaavn');
  expect(resolveSaavnApiBase({ apiUrl: '' })).toBe('/api/jiosaavn');
  expect(resolveSaavnApiBase({ override: 'https://catalog.example/api/', apiUrl: 'https://backend.example' }))
    .toBe('https://catalog.example/api');
  expect(saavnApiBase()).not.toContain('saavn.sumit.co');

  const data = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: key => data.get(key), setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  });
  const base = 'https://backend.example/api/jiosaavn';
  expect(saavnSearchBase('?saavn=https://example.org', base)).toBe(base);
  expect(saavnSearchBase('', base)).toBe(base);
  expect(saavnSearchBase('?saavn=0', base)).toBeUndefined();
  expect(saavnSearchBase('', base)).toBeUndefined();
  expect(saavnSearchBase('?saavn=1', base)).toBe(base);
});

it('plays a shared song for an invite guest through the backend proxy', async () => {
  expect(saavnSearchEnabled).toBe(true);
  const track = { saavnId: song.id };
  expect(roomPlaybackSource(track, 'youtube')).toBe('saavn');
  const url = 'https://aac.saavncdn.com/test.mp4';
  const request = vi.fn(async () => Response.json({ data: [{ ...song, downloadUrl: [{ url }] }] }));
  vi.stubGlobal('fetch', request);
  await expect(saavn.resolve(track.saavnId, new AbortController().signal)).resolves.toBe(url);
  expect(request.mock.calls[0][0]).toBe(saavnApiBase() + '/songs/' + song.id);
  expect(request.mock.calls[0][0]).not.toContain('saavn.sumit.co');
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
