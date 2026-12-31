import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { PrismaClient } from '@prisma/client';
import { io } from 'socket.io-client';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { RoomPersistence } from '../src/stores/roomPersistence.js';
import { RoomStore } from '../src/stores/roomStore.js';
import { createApp } from '../src/index.js';

const track = {
  id: 'persistence-test',
  title: 'Sample track',
  artist: 'Sample artist',
  durationSec: 180,
  youtubeId: 'dQw4w9WgXcQ',
};

const secondTrack = { ...track, id: 'second-track', title: 'Second track' };

it('retries a failed write on its own (backoff) and becomes ready again', async () => {
  const write = vi.fn().mockRejectedValueOnce(new Error('Temporary database failure')).mockResolvedValue(undefined);
  const upsert = vi.fn((query) => query);
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([{ value: 1 }]),
    $transaction: write,
    room: { upsert },
    roomMember: { deleteMany: vi.fn(), createMany: vi.fn() },
    queueItem: { deleteMany: vi.fn(), createMany: vi.fn() },
  };
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const persistence = new RoomPersistence(prisma, { retryBaseMs: 10, retryMaxMs: 20 });
    const store = new RoomStore({ persistence });
    const { room, participantId } = store.createRoom();
    store.updateSettings(room.code, participantId, { requireApproval: true });

    await expect.poll(() => log.mock.calls.length).toBe(1);
    expect(await persistence.isReady()).toBe(false);

    // Batch D (D5): no further save is needed — the backoff retry
    // writes the latest snapshot and readiness recovers by itself.
    await expect.poll(() => persistence.isReady()).toBe(true);
    expect(write).toHaveBeenCalledTimes(2);
    expect(upsert.mock.lastCall[0].update.settings.requireApproval).toBe(true);
  } finally {
    log.mockRestore();
  }
});

it('creates a durable room while an unrelated background room save is still waiting', async () => {
  let releaseBackground;
  const background = new Promise((resolve) => { releaseBackground = resolve; });
  const create = vi.fn().mockResolvedValue({});
  const prisma = {
    $transaction: (work) => typeof work === 'function' ? work({ room: { create } }) : background,
    room: { upsert() {} },
    roomMember: { deleteMany() {}, createMany() {} },
    queueItem: { deleteMany() {}, createMany() {} },
  };
  const persistence = new RoomPersistence(prisma);
  const store = new RoomStore({ persistence });
  store.createRoom({ name: 'Existing room' });
  const backend = createApp({ store, persistence });
  backend.server.listen(0, '127.0.0.1');
  await once(backend.server, 'listening');
  const client = io(`http://127.0.0.1:${backend.server.address().port}`, { transports: ['websocket'] });

  try {
    await once(client, 'connect');
    const result = await client.timeout(1000).emitWithAck('room:create', { initialTracks: [track] });
    expect(result.ok).toBe(true);
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        code: result.roomCode,
        members: { create: [expect.objectContaining({ id: result.participantId })] },
        queue: { createMany: { data: [expect.objectContaining({ trackId: track.id, addedOrder: 0, votes: [] })] } },
      }),
    });
  } finally {
    releaseBackground();
    client.disconnect();
    clearInterval(backend.cleanupInterval);
    clearInterval(backend.snapshotInterval);
    await new Promise((resolve) => backend.io.close(resolve));
  }
});

