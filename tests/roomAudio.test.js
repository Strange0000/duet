import { afterEach, expect, it, vi } from 'vitest';
import { searchAudius, audiusStream, mixResults } from '../src/services/roomAudio';
import { audioId, roomPlaybackSource, RoomAudioPlayer } from '../src/players/SaavnPlayer';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('shows only publicly streamable Audius recordings and uses a fixed stream endpoint', async () => {
  const song = { id: 'abc', title: 'Tune', user: { name: 'Artist' }, duration: 60, is_streamable: true };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: [
    song, { ...song, is_stream_gated: true }, { ...song, access: { stream: false } },
    { ...song, id: '../abc' }, { ...song, is_streamable: false },
  ] })));
  const tracks = await searchAudius('Test & more', new AbortController().signal);
  expect(tracks).toHaveLength(1);
  expect(tracks[0]).toMatchObject({ artist: 'Artist', audiusId: 'abc' });
  expect(roomPlaybackSource(tracks[0], 'youtube')).toBe('audius');
  expect(audiusStream(audioId(tracks[0]))).toBe('https://api.audius.co/v1/tracks/abc/stream?app_name=Duet');
  expect(() => audiusStream('../test')).toThrow();
  expect(mixResults([[1, 4], [], [2, 5], [3]])).toEqual([1, 2, 3, 4, 5]);
});

it('releases the temporary audio URL when the player leaves the room', async () => {
  vi.stubGlobal('Audio', class { pause() {} load() {} removeAttribute() {} });
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const player = new RoomAudioPlayer({}, { resolve: async () => new Blob(['track']) }, 'upload');
  await player.loadTrack({ uploadId: 'abc' });
  expect(await player.getLoadedVideoId()).toBe('abc');
  const url = player.audio.src;
  expect(url).toMatch(/^blob:/);
  await player.destroy();
  expect(revoke).toHaveBeenCalledWith(url);
});
