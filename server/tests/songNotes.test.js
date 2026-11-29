import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { RoomStore } from '../src/stores/roomStore.js';
import { createListeningHistory, hashHistoryKey } from '../src/services/listeningHistory.js';
import { createSongNotes } from '../src/services/songNotes.js';

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('saves sanitized notes for one room and lets only the author or host delete', async () => {
  const prisma = new PrismaClient();
  const store = new RoomStore({ maxParticipants: 3 });
  const songNotes = createSongNotes(prisma);
  const { app, cleanupInterval } = createApp({ store, songNotes });
  const initialTracks = [{ id: 'song-note-test', title: 'Song', artist: 'Artist', durationSec: 100, youtubeId: '8GW6sLrK40k' }];
  const host = store.createRoom({ initialTracks });
  const other = store.createRoom({ initialTracks });
  const replay = store.createRoom({ initialTracks });
  const historyId = `${host.room.code}:${host.room.createdAtMs}`;
  const [author, guest] = [1, 2].map(() => store.joinRoom({ roomCode: host.room.code }));
  const uri = (code, id = '') => `/api/rooms/${code}/notes${id}?version=1`;
  const auth = (query, user) => query.set('Authorization', `Bearer ${user.sessionToken}`);
  try {
    const add = async () => (await auth(request(app).post(uri(host.room.code)), author)
      .send({ text: `<b>${'a'.repeat(250)}</b>`, second: 25 }).expect(201)).body.note;
    const note = await add();
    expect(note.text).toBe('a'.repeat(240));
    expect(note.second).toBe(25);
    expect((await auth(request(app).get(uri(host.room.code)), guest).expect(200)).body.notes[0].id).toBe(note.id);
    expect((await auth(request(app).get(uri(other.room.code)), other).expect(200)).body.notes).toEqual([]);
    await auth(request(app).get(uri(other.room.code)), author).expect(403);
    const key = 'b'.repeat(64);
    const history = createListeningHistory(prisma);
    await history.record({ id: historyId, roomCode: host.room.code, roomName: 'Notes', startedAt: new Date(),
      endedAt: new Date(), memberNames: ['Guest'], deviceKeys: [hashHistoryKey(key)] },
    { id: `${historyId}:1`, sessionId: historyId, source: 'youtube', trackId: initialTracks[0].youtubeId,
      title: 'Song', artist: 'Artist', playedAt: new Date(), secondsListened: 50, finished: true, track: initialTracks[0] });
    await songNotes.replay(historyId, 'c'.repeat(64), replay.room);
    expect((await auth(request(app).get(uri(replay.room.code)), replay).expect(200)).body.notes).toEqual([]);
    await songNotes.replay(historyId, key, replay.room);
    expect((await auth(request(app).get(uri(replay.room.code)), replay).expect(200)).body.notes[0])
      .toMatchObject({ roomId: replay.room.code, text: note.text });
    await auth(request(app).delete(uri(host.room.code, `/${note.id}`)), guest).expect(403);
    await auth(request(app).delete(uri(host.room.code, `/${note.id}`)), author).expect(204);
    const second = await add();
    await auth(request(app).delete(uri(host.room.code, `/${second.id}`)), host).expect(204);
  } finally {
    clearInterval(cleanupInterval);
    await prisma.songNote.deleteMany({ where: { roomId: { in: [host.room.code, other.room.code, replay.room.code] } } });
    await prisma.session.deleteMany({ where: { id: historyId } });
    await prisma.$disconnect();
  }
});
