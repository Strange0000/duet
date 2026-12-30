// Auto-DJ: similar-song picks when the queue is about to end.
//
// Free by default — no Last.fm key or payment (Sumit skipped Last.fm on
// 2026-12-30; its API is Pro-only now). Picks come only from sources Duet
// already uses, and only real, playable tracks those sources return —
// never invented results:
//   - JioSaavn (through the shared backend proxy cache/breaker) and Audius:
//     other songs by the same artist, directly playable audio.
//   - iTunes Search (free, no key): other songs by the artist, plus the
//     artist's genre for wider picks; iTunes itself is metadata only, so a
//     candidate is used only once it resolves to a real YouTube video.
//   - YouTube search (existing quota-guarded service): last-resort fill.
// LASTFM_API_KEY stays an optional enhancement: if a key is ever set (and
// Prisma is available for its cache), Last.fm similar tracks join the pool;
// without it the free path above is the whole feature.
//
// Rate-limit friendly: one pool per seed song is cached in memory for
// 30 minutes and shared across rooms (in-flight requests dedupe), YouTube
// resolves only run to fill a thin pool and are capped, and the JioSaavn
// proxy adds its own shared cache + 429 breaker underneath. Queue/history
// dedupe is applied per room after the cached pool is read, so a cached
// pool never re-adds a song a room already has or just played.

import { env } from '../config/env.js';
import { resolveYouTubeTrack, scoreYouTubeCandidate, searchYouTubeVideos } from './searchService.js';
import { songMetadataKey } from './playlistImport.js';

const POOL_SIZE = 12; // cached candidates; rooms take up to PICKS_PER_ROUND
const PICKS_PER_ROUND = 5;
const CACHE_TTL_MS = 30 * 60 * 1000;
const EMPTY_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const MAX_ITUNES_RESOLVES = 4;
const MAX_GENRE_RESOLVES = 3;
const BAD_VARIANT = /\b(karaoke|cover|nightcore|slowed|reverb|sped up|8d audio|instrumental|tribute|remix|mashup|type beat|8-bit|16-bit|emulation)\b/i;
const GENERIC_ARTISTS = new Set(['', 'unknown artist', 'youtube', 'youtube music', 'various artists']);

const normalize = (value) => String(value || '')
  .normalize('NFKC')
  .toLowerCase()
  .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const primaryArtist = (artist) => String(artist || '')
  .split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bwith\b)\s*/i)[0]
  .replace(/\s*-\s*topic$/i, '')
  .trim();

const ENTITIES = { '&quot;': '"', '&#039;': "'", '&apos;': "'", '&amp;': '&', '&lt;': '<', '&gt;': '>' };
const clip = (value, max = 200) => String(value || '')
  .replace(/&(?:quot|#039|apos|amp|lt|gt);/g, (m) => ENTITIES[m])
  .trim().slice(0, max);

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.href.length <= 500 ? url.href : null;
  } catch {
    return null;
  }
}

// A candidate is only ever queued when it is a real playable recording:
// a source id Duet can play, a sane duration, and not a karaoke/cover/etc.
function playable(track) {
  if (!track?.title?.trim() || !track?.artist?.trim()) return null;
  if (!(track.youtubeId || track.saavnId || track.audiusId)) return null;
  const durationSec = Number(track.durationSec);
  if (!Number.isFinite(durationSec) || durationSec < 60 || durationSec > 1200) return null;
  if (BAD_VARIANT.test(track.title)) return null;
  const attributionUrl = httpsUrl(track.attributionUrl);
  return {
    id: clip(track.id, 128),
    title: clip(track.title),
    artist: clip(track.artist),
    album: clip(track.album) || 'Single',
    durationSec: Math.round(durationSec),
    coverImage: httpsUrl(track.coverImage),
    ...(track.youtubeId ? { youtubeId: track.youtubeId } : {}),
    ...(track.saavnId ? { saavnId: track.saavnId } : {}),
    ...(track.audiusId ? { audiusId: track.audiusId } : {}),
    ...(clip(track.sourceAttribution, 120)
      ? { sourceAttribution: clip(track.sourceAttribution, 120) } : {}),
    ...(attributionUrl ? { attributionUrl } : {}),
  };
}

function artistMatches(candidateArtist, seedArtist) {
  const candidate = normalize(candidateArtist);
  const seed = normalize(seedArtist);
  if (!candidate || !seed) return false;
  return candidate.includes(seed) || seed.includes(candidate);
}

