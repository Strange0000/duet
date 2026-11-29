import { createHash } from 'node:crypto';

export const isHistoryKey = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const hashHistoryKey = (key) => createHash('sha256').update(key).digest('hex');

export function createListeningHistory(prisma) {
  return {
    async record(session, play) {
      await prisma.$transaction(async (transaction) => {
        const deviceKeys = [...new Set(session.deviceKeys)];
        await transaction.$executeRaw`
          INSERT INTO "Session" ("id", "roomCode", "roomName", "startedAt", "endedAt", "memberNames", "deviceKeys")
          VALUES (${session.id}, ${session.roomCode}, ${session.roomName}, ${session.startedAt}, ${session.endedAt},
                  ${session.memberNames}::text[], ${deviceKeys}::text[])
          ON CONFLICT ("id") DO UPDATE SET
            "endedAt" = GREATEST("Session"."endedAt", EXCLUDED."endedAt"),
            "memberNames" = ARRAY(SELECT DISTINCT unnest("Session"."memberNames" || EXCLUDED."memberNames")),
            "deviceKeys" = ARRAY(SELECT DISTINCT unnest("Session"."deviceKeys" || EXCLUDED."deviceKeys"))
        `;
        await transaction.play.upsert({ where: { id: play.id }, create: { ...play, deviceKeys }, update: {} });
      });
    },

    list(deviceKey) {
      const key = hashHistoryKey(deviceKey);
      return prisma.session.findMany({
        where: { deviceKeys: { has: key }, plays: { some: { deviceKeys: { has: key } } } },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true, roomName: true, startedAt: true, endedAt: true, memberNames: true,
          plays: {
            where: { deviceKeys: { has: key } },
            orderBy: [{ playedAt: 'asc' }, { id: 'asc' }],
            select: { id: true, title: true, artist: true, track: true, playedAt: true, secondsListened: true, finished: true },
          },
        },
      });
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
