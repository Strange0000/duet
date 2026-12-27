import { expect, it } from 'vitest';
import request from 'supertest';
import { RoomStore } from '../src/stores/roomStore.js';
import { createApp } from '../src/index.js';
import { io } from 'socket.io-client';

it('publishes only public, occupied rooms with safe discovery details and host-controlled visibility', async () => {
  const store = new RoomStore({ maxParticipants: 2 });
  const { app, cleanupInterval } = createApp({ store });
  const privateRoom = store.createRoom({ name: 'Private', isPublic: false });
  const empty = store.createRoom({ name: 'Night shift' });
  const live = store.createRoom({ name: 'Listening room', initialTracks: [
    { id: 'track', title: 'Evening song', artist: 'The Artist', durationSec: 90 },
  ] });
  const get = async () => (await request(app).get('/api/rooms/live').expect(200)).body.rooms;
  try {
    expect(privateRoom.room.settings.isPublic).toBe(false);
    // New rooms are listed in Live rooms by default; explicit private is not.
    expect(empty.room.settings.isPublic).toBe(true);
    expect((await get()).map(({ roomName }) => roomName).sort()).toEqual(['Listening room', 'Night shift']);
    empty.room.participants.get(empty.participantId).connected = false;
    const guest = store.joinRoom({ roomCode: live.room.code, name: 'Guest' });
    store.updateSettings(live.room.code, live.participantId, { allowGuestControl: true, requireApproval: true });
    expect(store.updateSettings(live.room.code, guest.participantId, { isPublic: true }).code).toBe('UNAUTHORIZED');
    expect(await get()).toEqual([{
      roomCode: live.room.code, roomName: 'Listening room', track: { title: 'Evening song', artist: 'The Artist' },
      listenerCount: 2, full: true, requireApproval: true,
    }]);
    expect(store.requestJoin({ roomCode: live.room.code, socketId: 'another' }).code).toBe('ROOM_FULL');
    store.updateSettings(live.room.code, live.participantId, { isPublic: false });
    expect(await get()).toEqual([]);
    // Unlisted room still reachable by code, and relists when turned back on.
    expect(store.getRoom(live.room.code)).toBeTruthy();
    store.updateSettings(live.room.code, live.participantId, { isPublic: true });
    expect((await get())[0].roomCode).toBe(live.room.code);
  } finally {
    clearInterval(cleanupInterval);
  }
});

it('keeps join approval intact and broadcasts mic changes only inside the live room', async () => {
  const { app, server, cleanupInterval } = createApp();
  await new Promise((resolve) => server.listen(0, resolve));
  const url = `http://localhost:${server.address().port}`;
  const clients = Array.from({ length: 3 }, () => io(url, { transports: ['websocket'] }));
  const [host, guest, outsider] = clients;
  const once = (socket, name) => new Promise((resolve) => socket.once(name, resolve));
  const send = (socket, name, payload) => socket.timeout(1000).emitWithAck(name, payload);
  try {
    await Promise.all(clients.map((socket) => once(socket, 'connect')));
    const { roomCode } = await send(host, 'room:create', { name: 'Host', roomName: 'After Hours', isPublic: true, requireApproval: true });
    await send(outsider, 'room:create', { name: 'Elsewhere' });
    expect((await request(app).get('/api/rooms/live').expect(200)).body.rooms.find(r => r.roomCode === roomCode)).toMatchObject({ roomCode, roomName: 'After Hours', requireApproval: true });
    const pending = await send(guest, 'room:join', { roomCode, name: 'Guest', avatar: 'preset-3' });
    expect(pending.pendingApproval).toBe(true);
    const joined = once(guest, 'room:joined');
    await send(host, 'room:join-respond', { requestId: pending.requestId, approve: true });
    const { participantId, state, sessionToken } = await joined;
    expect(state.participants.find(({ id }) => id === participantId)).toMatchObject({ avatar: 'preset-3', micOn: false });
    let leaked = 0;
    outsider.on('room:state', () => { leaked += 1; });
    const micState = new Promise((resolve) => {
      host.on('room:state', (next) => {
        if (next.participants.some(({ id, micOn }) => id === participantId && micOn)) resolve(next);
      });
    });
    expect(await send(guest, 'voice:mic-state', { on: true })).toMatchObject({ ok: true });
    expect((await micState).roomCode).toBe(roomCode);
    const rejoined = await send(guest, 'room:join', { roomCode, sessionToken });
    expect(rejoined.state.participants.find(({ id }) => id === participantId).micOn).toBe(false);
    expect(leaked).toBe(0);
  } finally {
    clients.forEach((socket) => socket.disconnect());
    clearInterval(cleanupInterval);
    await new Promise((resolve) => server.close(resolve));
  }
});
