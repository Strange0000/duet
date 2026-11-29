import { once } from 'node:events';
import { io as connect } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/index.js';

describe('room:reaction', () => {
  let backend;
  let url;
  const sockets = [];

  beforeEach(async () => {
    backend = createApp();
    backend.server.listen(0, '127.0.0.1');
    await once(backend.server, 'listening');
    url = `http://127.0.0.1:${backend.server.address().port}`;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    sockets.splice(0).forEach((socket) => socket.disconnect());
    clearInterval(backend.cleanupInterval);
    await new Promise((resolve) => backend.io.close(resolve));
  });

  async function openSocket() {
    const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(socket);
    await once(socket, 'connect');
    return socket;
  }

  function request(socket, event, payload = {}) {
    return socket.timeout(1500).emitWithAck(event, payload);
  }

  async function makeRoom() {
    const host = await openSocket();
    const created = await request(host, 'room:create');
    expect(created.ok).toBe(true);
    const guest = await openSocket();
    const joined = await request(guest, 'room:join', { roomCode: created.roomCode });
    expect(joined.ok).toBe(true);
    return { host, guest, created, joined, roomCode: created.roomCode };
  }

  it('relays a guest reaction only to other members of that room', async () => {
    const { host, guest, joined, roomCode } = await makeRoom();
    const outsider = await openSocket();
    const otherRoom = await request(outsider, 'room:create');
    expect(otherRoom.ok).toBe(true);
    expect(otherRoom.roomCode).not.toBe(roomCode);

    const senderEcho = vi.fn();
    const otherRoomReaction = vi.fn();
    const chat = vi.fn();
    guest.on('room:reaction', senderEcho);
    outsider.on('room:reaction', otherRoomReaction);
    host.on('chat:message', chat);
    const received = once(host, 'room:reaction');
    guest.emit('room:reaction', { emoji: '👏', roomCode: otherRoom.roomCode });
    await expect(received).resolves.toEqual([
      expect.objectContaining({ emoji: '👏', roomCode, senderId: joined.participantId }),
    ]);

    await Promise.all([request(guest, 'sync:request'), request(outsider, 'sync:request')]);
    expect(senderEcho).not.toHaveBeenCalled();
    expect(otherRoomReaction).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
    expect(backend.store.getRoom(roomCode).chat).toEqual([]);
  });

  it('drops extra reactions silently within a second, including after a reconnect', async () => {
    const { host, guest, joined, roomCode } = await makeRoom();
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const received = vi.fn();
    host.on('room:reaction', received);

    guest.emit('room:reaction', { emoji: '❤️' });
    await once(host, 'room:reaction');

    guest.disconnect();
    const reconnected = await openSocket();
    expect(await request(reconnected, 'room:reconnect', { roomCode, sessionToken: joined.sessionToken }))
      .toMatchObject({ ok: true, participantId: joined.participantId });

    now += 999;
    reconnected.emit('room:reaction', { emoji: '🔥' });
    await request(reconnected, 'sync:request');
    await request(host, 'sync:request');
    expect(received).toHaveBeenCalledTimes(1);

    const hostReaction = once(reconnected, 'room:reaction');
    host.emit('room:reaction', { emoji: '😮' });
    await expect(hostReaction).resolves.toEqual([expect.objectContaining({ emoji: '😮' })]);

    now += 1;
    reconnected.emit('room:reaction', { emoji: '👏' });
    await once(host, 'room:reaction');
    expect(received.mock.calls.map(([reaction]) => reaction.emoji)).toEqual(['❤️', '👏']);
  });
});
