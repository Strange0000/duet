import { createHash } from 'node:crypto';
import { z } from 'zod';

const CACHE_KEY_VERSION = 'lyrics-v2';
const trackField = z.string().trim().min(1).max(200);
export const lyricsQuery = z.object({
  title: trackField,
  artist: trackField,
  duration: z.string().regex(/^\d+(?:\.\d+)?$/).transform(Number).pipe(z.number().min(1).max(3600)),
});

function normalize(value) {
  return value.normalize('NFC').toLowerCase()
    .replace(/[^\p{L}\p{Nd}\s]/gu, '')
    .trim().replace(/\s+/g, ' ');
}

function result(record) {
  return record.lrc ? { lrc: record.lrc, source: record.source } : { lrc: null };
}

export function createLyricsService(prisma, fetchLyrics = globalThis.fetch) {
  return async ({ title, artist, duration }) => {
    const seconds = Math.round(duration);
    const normalizedTitle = normalize(title);
    const normalizedArtist = normalize(artist);
    if (!normalizedTitle || !normalizedArtist) return { lrc: null };
    const signature = JSON.stringify([CACHE_KEY_VERSION, normalizedTitle, normalizedArtist, seconds]);
    const trackKey = createHash('sha256').update(signature).digest('hex');
    const where = { trackKey };
    const cached = await prisma.lyricsCache.findUnique({ where });
    if (cached) return result(cached);

    // Serialize a miss for this signature across server processes as well as requests.
    // A second request checks the cache again after the first transaction commits.
    return prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${trackKey}, 0))::text`;
      const saved = await transaction.lyricsCache.findUnique({ where });
      if (saved) return result(saved);

      const params = new URLSearchParams({ track_name: title, artist_name: artist, duration: String(seconds) });
      const response = await fetchLyrics(`https://lrclib.net/api/get?${params}`, {
        headers: { 'User-Agent': 'Duet (https://github.com/Strange0000/duet)' },
        signal: AbortSignal.timeout(3500),
      });

      let lrc = null;
      if (response.status !== 404) {
        if (!response.ok) throw new Error('Lyrics provider unavailable');
        const track = await response.json();
        if (!track.instrumental &&
            normalize(track.trackName ?? '') === normalizedTitle &&
            normalize(track.artistName ?? '') === normalizedArtist &&
            Number.isFinite(track.duration) && Math.abs(track.duration - seconds) <= 2 &&
            typeof track.syncedLyrics === 'string' && track.syncedLyrics.length <= 64000 &&
            /^\s*(?:\[\d{1,3}:[0-5]\d(?:\.\d{1,3})?\])+[^\S\r\n]*[^\s[]/m.test(track.syncedLyrics)) {
          lrc = track.syncedLyrics;
        }
      }
      return result(await transaction.lyricsCache.create({ data: { trackKey, lrc, source: 'lrclib' } }));
    }, { timeout: 9000 });
  };
}
