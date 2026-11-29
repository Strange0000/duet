import { hashHistoryKey } from './listeningHistory.js';

const sessionId = (room) => `${room.code}:${room.createdAtMs}`;
export const noteTrackKey = (track) => track?.youtubeId ? `youtube:${track.youtubeId}`
  : track?.spotifyUri ? `spotify:${track.spotifyUri}` : track?.id ? `track:${track.id}` : null;
export const cleanNote = (text) => typeof text === 'string'
  ? text.replace(/<[^>]*>/g, '').replace(/[<>\p{Cc}]/gu, '').trim().slice(0, 240) : '';

export function createSongNotes(prisma) {
  async function list(room, trackKey) {
    return prisma.songNote.findMany({
      where: { roomId: room.code, sessionId: sessionId(room), trackKey },
      orderBy: [{ second: 'asc' }, { createdAt: 'asc' }],
    });
  }
  return {
    list,
    async add(room, trackKey, author, { second, text }) {
      const clean = cleanNote(text);
      const max = room.playback.durationMs > 0 ? Math.floor(room.playback.durationMs / 1000) : 43200;
      if (!clean || !Number.isInteger(second) || second < 0 || second > max) return null;
      return prisma.songNote.create({ data: {
        roomId: room.code, sessionId: sessionId(room), trackKey, second, text: clean,
        authorId: author.id, authorName: author.name, authorColor: author.color ?? null,
      } });
    },
    async remove(room, trackKey, author, id) {
      return prisma.songNote.deleteMany({ where: {
        id, roomId: room.code, sessionId: sessionId(room), trackKey,
        ...(author.role === 'host' ? {} : { authorId: author.id }),
      } });
    },
    async replay(fromSession, key, destination) {
      if (typeof fromSession !== 'string' || !key) return;
      const deviceKey = hashHistoryKey(key);
      await prisma.$transaction(async (database) => {
        const session = await database.session.findFirst({
          where: { id: fromSession, deviceKeys: { has: deviceKey } },
          select: { plays: { where: { deviceKeys: { has: deviceKey } }, select: { track: true } } },
        });
        if (!session) return;
        const allowed = new Set(session.plays.map(({ track }) => noteTrackKey(track)));
        const keys = destination.queue.map(({ track }) => noteTrackKey(track)).filter((id) => allowed.has(id));
        const notes = await database.songNote.findMany({ where: { sessionId: fromSession, trackKey: { in: keys } } });
        if (notes.length) await database.songNote.createMany({ data: notes.map(({ id, ...note }) => ({
          ...note, roomId: destination.code, sessionId: sessionId(destination),
        })) });
      }, { maxWait: 3000, timeout: 8000 });
    },
  };
}
