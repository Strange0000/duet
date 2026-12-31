import { createHash } from 'node:crypto';

export const isHistoryKey = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const hashHistoryKey = (key) => createHash('sha256').update(key).digest('hex');

export function summarizeRecap(sessions) {
  const songs = new Map();
  const artists = new Map();
  const names = new Set();
  const listenerColors = Object.create(null);
  let songCount = 0;
  let seconds = 0;
  let longestSessionSeconds = 0;
  for (const session of sessions) {
    const shared = session.plays.filter((play) => (play.listenerCount ?? play.deviceKeys?.length ?? 0) >= 2);
    if (!shared.length) continue;
    let sessionSeconds = 0;
    for (const name of session.memberNames) names.add(name);
    Object.assign(listenerColors, session.memberColors ?? {});
    for (const play of shared) {
      songCount++;
      sessionSeconds += play.secondsListened;
      const key = JSON.stringify([play.source, play.trackId]);
      const song = songs.get(key) ?? { title: play.title, artist: play.artist, count: 0 };
      song.count++;
      songs.set(key, song);
      artists.set(play.artist, (artists.get(play.artist) ?? 0) + 1);
    }
    seconds += sessionSeconds;
    longestSessionSeconds = Math.max(longestSessionSeconds, sessionSeconds);
  }
  if (songCount < 5) return { recap: null, sharedPlayCount: songCount };
  const [topSong] = Array.from(songs.values()).sort((a, b) => b.count - a.count);
  const [topArtist] = Array.from(artists.entries()).sort((a, b) => b[1] - a[1]);
  return { sharedPlayCount: songCount, recap: { songCount, seconds, longestSessionSeconds, topSong, topArtist: topArtist[0], listeners: [...names], listenerColors } };
}

// Batch D (D6): history reads are capped pages, never the whole
// table. Default page matches what the client shows first; the cap
// bounds both sessions and plays-per-session in one response.
export const HISTORY_PAGE_DEFAULT = 50;
export const HISTORY_PAGE_MAX = 100;
export const HISTORY_PLAYS_PER_SESSION_MAX = 200;

export function createListeningHistory(prisma) {
  return {
    async record(session, play) {
      await prisma.$transaction(async (transaction) => {
        const deviceKeys = [...new Set(session.deviceKeys)];
        await transaction.$executeRaw`
          INSERT INTO "Session" ("id", "roomCode", "roomName", "startedAt", "endedAt", "memberNames", "deviceKeys", "memberColors")
          VALUES (${session.id}, ${session.roomCode}, ${session.roomName}, ${session.startedAt}, ${session.endedAt},
                  ${session.memberNames}::text[], ${deviceKeys}::text[], ${JSON.stringify(session.memberColors ?? {})}::jsonb)
          ON CONFLICT ("id") DO UPDATE SET
            "endedAt" = GREATEST("Session"."endedAt", EXCLUDED."endedAt"),
            "memberColors" = "Session"."memberColors" || EXCLUDED."memberColors",
            "memberNames" = ARRAY(SELECT DISTINCT unnest("Session"."memberNames" || EXCLUDED."memberNames")),
            "deviceKeys" = ARRAY(SELECT DISTINCT unnest("Session"."deviceKeys" || EXCLUDED."deviceKeys"))
        `;
        await transaction.play.upsert({ where: { id: play.id }, create: { ...play, deviceKeys }, update: {} });
      });
    },

    async listPage(deviceKey, { offset = 0, limit = HISTORY_PAGE_DEFAULT } = {}) {
      const key = hashHistoryKey(deviceKey);
      const safeLimit = Math.max(1, Math.min(HISTORY_PAGE_MAX, Math.floor(limit) || HISTORY_PAGE_DEFAULT));
      const safeOffset = Math.max(0, Math.min(10000, Math.floor(offset) || 0));
      const rows = await prisma.session.findMany({
        where: { deviceKeys: { has: key }, plays: { some: { deviceKeys: { has: key } } } },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        skip: safeOffset,
        take: safeLimit + 1,
        select: {
          id: true, roomCode: true, roomName: true, startedAt: true, endedAt: true, memberNames: true, memberColors: true,
          plays: {
            where: { deviceKeys: { has: key } },
            orderBy: [{ playedAt: 'asc' }, { id: 'asc' }],
            take: HISTORY_PLAYS_PER_SESSION_MAX,
            select: { id: true, title: true, artist: true, track: true, playedAt: true, secondsListened: true, finished: true },
          },
        },
      });
      return {
        sessions: rows.slice(0, safeLimit),
        hasMore: rows.length > safeLimit,
        offset: safeOffset,
        limit: safeLimit,
      };
    },

    // Back-compat: array of the first capped page.
    async list(deviceKey, page) {
      return (await this.listPage(deviceKey, page)).sessions;
    },

    async recap(deviceKey, start, end) {
      const key = hashHistoryKey(deviceKey);
      const plays = { deviceKeys: { has: key }, playedAt: { gte: start, lt: end } };
      const sessions = await prisma.session.findMany({
        where: { deviceKeys: { has: key }, plays: { some: plays } },
        orderBy: { id: 'asc' },
        select: {
          memberNames: true, memberColors: true,
          plays: {
            where: plays,
            orderBy: { id: 'asc' },
            select: { source: true, trackId: true, title: true, artist: true, secondsListened: true, listenerCount: true, deviceKeys: true },
          },
        },
      });
      return summarizeRecap(sessions);
    },

    async clear(deviceKey) {
      const key = hashHistoryKey(deviceKey);
      await prisma.$transaction([
        prisma.$executeRaw`UPDATE "Session" SET "deviceKeys" = array_remove("deviceKeys", ${key})
          WHERE ${key} = ANY("deviceKeys")`,
        prisma.$executeRaw`UPDATE "Play" SET "deviceKeys" = array_remove("deviceKeys", ${key})
          WHERE ${key} = ANY("deviceKeys")`,
      ]);
    },
  };
}