export function createAutoDj({
  prisma,
  apiKey = env.LASTFM_API_KEY,
  resolve = resolveYouTubeTrack,
  searchYouTube = searchYouTubeVideos,
  fetcher = fetch,
  jiosaavn = null,
  // Mirrors the room-track validator: JioSaavn picks only while the server
  // has JioSaavn enabled. Tests inject `jiosaavn` and set this explicitly.
  saavnEnabled = process.env.ENABLE_JIOSAAVN === 'true',
  now = Date.now,
} = {}) {
  const cache = new Map(); // trackKey -> { at, pool, result }
  const active = new Map(); // trackKey -> Promise<poolResult>

  async function fetchJson(url) {
    const response = await fetcher(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Auto-DJ source HTTP ${response.status}`);
    return response.json();
  }

  // --- Free sources -------------------------------------------------------

  async function saavnCandidates(seed, artist) {
    if (!jiosaavn || !saavnEnabled) return null; // not attempted
    const params = new URLSearchParams({ query: artist, limit: '40' });
    const json = await jiosaavn.get('/search/songs', params);
    const results = json?.data?.results;
    if (!Array.isArray(results)) throw new Error('JioSaavn returned an invalid response.');
    return results
      .filter((song) => /^[\w-]{1,64}$/.test(song?.id || '') && song.name?.trim())
      .filter((song) => (Array.isArray(song.downloadUrl) ? song.downloadUrl : [])
        .some((link) => httpsUrl(link?.url)))
      .map((song) => playable({
        id: `saavn-${song.id}`,
        saavnId: song.id,
        title: song.name,
        artist: song.artists?.primary?.map((a) => a.name).filter(Boolean).join(', ') || 'Unknown artist',
        album: song.album?.name,
        durationSec: song.duration,
        coverImage: song.image?.at(-1)?.url,
        sourceAttribution: 'JioSaavn',
      }))
      .filter(Boolean)
      .filter((track) => artistMatches(track.artist, artist)
        && normalize(track.title) !== normalize(seed.title));
  }

  async function audiusCandidates(seed, artist) {
    const params = new URLSearchParams({ query: artist, app_name: 'Duet', limit: '20' });
    const json = await fetchJson(`https://api.audius.co/v1/tracks/search?${params}`);
    if (!Array.isArray(json?.data)) throw new Error('Audius returned an invalid response.');
    return json.data
      .filter((t) => t?.is_streamable && !t.is_stream_gated && !t.stream_conditions
        && t.access?.stream !== false && /^[a-zA-Z0-9]{1,32}$/.test(t.id ?? ''))
      .map((t) => playable({
        id: `audius-${t.id}`,
        audiusId: t.id,
        title: t.title,
        artist: t.user?.name || 'Unknown artist',
        durationSec: t.duration,
        coverImage: t.artwork?.['150x150'],
        sourceAttribution: 'Audius',
      }))
      .filter(Boolean)
      .filter((track) => artistMatches(track.artist, artist)
        && normalize(track.title) !== normalize(seed.title));
  }

  // iTunes is metadata only (30s previews are never queued): it discovers
  // other songs by the artist and the artist's genre; each candidate must
  // still resolve to a real YouTube video before it can be picked.
  async function itunesDiscovery(seed, artist) {
    const params = new URLSearchParams({
      term: artist, media: 'music', entity: 'song', limit: '25',
    });
    const json = await fetchJson(`https://itunes.apple.com/search?${params}`);
    if (!Array.isArray(json?.results)) throw new Error('iTunes returned an invalid response.');
    const songs = json.results.filter((item) => item.trackName?.trim() && item.artistName?.trim());
    const byArtist = songs.filter((item) => artistMatches(item.artistName, artist)
      && normalize(item.trackName) !== normalize(seed.title));
    const genreCounts = new Map();
    for (const item of songs) {
      if (item.primaryGenreName) {
        genreCounts.set(item.primaryGenreName, (genreCounts.get(item.primaryGenreName) || 0) + 1);
      }
    }
    const genre = [...genreCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    return {
      suggestions: byArtist.map((item) => ({ title: item.trackName, artist: item.artistName })),
      genre,
    };
  }

  async function itunesGenreSuggestions(genre, seed) {
    const params = new URLSearchParams({
      term: genre, media: 'music', entity: 'song', limit: '25',
    });
    const json = await fetchJson(`https://itunes.apple.com/search?${params}`);
    if (!Array.isArray(json?.results)) throw new Error('iTunes returned an invalid response.');
    return json.results
      .filter((item) => item.trackName?.trim() && item.artistName?.trim()
        && normalize(item.trackName) !== normalize(seed.title))
      .map((item) => ({ title: item.trackName, artist: item.artistName }));
  }

  // --- Optional Last.fm enhancement (only when a key is ever set) ---------

  async function lastfmCandidates(seed, trackKey, state) {
    if (!apiKey || !prisma?.similarTrackCache) return null; // not attempted
    const cached = await prisma.similarTrackCache.findUnique({ where: { trackKey } });
    if (Array.isArray(cached?.tracks)) return cached.tracks.map(playable).filter(Boolean);
    let similar = cached?.similar;
    if (!similar) {
      const query = new URLSearchParams({
        method: 'track.getsimilar', track: seed.title, artist: seed.artist,
        api_key: apiKey, format: 'json', autocorrect: '1', limit: '5',
      });
      const response = await fetcher(`https://ws.audioscrobbler.com/2.0/?${query}`, {
        signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) throw new Error('Last.fm is temporarily unavailable.');
      const data = await response.json();
      if (data.error && data.error !== 6) throw new Error('Last.fm is temporarily unavailable.');
      similar = (data.similartracks?.track ?? []).slice(0, 5).flatMap(({ name, artist }) =>
        name && artist?.name ? [{ title: name, artist: artist.name }] : []);
      await prisma.similarTrackCache.upsert({
        where: { trackKey }, create: { trackKey, similar }, update: {},
      });
    }
    const tracks = [];
    const completed = { ...(cached?.matches ?? {}) };
    for (const suggestion of similar) {
      const metadataKey = songMetadataKey(suggestion.title, suggestion.artist);
      let pick = completed[metadataKey];
      if (pick === undefined) {
        const fromPlaylist = prisma.spotifyTrackMatch
          ? await prisma.spotifyTrackMatch.findMany({ where: { metadataKey } })
          : [];
        pick = fromPlaylist.find((match) => match.track?.youtubeId)?.track;
        if (!pick) {
          const result = await resolve(suggestion.title, suggestion.artist);
          if (/quota/i.test(result.error ?? '')) { state.quotaExceeded = true; break; }
          if (result.error) throw new Error(result.error);
          pick = result.item?.youtubeId
            && scoreYouTubeCandidate(result.item, suggestion.title, suggestion.artist) >= 60
            ? result.item : null;
        }
        completed[metadataKey] = pick;
        await prisma.similarTrackCache.update({ where: { trackKey }, data: { matches: completed } });
      }
      const ready = playable(pick);
      if (ready) tracks.push(ready);
    }
    if (!state.quotaExceeded) {
      await prisma.similarTrackCache.update({ where: { trackKey }, data: { tracks } });
    }
    return tracks;
  }

  // Resolve metadata suggestions (iTunes artist/genre) to playable YouTube
  // tracks, capped so a thin pool never burns the daily search quota.
  async function resolveSuggestions(suggestions, pool, seen, cap, state, seenTitles = new Set()) {
    let attempts = 0;
    for (const suggestion of suggestions) {
      if (pool.length >= POOL_SIZE || attempts >= cap) break;
      const key = songMetadataKey(suggestion.title, suggestion.artist);
      if (seen.has(key)) continue;
      seen.add(key);
      attempts += 1;
      const result = await resolve(suggestion.title, suggestion.artist);
      if (/quota/i.test(result.error ?? '')) { state.quotaExceeded = true; break; }
      if (result.error || !result.item?.youtubeId) continue;
      if (scoreYouTubeCandidate(result.item, suggestion.title, suggestion.artist) < 60) continue;
      const ready = playable(result.item);
      if (ready && !seenTitles.has(normalize(ready.title))) {
        seenTitles.add(normalize(ready.title));
        pool.push(ready);
      }
    }
  }

  async function buildPool(seed, trackKey) {
    const artist = primaryArtist(seed.artist);
    const queryArtist = GENERIC_ARTISTS.has(normalize(artist)) ? clip(seed.title) : artist;
    const state = { quotaExceeded: false };
    let attempted = 0;
    let succeeded = 0;
    const attempt = async (promise) => {
      const value = await promise;
      if (value === null) return null; // source not configured: not attempted
      attempted += 1;
      succeeded += 1;
      return value;
    };
    const settled = await Promise.allSettled([
      attempt(saavnCandidates(seed, queryArtist)),
      attempt(audiusCandidates(seed, queryArtist)),
      attempt(itunesDiscovery(seed, queryArtist)),
      attempt(lastfmCandidates(seed, trackKey, state)),
    ]);
    // A rejected source was attempted and failed.
    attempted += settled.filter((r) => r.status === 'rejected').length;
    const [saavn, audius, itunes, lastfm] = settled
      .map((r) => (r.status === 'fulfilled' ? r.value : null));

    // Interleave the directly-playable sources so one catalog cannot fill
    // the whole round; dedupe by source id and by title+artist.
    const pool = [];
    const seen = new Set([songMetadataKey(seed.title, seed.artist)]);
    const seenTitles = new Set([normalize(seed.title)]);
    const seenIds = new Set();
    const groups = [saavn || [], audius || [], lastfm || []];
    for (let i = 0; pool.length < POOL_SIZE && groups.some((g) => i < g.length); i += 1) {
      for (const group of groups) {
        const track = group[i];
        if (!track || pool.length >= POOL_SIZE) continue;
        const key = songMetadataKey(track.title, track.artist);
        const sourceId = track.youtubeId || track.saavnId || track.audiusId;
        // Title-only dedupe too: catalogs list the same song several
        // times with shuffled artist credits (live JioSaavn does this).
        if (seen.has(key) || seenTitles.has(normalize(track.title)) || seenIds.has(sourceId)) continue;
        seen.add(key);
        seenTitles.add(normalize(track.title));
        seenIds.add(sourceId);
        pool.push(track);
      }
    }

    // Fill a thin pool from iTunes metadata (artist first, then genre),
    // resolving each candidate to a real YouTube video. Skipped entirely
    // when the free playable sources already found enough.
    if (pool.length < PICKS_PER_ROUND && itunes?.suggestions?.length) {
      attempted += 1;
      try {
        await resolveSuggestions(itunes.suggestions, pool, seen, MAX_ITUNES_RESOLVES, state, seenTitles);
        succeeded += 1;
      } catch { /* resolve failure counts as a failed source */ }
    }
    if (pool.length < 3 && itunes?.genre) {
      attempted += 1;
      try {
        const suggestions = await itunesGenreSuggestions(itunes.genre, seed);
        await resolveSuggestions(suggestions, pool, seen, MAX_GENRE_RESOLVES, state, seenTitles);
        succeeded += 1;
      } catch { /* genre fill is best-effort */ }
    }
    if (pool.length === 0) {
      attempted += 1;
      try {
        const result = await searchYouTube(`${queryArtist} official audio`, 8);
        if (/quota/i.test(result.error ?? '')) state.quotaExceeded = true;
        else if (!result.error && result.configured !== false) {
          succeeded += 1;
          for (const item of result.items || []) {
            if (pool.length >= POOL_SIZE) break;
            const ready = playable(item);
            if (!ready || normalize(ready.title).includes(normalize(seed.title))) continue;
            const key = songMetadataKey(ready.title, ready.artist);
            if (seen.has(key)) continue;
            seen.add(key);
            pool.push(ready);
          }
        }
      } catch { /* YouTube fill is best-effort */ }
    }

    return {
      pool,
      quotaExceeded: state.quotaExceeded && pool.length === 0,
      // Graceful unavailable only when every attempted source failed.
      unavailable: pool.length === 0 && attempted > 0 && succeeded === 0 && !state.quotaExceeded,
    };
  }

  return async (track, { exclude = [] } = {}) => {
    const seed = { title: clip(track?.title), artist: clip(track?.artist) };
    if (!seed.title) return { tracks: [], unavailable: true };
    const trackKey = songMetadataKey(seed.title, seed.artist);

    let result;
    const hit = cache.get(trackKey);
    const ttl = hit?.pool.length ? CACHE_TTL_MS : EMPTY_CACHE_TTL_MS;
    if (hit && now() - hit.at < ttl) {
      result = hit.result;
    } else {
      if (hit) cache.delete(trackKey);
      if (!active.has(trackKey)) {
        active.set(trackKey, buildPool(seed, trackKey).finally(() => active.delete(trackKey)));
      }
      result = await active.get(trackKey);
      // Never cache an all-sources-failed result: the next boundary retries.
      if (!result.unavailable && !result.quotaExceeded) {
        while (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
        cache.set(trackKey, { at: now(), pool: result.pool, result });
      }
    }

    // Per-room dedupe vs queue + already-played history (the caller passes
    // every queued track) and the seed itself: same source id, same
    // title+artist, or same title (a cover/version of a queued song).
    const excludedIds = new Set();
    const excludedKeys = new Set([songMetadataKey(seed.title, seed.artist)]);
    const excludedTitles = new Set([normalize(seed.title)]);
    for (const other of exclude) {
      if (!other) continue;
      for (const field of ['youtubeId', 'saavnId', 'audiusId']) {
        if (other[field]) excludedIds.add(other[field]);
      }
      if (other.title) {
        excludedKeys.add(songMetadataKey(other.title, other.artist || ''));
        excludedTitles.add(normalize(other.title));
      }
    }
    const tracks = result.pool
      .filter((pick) => !excludedIds.has(pick.youtubeId || pick.saavnId || pick.audiusId)
        && !excludedKeys.has(songMetadataKey(pick.title, pick.artist))
        && !excludedTitles.has(normalize(pick.title)))
      .slice(0, PICKS_PER_ROUND);
    return {
      tracks,
      ...(result.quotaExceeded && tracks.length === 0 ? { quotaExceeded: true } : {}),
      ...(result.unavailable && tracks.length === 0 ? { unavailable: true } : {}),
    };
  };
}