describe.runIf(process.env.RUN_POSTGRES_TESTS === '1')('Postgres room persistence', () => {
  const prisma = new PrismaClient();
  const sockets = [];
  let child;
  let roomCode;

  async function stopServer(signal = 'SIGTERM') {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const stopped = once(child, 'exit');
    // Windows terminates children directly for SIGTERM. Use IPC to exercise
    // the same graceful shutdown handler that receives a signal on Unix.
    if (process.platform === 'win32' && signal === 'SIGTERM') child.send('test:shutdown');
    else child.kill(signal);
    const [code] = await stopped;
    if (signal === 'SIGTERM') expect(code).toBe(0);
  }

  afterEach(async () => {
    sockets.splice(0).forEach((socket) => socket.disconnect());
    await stopServer();
    if (roomCode) await prisma.room.deleteMany({ where: { code: roomCode } });
    roomCode = null;
  });

  afterAll(async () => prisma.$disconnect());

  it('loads the saved queue, current track, position, settings and DJ', async () => {
    const persistence = new RoomPersistence(prisma);
    const store = new RoomStore({ persistence, maxParticipants: 6 });
    const { room, participantId, sessionToken } = store.createRoom({ initialTracks: [track, secondTrack] });
    roomCode = room.code;
    store.updateSettings(roomCode, participantId, { requireApproval: true, allowGuestControl: true, allowGuestQueue: false });
    store.selectQueueItem(roomCode, participantId, { queueItemId: room.queue[1].queueItemId });
    store.pause(roomCode, participantId, { positionMs: 12500, exactPosition: true });
    await persistence.flush();

    const record = (await persistence.load()).find((row) => row.code === roomCode);
    expect(record.currentDjId).toBeNull();
    expect(record.hostId).toBe(participantId);
    expect(record.members[0].sessionHash).not.toBe(sessionToken);
    const restored = new RoomStore({ persistence, maxParticipants: 6 });
    restored.restoreRooms([record]);
    const saved = restored.getRoom(roomCode);
    expect(saved.queue).toEqual(room.queue);
    expect(saved.currentQueueItemId).toBe(room.currentQueueItemId);
    expect(saved.playback.trackId).toBe(secondTrack.id);
    expect(saved.playback.anchorPositionMs).toBe(12500);
    expect(saved.settings).toEqual(room.settings);
    expect(saved.settings.allowGuestQueue).toBe(false);
    expect(saved.participants.get(participantId).connected).toBe(false);
    expect(restored.reconnect({ roomCode, sessionToken }).role).toBe('host');
    await persistence.flush();
  });

  it('releases disconnected DJs and discards ballots and offers on restart', async () => {
    const persistence = new RoomPersistence(prisma);
    const store = new RoomStore({ persistence });
    const { room, participantId } = store.createRoom({ initialTracks: [track, secondTrack] });
    roomCode = room.code;
    const guest = store.joinRoom({ roomCode });
    store.transferDj(roomCode, participantId, { action: 'offer', targetId: guest.participantId });
    store.transferDj(roomCode, guest.participantId, { action: 'accept', offerId: room.djOffer.id });
    store.voteSkip(roomCode, guest.participantId, room.playback.trackVersion);
    store.transferDj(roomCode, guest.participantId, { action: 'offer', targetId: participantId });
    await persistence.flush();

    const restored = new RoomStore({ persistence });
    restored.restoreRooms((await persistence.load()).filter(({ code }) => code === roomCode));
    const saved = restored.getRoom(roomCode);
    expect(saved.currentDjId).toBeNull();
    expect(saved.skipVotes.size).toBe(0);
    expect(saved.djOffer).toBeNull();
    await persistence.flush();
  });

  it('restores votes and manual order until a listener votes again', async () => {
    const persistence = new RoomPersistence(prisma);
    const store = new RoomStore({ persistence });
    const thirdTrack = { ...secondTrack, id: 'third', youtubeId: 'third-video' };
    const created = store.createRoom({ initialTracks: [track, secondTrack, thirdTrack] });
    const { room, participantId, sessionToken } = created;
    roomCode = room.code;
    const [first, second, third] = room.queue;
    store.upvoteQueueItem(roomCode, participantId, { queueItemId: third.queueItemId });
    store.reorderQueue(roomCode, participantId, { fromIndex: 2, toIndex: 1 });
    await persistence.flush();

    const restored = new RoomStore({ persistence });
    restored.restoreRooms((await persistence.load()).filter(({ code }) => code === roomCode));
    const saved = restored.getRoom(roomCode);
    expect(saved.queue.map(({ queueItemId }) => queueItemId)).toEqual([
      first.queueItemId, second.queueItemId, third.queueItemId,
    ]);
    expect(saved.queue[2].votes).toEqual([participantId]);
    restored.reconnect({ roomCode, sessionToken });
    restored.upvoteQueueItem(roomCode, participantId, { queueItemId: second.queueItemId });
    restored.upvoteQueueItem(roomCode, participantId, { queueItemId: second.queueItemId });
    expect(saved.queue.map(({ queueItemId }) => queueItemId)).toEqual([
      first.queueItemId, third.queueItemId, second.queueItemId,
    ]);
    await persistence.flush();
  });

  async function freePort() {
    const listener = createServer().listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const { port } = listener.address();
    await new Promise((resolve) => listener.close(resolve));
    return port;
  }

  async function startServer(port) {
    const windows = process.platform === 'win32';
    const signalBridge = 'process.on("message", value => { if (value === "test:shutdown") process.emit("SIGTERM"); });';
    const args = windows ? ['--import', 'data:text/javascript,' + encodeURIComponent(signalBridge), 'src/index.js'] : ['src/index.js'];
    child = spawn(process.execPath, args, {
      cwd: new URL('../', import.meta.url),
      env: { ...process.env, PORT: String(port), MAX_ROOM_PARTICIPANTS: '6' },
      stdio: windows ? ['ignore', 'pipe', 'ignore', 'ipc'] : ['ignore', 'pipe', 'ignore'],
    });
    await new Promise((resolve, reject) => {
      const exited = () => reject(new Error('Duet exited before listening'));
      child.once('exit', exited);
      child.once('error', reject);
      child.stdout.on('data', (data) => {
        if (String(data).includes('Duet backend listening')) {
          child.off('exit', exited);
          resolve();
        }
      });
    });
  }

  async function connect(url) {
    const socket = io(url, { reconnection: false, forceNew: true });
    sockets.push(socket);
    await once(socket, 'connect');
    return socket;
  }

  it('survives a process restart and preserves all six seats and approval', async () => {
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    await startServer(port);
    const host = await connect(url);
    const create = await host.timeout(3000).emitWithAck('room:create', { initialTracks: [track, secondTrack] });
    expect(create.ok).toBe(true);
    roomCode = create.roomCode;

    const guests = [];
    for (let index = 0; index < 5; index++) {
      const socket = await connect(url);
      const joined = await socket.timeout(3000).emitWithAck('room:join', { roomCode, name: `Guest ${index}` });
      expect(joined.ok).toBe(true);
      guests.push(joined);
    }
    const paused = await host.timeout(3000).emitWithAck('player:pause', { positionMs: 17250 });
    expect(paused.ok).toBe(true);
    const settings = await host.timeout(3000).emitWithAck('room:settings', { requireApproval: true });
    expect(settings.ok).toBe(true);

    await stopServer();
    await startServer(port);
    const ready = await fetch(`${url}/ready`);
    expect((await ready.json()).database.connected).toBe(true);
    const returning = await connect(url);
    const rejoined = await returning.timeout(3000).emitWithAck('room:join', {
      roomCode, sessionToken: create.sessionToken,
    });
    expect(rejoined.role).toBe('host');
    expect(rejoined.state.queue.map((item) => item.track.id)).toEqual([track.id, secondTrack.id]);
    expect(rejoined.state.playback.trackId).toBe(track.id);
    expect(rejoined.state.playback.anchorPositionMs).toBe(17250);
    expect(rejoined.state.settings.requireApproval).toBe(true);

    const guest = await connect(url);
    expect(await guest.timeout(3000).emitWithAck('room:reconnect', {
      roomCode, sessionToken: guests[0].sessionToken,
    })).toMatchObject({ ok: true, participantId: guests[0].participantId });
    const newcomer = await connect(url);
    expect(await newcomer.timeout(3000).emitWithAck('room:join', { roomCode })).toMatchObject({
      ok: false, code: 'ROOM_FULL',
    });
  }, 15000);

  it('restores the last playback checkpoint after a crash', async () => {
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    await startServer(port);
    const host = await connect(url);
    const created = await host.timeout(3000).emitWithAck('room:create', { initialTracks: [track] });
    expect(created.ok).toBe(true);
    roomCode = created.roomCode;
    expect(await host.timeout(3000).emitWithAck('player:play', { positionMs: 12000 })).toMatchObject({ ok: true });

    let checkpoint;
    await expect.poll(async () => {
      checkpoint = (await prisma.room.findUnique({ where: { code: roomCode } }))?.playback;
      return checkpoint?.anchorPositionMs ?? 0;
    }, { timeout: 5000 }).toBeGreaterThan(12500);

    await stopServer('SIGKILL');
    await startServer(port);
    const restored = await connect(url);
    const joined = await restored.timeout(3000).emitWithAck('room:reconnect', {
      roomCode, sessionToken: created.sessionToken,
    });
    expect(joined.state.playback.playbackState).toBe('playing');
    expect(joined.state.playback.anchorPositionMs).toBeGreaterThanOrEqual(checkpoint.anchorPositionMs);
  }, 15000);

  it('keeps occupied rooms and deletes rooms that have been empty for 24 hours', async () => {
    const persistence = new RoomPersistence(prisma);
    const store = new RoomStore({ persistence });
    const created = store.createRoom();
    roomCode = created.room.code;
    await persistence.flush();

    const day = 86400000;
    store._now = () => Date.now() + day + 100;
    expect(store.cleanupExpired()).toBe(0);
    store.markDisconnected(roomCode, created.participantId);
    const emptySince = created.room.emptySinceMs;
    store._now = () => emptySince + day;
    expect(store.cleanupExpired()).toBe(1);
    await persistence.flush();
    expect(await prisma.room.findUnique({ where: { code: roomCode } })).toBeNull();
  });

  it.each([true, false])('respects approval when a restored room is abandoned (approval %s)', async approval => {
    const persistence = new RoomPersistence(prisma);
    const store = new RoomStore({ persistence, guestGraceMs: 10 });
    const { room } = store.createRoom({ initialTracks: [track] });
    roomCode = room.code;
    room.settings.requireApproval = approval;
    store.saveRoom(room);
    await persistence.flush();

    const record = (await persistence.load()).find((row) => row.code === roomCode);
    const restored = new RoomStore({ persistence, guestGraceMs: 10 });
    restored.restoreRooms([record]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(restored.getRoom(roomCode).participants.size).toBe(0);
    const newHost = restored.joinRoom({ roomCode, name: 'New host' });
    if (approval) {
      expect(newHost.code).toBe('HOST_GONE');
      expect(restored.getRoom(roomCode).participants.size).toBe(0);
      await persistence.flush();
      return;
    }
    expect(newHost.role).toBe('host');
    expect(newHost.room.settings.requireApproval).toBe(false);
    expect(restored.leaveRoom(roomCode, newHost.participantId).roomClosed).toBe(true);
    await persistence.flush();
    expect(await prisma.room.findUnique({ where: { code: roomCode } })).toBeNull();
  });
});

it('checkpoints playback without rewriting the roster and queue or losing pending edits', async () => {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const persistence = new RoomPersistence({ room: { updateMany } });
  const { room } = new RoomStore().createRoom();
  persistence.savePlayback(room, 3200, 9000);
  await persistence.flush();
  expect(updateMany).toHaveBeenCalledWith({
    where: { code: room.code, roomVersion: room.roomVersion },
    data: { playback: { ...room.playback, anchorPositionMs: 3200, anchorServerTimeMs: 9000 } },
  });

  // Hold the writer busy while newer edits and ticks arrive.
  persistence.writing = Promise.resolve();
  persistence.save(room, 4000, 9800);
  persistence.savePlayback(room, 6200, 12000);
  expect(persistence.pending.get(room.code).members).toHaveLength(1);
  expect(persistence.pending.get(room.code).room.playback.anchorPositionMs).toBe(6200);
  persistence.remove(room.code);
  persistence.savePlayback(room, 9200, 15000);
  expect(persistence.pending.get(room.code)).toBeNull();
});
