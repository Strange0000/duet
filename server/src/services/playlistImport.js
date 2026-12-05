import { env } from '../config/env.js';
import { consumeYouTubeQuota, parseIsoDurationToSec, resolveYouTubeTrack, scoreYouTubeCandidate } from './searchService.js';

const LIMIT = 50;
const QUOTA = 'YouTube search quota exhausted for today';

export function parsePlaylistLink(input) {
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (['youtube.com', 'www.youtube.com', 'music.youtube.com', 'm.youtube.com', 'youtu.be'].includes(url.hostname)) {
      const id = url.searchParams.get('list');
      return /^[\w-]{10,100}$/.test(id ?? '') ? { source: 'youtube', id } : null;
    }
    const id = /^\/(?:intl-[\w-]+\/)?playlist\/([a-zA-Z0-9]{22})\/?$/.exec(url.pathname)?.[1];
    return url.hostname === 'open.spotify.com' && id ? { source: 'spotify', id } : null;
  } catch {
    return null;
  }
}

export const songMetadataKey = (title, artist) => JSON.stringify([title, artist].map((part) =>
  part.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()));

export function createPlaylistImporter({ prisma, config = env, fetcher = fetch, useQuota = consumeYouTubeQuota,
  resolve = resolveYouTubeTrack } = {}) {
  const inFlight = new Map();
  const cache = prisma?.spotifyTrackMatch;

  async function request(url, options) {
    const res = await fetcher(url, { signal: AbortSignal.timeout(7000), ...options });
    if (!res.ok) {
      if (res.status === 403 && String(url).startsWith('https://www.googleapis.com')) {
        const body = await res.json().catch(() => null);
        if (body?.error?.errors?.some(({ reason }) => reason === 'quotaExceeded' || reason === 'dailyLimitExceeded')) {
          throw new Error(QUOTA);
        }
      }
      throw new Error('Could not read the playlist. Make sure it is public and try again.');
    }
    return res.json();
  }

  async function youtube(id, progress) {
    if (!config.YOUTUBE_API_KEY) throw new Error('YouTube playlist import is not set up yet.');
    const entries = [];
    let total = 0;
    let next;
    do {
      if (!useQuota(1)) throw new Error(QUOTA);
      const query = new URLSearchParams({ key: config.YOUTUBE_API_KEY, playlistId: id,
        part: 'snippet,contentDetails', maxResults: '50' });
      if (next) query.set('pageToken', next);
      const page = await request(`https://www.googleapis.com/youtube/v3/playlistItems?${query}`);
      entries.push(...(page.items ?? []));
      total = page.pageInfo?.totalResults ?? entries.length;
      progress({ processed: Math.min(entries.length, LIMIT), total: Math.min(total, LIMIT) });
      next = page.nextPageToken;
    } while (next && entries.length < LIMIT);

    const first = entries.slice(0, LIMIT);
    const ids = [...new Set(first.map((item) => item.contentDetails?.videoId).filter(Boolean))];
    const details = new Map();
    if (ids.length) {
      if (!useQuota(1)) throw new Error(QUOTA);
      const query = new URLSearchParams({ key: config.YOUTUBE_API_KEY, id: ids.join(','), part: 'snippet,contentDetails,status' });
      const found = await request(`https://www.googleapis.com/youtube/v3/videos?${query}`);
      for (const video of found.items ?? []) details.set(video.id, video);
    }
    return { limited: total > LIMIT || Boolean(next), entries: first.map((entry) => {
      const id = entry.contentDetails?.videoId;
      const video = details.get(id);
      const title = video?.snippet?.title || entry.snippet?.title || 'Unavailable video';
      if (!video || video.status?.embeddable === false) {
        return { title, reason: 'Video is private, deleted, or unavailable for embedding.' };
      }
      return { track: {
        id: `yt-${id}`, youtubeId: id, title,
        artist: video.snippet?.channelTitle?.replace(/\s*-\s*Topic$/i, '') || 'YouTube',
        durationSec: parseIsoDurationToSec(video.contentDetails?.duration) || null,
        coverImage: video.snippet?.thumbnails?.medium?.url || null,
        sourceAttribution: 'YouTube',
      } };
    }) };
  }

  async function spotifyMatch(track) {
    if (inFlight.has(track.id)) return inFlight.get(track.id);
    const pending = (async () => {
      const saved = await cache.findUnique({ where: { spotifyId: track.id } });
      if (saved?.track?.youtubeId) return saved.track;
      const artist = track.artists?.[0]?.name ?? '';
      const result = await resolve(track.name, artist);
      if (/quota/i.test(result.error ?? '')) throw new Error(QUOTA);
      if (result.error) throw new Error(result.error);
      const candidate = result.item;
      const match = candidate?.youtubeId &&
        scoreYouTubeCandidate(candidate, track.name, artist, (track.duration_ms ?? 0) / 1000) >= 60 ? candidate : null;
      if (match) {
        const data = { metadataKey: songMetadataKey(track.name, artist), track: match };
        await cache.upsert({ where: { spotifyId: track.id }, create: { spotifyId: track.id, ...data }, update: data });
      }
      return match;
    })().finally(() => inFlight.delete(track.id));
    inFlight.set(track.id, pending);
    return pending;
  }

  async function spotify(id, progress) {
    if (!config.SPOTIFY_CLIENT_ID || !config.SPOTIFY_CLIENT_SECRET) throw new Error('Spotify import is not set up yet.');
    if (!cache || !config.YOUTUBE_API_KEY) throw new Error('Spotify import cannot find playable YouTube matches right now.');
    const basic = Buffer.from(`${config.SPOTIFY_CLIENT_ID}:${config.SPOTIFY_CLIENT_SECRET}`).toString('base64');
    const { access_token: token } = await request('https://accounts.spotify.com/api/token', {
      method: 'POST', headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
    const entries = [];
    let total = LIMIT;
    let offset = 0;
    let quotaExceeded = false;
    do {
      const page = await request(`https://api.spotify.com/v1/playlists/${id}/items?limit=${LIMIT - offset}&offset=${offset}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      total = page.total ?? offset + (page.items?.length ?? 0);
      if (!page.items?.length) break;
      for (const item of page.items.slice(0, LIMIT - offset)) {
        const track = item.item ?? item.track;
        const title = track?.name ?? 'Unavailable song';
        let resolved;
        let reason = 'No playable YouTube match found.';
        if (track?.id && track.type === 'track' && !item.is_local) {
          try {
            resolved = quotaExceeded
              ? (await cache.findUnique({ where: { spotifyId: track.id } }))?.track
              : await spotifyMatch(track);
            if (quotaExceeded && !resolved?.youtubeId) reason = QUOTA;
          } catch (error) {
            quotaExceeded ||= error.message === QUOTA;
            reason = quotaExceeded ? QUOTA : 'Could not find a playable YouTube match right now.';
          }
        } else reason = 'This playlist entry is unavailable.';
        entries.push(resolved?.youtubeId ? { track: resolved } : { title, reason });
        progress({ processed: entries.length, total: Math.min(total, LIMIT) });
      }
      offset = entries.length;
    } while (offset < Math.min(total, LIMIT));
    return { limited: total > LIMIT, entries, quotaExceeded };
  }

  return { youtube, spotify };
}
