import { env } from '../config/env.js';
import { resolveYouTubeTrack, scoreYouTubeCandidate } from './searchService.js';
import { songMetadataKey } from './playlistImport.js';

export function createAutoDj({ prisma, apiKey = env.LASTFM_API_KEY, resolve = resolveYouTubeTrack, fetcher = fetch } = {}) {
  if (!apiKey || !prisma) return null;
  const active = new Map();

  async function findSimilar(track, trackKey) {
    const cached = await prisma.similarTrackCache.findUnique({ where: { trackKey } });
    if (Array.isArray(cached?.tracks)) return { tracks: cached.tracks };
    let similar = cached?.similar;
    if (!similar) {
      const query = new URLSearchParams({ method: 'track.getsimilar', track: track.title, artist: track.artist,
        api_key: apiKey, format: 'json', autocorrect: '1', limit: '5' });
      const response = await fetcher(`https://ws.audioscrobbler.com/2.0/?${query}`, { signal: AbortSignal.timeout(7000) });
      if (!response.ok) throw new Error('Last.fm is temporarily unavailable.');
      const data = await response.json();
      if (data.error && data.error !== 6) throw new Error('Last.fm is temporarily unavailable.');
      similar = (data.similartracks?.track ?? []).slice(0, 5).flatMap(({ name, artist }) =>
        name && artist?.name ? [{ title: name, artist: artist.name }] : []);
      await prisma.similarTrackCache.upsert({ where: { trackKey }, create: { trackKey, similar }, update: {} });
    }
    const tracks = [];
    const completed = { ...(cached?.matches ?? {}) };
    for (const suggestion of similar) {
      const { title, artist } = suggestion;
      const metadataKey = songMetadataKey(title, artist);
      let pick = completed[metadataKey];
      if (pick === undefined) {
        const fromPlaylist = await prisma.spotifyTrackMatch.findMany({ where: { metadataKey } });
        pick = fromPlaylist.find((match) => match.track?.youtubeId)?.track;
        if (!pick) {
          const result = await resolve(title, artist);
          if (/quota/i.test(result.error ?? '')) return { tracks, quotaExceeded: true };
          if (result.error) throw new Error(result.error);
          pick = result.item?.youtubeId && scoreYouTubeCandidate(result.item, title, artist) >= 60 ? result.item : null;
        }
        completed[metadataKey] = pick;
        await prisma.similarTrackCache.update({ where: { trackKey }, data: { matches: completed } });
      }
      if (pick) tracks.push(pick);
    }
    await prisma.similarTrackCache.update({ where: { trackKey }, data: { tracks } });
    return { tracks };
  }

  return (track) => {
    const trackKey = songMetadataKey(track.title, track.artist);
    if (!active.has(trackKey)) {
      active.set(trackKey, findSimilar(track, trackKey).finally(() => active.delete(trackKey)));
    }
    return active.get(trackKey);
  };
}
