import { createHash } from 'node:crypto';
import { z } from 'zod';

// v3: raw YouTube titles/channels ("Song (Official Video)", "Artist - Topic")
// used to miss LRCLIB's strict match and the null was cached forever.
const CACHE_KEY_VERSION = 'lyrics-v3';
const NEGATIVE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const trackField = z.string().trim().min(1).max(200);
export const lyricsQuery = z.object({
  title: trackField,
  artist: trackField,
  duration: z.string().regex(/^\d+(?:\.\d+)?$/).transform(Number).pipe(z.number().min(1).max(3600)),
});

function normalize(value) {
  return String(value ?? '').normalize('NFC').toLowerCase()
    .replace(/[^\p{L}\p{Nd}\s]/gu, '')
    .trim().replace(/\s+/g, ' ');
}

const NOISE = /\b(official\s*(music\s*)?(video|audio|lyric(s)?\s*video)?|lyrics?|audio|video|hd|4k|mv|m\/v|visualizer|remaster(ed)?(\s*\d{4})?|explicit|clean version)\b/gi;

export function cleanArtist(artist) {
  return String(artist ?? '')
    .replace(/\s*-\s*topic\s*$/i, '')
    .replace(/\s*vevo\s*$/i, '')
    .replace(/\s*official\s*$/i, '')
    .trim();
}

export function cleanTitle(title, artist) {
  let cleaned = String(title ?? '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s*\|\s*.*$/, ' ')
    .replace(NOISE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const dash = cleaned.split(/\s+-\s+/);
  if (dash.length > 1 && normalize(dash[0]) === normalize(cleanArtist(artist))) {
    cleaned = dash.slice(1).join(' - ').trim();
  }
  cleaned = cleaned.replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, '').trim();
  return cleaned || String(title ?? '').trim();
}

function usableLrc(track, seconds, tolerance) {
  return track && !track.instrumental
    && Number.isFinite(track.duration) && Math.abs(track.duration - seconds) <= tolerance
    && typeof track.syncedLyrics === 'string' && track.syncedLyrics.length <= 64000
    && /^\s*(?:\[\d{1,3}:[0-5]\d(?:\.\d{1,3})?\])+[^\S\r\n]*[^\s[]/m.test(track.syncedLyrics);
}

function result(record) {
  return record.lrc ? { lrc: record.lrc, source: record.source } : { lrc: null };
}

function freshEnough(record) {
  if (record.lrc) return true;
  const fetchedAt = record.fetchedAt ? new Date(record.fetchedAt).getTime() : 0;
  return Date.now() - fetchedAt < NEGATIVE_CACHE_TTL_MS;
}

export function createLyricsService(prisma, fetchLyrics = globalThis.fetch) {
  const headers = { 'User-Agent': 'Duet (https://github.com/Strange0000/duet)' };
  return async ({ title, artist, duration }) => {
    const seconds = Math.round(duration);
    const trackName = cleanTitle(title, artist);
    const artistName = cleanArtist(artist);
    const normalizedTitle = normalize(trackName);
    const normalizedArtist = normalize(artistName);
    if (!normalizedTitle || !normalizedArtist) return { lrc: null };
    const signature = JSON.stringify([CACHE_KEY_VERSION, normalizedTitle, normalizedArtist, seconds]);
    const trackKey = createHash('sha256').update(signature).digest('hex');
    const where = { trackKey };
    const cached = await prisma.lyricsCache.findUnique({ where });
    if (cached && freshEnough(cached)) return result(cached);

    return prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${trackKey}, 0))::text`;
      const saved = await transaction.lyricsCache.findUnique({ where });
      if (saved && freshEnough(saved)) return result(saved);

      let lrc = null;
      const params = new URLSearchParams({ track_name: trackName, artist_name: artistName, duration: String(seconds) });
      const response = await fetchLyrics(`https://lrclib.net/api/get?${params}`, {
        headers, signal: AbortSignal.timeout(3500),
      });
      if (response.status !== 404) {
        if (!response.ok) throw new Error('Lyrics provider unavailable');
        const track = await response.json();
        if (usableLrc(track, seconds, 2)
            && normalize(track.trackName) === normalizedTitle
            && normalize(track.artistName) === normalizedArtist) {
          lrc = track.syncedLyrics;
        }
      }
      if (!lrc) {
        const searchParams = new URLSearchParams({ track_name: trackName, artist_name: artistName });
        const search = await fetchLyrics(`https://lrclib.net/api/search?${searchParams}`, {
          headers, signal: AbortSignal.timeout(3500),
        });
        if (!search.ok && search.status !== 404) throw new Error('Lyrics provider unavailable');
        const records = search.ok ? await search.json().catch(() => []) : [];
        const candidates = (Array.isArray(records) ? records : [])
          .filter((track) => usableLrc(track, seconds, 5))
          .filter((track) => {
            const t = normalize(track.trackName);
            const a = normalize(track.artistName);
            return (t === normalizedTitle || t.includes(normalizedTitle) || normalizedTitle.includes(t))
              && (a === normalizedArtist || a.includes(normalizedArtist) || normalizedArtist.includes(a));
          })
          .sort((x, y) => Math.abs(x.duration - seconds) - Math.abs(y.duration - seconds));
        if (candidates.length) lrc = candidates[0].syncedLyrics;
      }
      const data = { trackKey, lrc, source: 'lrclib' };
      const stored = transaction.lyricsCache.upsert
        ? await transaction.lyricsCache.upsert({
          where, create: data, update: { lrc, source: 'lrclib', fetchedAt: new Date() },
        })
        : await transaction.lyricsCache.create({ data });
      return result(stored);
    }, { timeout: 9000 });
  };
}
