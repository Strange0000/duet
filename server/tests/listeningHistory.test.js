import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { io } from 'socket.io-client';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { RoomStore } from '../src/stores/roomStore.js';
import { createListeningHistory, hashHistoryKey } from '../src/services/listeningHistory.js';
import { createApp } from '../src/index.js';

const track = { id: 'test-song', title: 'Test Song', artist: 'Test Artist', durationSec: 60, youtubeId: 'dX3k_QDnzHE' };
const nextTrack = { ...track, id: 'next-song', youtubeId: '8GW6sLrK40k' };

describe('listening history', () => {
  it('records an actually heard finish once and measures a skip without counting a song that never started', () => {
    const record = vi.fn().mockResolvedValue(undefined);
    const store = new RoomStore({ history: { record } });
    let now = 100000;
    store._now = () => now;
    const { room, participantId } = store.createRoom({ initialTracks: [track, nextTrack] });
    const { code } = room;
    store.play(code, participantId);
    store.stepTrack(code, participantId, 1);
    expect(record).not.toHaveBeenCalled();

    const finishedVersion = room.playback.trackVersion;
    store.updatePlayerStatus(code, participantId, { startedTrackVersion: finishedVersion });
    now += 6000;
    store.updatePlayerStatus(code, participantId, { endedTrackVersion: finishedVersion });
    store.updatePlayerStatus(code, participantId, { endedTrackVersion: finishedVersion });
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][1]).toMatchObject({ finished: true, secondsListened: 6 });

    // Wrap back to track 0 while paused -> explicitly play, finish track 0 (auto-advances
    // to track 1 playing), then skip track 1 (last track, stopAtEnd) and verify history records.
    store.stepTrack(code, participantId, -1);
    store.play(code, participantId);
    const firstVersion = room.playback.trackVersion;
    store.updatePlayerStatus(code, participantId, { startedTrackVersion: firstVersion });
    now += 5000;
    store.updatePlayerStatus(code, participantId, { endedTrackVersion: firstVersion });
    expect(room.playback.playbackState).toBe('playing');

    store.updatePlayerStatus(code, participantId, { startedTrackVersion: room.playback.trackVersion });
    now += 7000;
    store.stepTrack(code, participantId, 1);
    expect(record).toHaveBeenCalledTimes(3);
    expect(record.mock.calls[2][1]).toMatchObject({ finished: false, secondsListened: 7 });
  });

  it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('keeps guest history private to the listening device and lists sessions newest first', async () => {
    const prisma = new PrismaClient();
    const history = createListeningHistory(prisma);
    const { app, cleanupInterval } = createApp({ history });
    const firstKey = randomBytes(32).toString('hex');
    const otherKey = randomBytes(32).toString('hex');
    const sessions = [randomUUID(), randomUUID()];
    const save = (sessionId, id, time, key) => history.record({
      id: sessionId, roomCode: 'GUEST2', roomName: 'Guest room', startedAt: new Date(time),
      endedAt: new Date(time), memberNames: ['Guest'], deviceKeys: [hashHistoryKey(key)],
    }, {
      id, sessionId, source: 'youtube', trackId: track.id, title: track.title, artist: track.artist,
      playedAt: new Date(time), secondsListened: 12, finished: true, track,
    });
    const [older, newer] = sessions;
    try {
      await save(older, `${older}:1`, 10000, firstKey);
      await save(newer, `${newer}:1`, 20000, firstKey);
      await save(newer, `${newer}:1`, 20000, firstKey);
      await save(newer, `${newer}:2`, 30000, otherKey);
      const response = await request(app).get('/api/history').set('Authorization', `Bearer ${firstKey}`).expect(200);
      expect(response.body.sessions.map(({ id }) => id)).toEqual([newer, older]);
      expect(response.body.sessions[0].plays.map(({ id }) => id)).toEqual([`${newer}:1`]);
      await request(app).delete('/api/history').set('Authorization', `Bearer ${firstKey}`).expect(204);
      expect(await history.list(firstKey)).toEqual([]);
      expect((await history.list(otherKey))[0].plays).toHaveLength(1);
    } finally {
      clearInterval(cleanupInterval);
      await prisma.session.deleteMany({ where: { id: { in: sessions } } });
      await prisma.$disconnect();
    }
  });

  it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('a guest with no account can create a room, join by code, listen and see history', async () => {
    const prisma = new PrismaClient();
    const history = createListeningHistory(prisma);
    const backend = createApp({ history });
    backend.server.listen(0, '127.0.0.1');
    await once(backend.server, 'listening');
    const url = `http://127.0.0.1:${backend.server.address().port}`;
    const sockets = [1, 2].map(() => io(url, { forceNew: true, transports: ['websocket'] }));
    const [host, guest] = sockets;
    const send = (socket, event, payload = {}) => socket.timeout(1500).emitWithAck(event, payload);
    const key = randomBytes(32).toString('hex');
    let sessionId;

    try {
      await Promise.all(sockets.map((socket) => once(socket, 'connect')));
      const created = await send(host, 'room:create', { initialTracks: [track, nextTrack] });
      expect(created.ok).toBe(true);
      sessionId = `${created.roomCode}:${created.state.createdAtMs}`;
      const joined = await send(guest, 'room:join', { roomCode: created.roomCode, name: 'Guest' });
      expect(joined.ok).toBe(true);
      guest.emit('history:identify', { key });
      await send(guest, 'sync:request');
      const played = await send(host, 'player:play', { positionMs: 0 });
      await send(guest, 'player:status', { startedTrackVersion: played.playback.trackVersion });
      await send(host, 'player:status', { endedTrackVersion: played.playback.trackVersion });
      await expect.poll(async () => (await history.list(key))[0]?.plays[0]?.track.id).toBe(track.id);
    } finally {
      sockets.forEach((socket) => socket.disconnect());
      clearInterval(backend.cleanupInterval);
      await new Promise((resolve) => backend.io.close(resolve));
      if (sessionId) await prisma.session.deleteMany({ where: { id: sessionId } });
      await prisma.$disconnect();
    }
  });

});
