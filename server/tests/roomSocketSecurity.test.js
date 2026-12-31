import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { io as ioc } from 'socket.io-client';
import { RoomStore } from '../src/stores/roomStore.js';
import { registerSocketHandlers } from '../src/sockets/registerSocketHandlers.js';

// Standalone socket harness (no HTTP app / Prisma) for the v0.3.6 room-core
// and socket-security fixes: S1 room switch, S2 stale socket, S5 buckets,
// M4 stale-version ack, M5 typing/seek limits.
function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('room socket security (v0.3.6)', () => {
  let httpServer;
  let io;
  let url;
  let store;
  const sockets = [];

  beforeEach(async () => {
    store = new RoomStore({ ttlMs: 60000, maxParticipants: 6, hostGraceMs: 5000 });
    httpServer = createServer();
    io = new Server(httpServer);
    registerSocketHandlers(io, store, {});
    await new Promise((resolve) => httpServer.listen(0, resolve));
    url = `http://localhost:${httpServer.address().port}`;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.disconnect();
    io.close();
    await new Promise((resolve) => httpServer.close(resolve));
  });

  async function connect() {
    const socket = ioc(url, { transports: ['websocket'], forceNew: true });
    sockets.push(socket);
    await new Promise((resolve) => socket.once('connect', resolve));
    return socket;
  }

  it.each(['room:join', 'room:reconnect'])('retires the old host on %s', async event => {
    const old = await connect();
    const next = await connect();
    const { roomCode, sessionToken } = await emitAck(old, 'room:create', { name: 'Host', isPublic: false });
    const states = [];
    old.on('room:state', state => states.push(state));
    expect((await emitAck(next, event, { roomCode, sessionToken })).ok).toBe(true);
    for (const action of ['sync:request', 'room:close', 'voice:mic-state']) {
      expect((await emitAck(old, action, { on: true })).ok).toBe(false);
    }
    await emitAck(old, 'room:leave');
    expect((await emitAck(next, 'sync:request')).ok).toBe(true);
    expect(states).toHaveLength(0);
  });

  it('S1: switching rooms leaves the old room broadcast group', async () => {
    const host = await connect();
    const guest = await connect();
    const created = await emitAck(host, 'room:create', { name: 'Host', source: 'local' });
    const joined = await emitAck(guest, 'room:join', { roomCode: created.roomCode, name: 'Guest', source: 'local' });
    expect(joined.ok).toBe(true);

    // Same socket creates a second room — it must stop receiving room A.
    const second = await emitAck(host, 'room:create', { name: 'Host', source: 'local' });
    expect(second.ok).toBe(true);
    expect(second.roomCode).not.toBe(created.roomCode);

    const heard = [];
    host.on('chat:message', (msg) => heard.push(msg));
    host.on('room:state', (state) => { if (state.roomCode === created.roomCode) heard.push(state); });
    const sent = await emitAck(guest, 'chat:send', { text: 'old room only' });
    expect(sent.ok).toBe(true);
    await wait(300);
    expect(heard).toEqual([]);
    // The old participant is in disconnect grace, not still connected.
    const oldRoom = store.getRoom(created.roomCode);
    expect(oldRoom.participants.get(created.participantId).connected).toBe(false);
  });

  it('S2: a stale duplicate socket disconnect does not drop the live participant', async () => {
    const host = await connect();
    const guest = await connect();
    const created = await emitAck(host, 'room:create', { name: 'Host', source: 'local' });
    const joined = await emitAck(guest, 'room:join', { roomCode: created.roomCode, name: 'Guest', source: 'local' });

    // Guest re-attaches on a newer socket (refresh / duplicate tab).
    const guest2 = await connect();
    const rec = await emitAck(guest2, 'room:reconnect', {
      roomCode: created.roomCode,
      sessionToken: joined.sessionToken,
    });
    expect(rec.ok).toBe(true);

    guest.disconnect();
    await wait(300);
    const state = (await emitAck(host, 'sync:request', {})).state;
    const guestState = state.participants.find((p) => p.id === joined.participantId);
    expect(guestState.connected).toBe(true);
  });

  it('S5: unauthenticated sync:ping is rate-limited per IP', async () => {
    const socket = await connect();
    let last;
    for (let i = 0; i < 61; i += 1) {
      last = await emitAck(socket, 'sync:ping', { clientSentAtMs: i, seq: i });
    }
    expect(last.ok).toBe(false);
    expect(last.code).toBe('RATE_LIMITED');
  });

  it('S5: member events draw from a per-participant token bucket', async () => {
    const host = await connect();
    await emitAck(host, 'room:create', { name: 'Host', source: 'local' });
    let limited = null;
    for (let i = 0; i < 260 && !limited; i += 1) {
      const res = await emitAck(host, 'player:ready', { ready: true });
      if (!res.ok) limited = res;
    }
    expect(limited?.code).toBe('RATE_LIMITED');
  });

  it('M4: stale-version commands ack skipped, fresh retry applies', async () => {
    const host = await connect();
    const created = await emitAck(host, 'room:create', {
      name: 'Host',
      source: 'local',
      initialTracks: [{ id: 't1', title: 'One', artist: 'A', durationSec: 120, localFixtureId: 't1' }],
    });
    const stale = await emitAck(host, 'player:pause', {
      positionMs: 1000,
      commandId: 'cmd-stale',
      expectedRoomVersion: created.state.roomVersion - 1,
    });
    expect(stale.ok).toBe(true);
    expect(stale.skipped).toBe('stale_version');
    const fresh = await emitAck(host, 'queue:add', {
      track: { id: 't2', title: 'Two', artist: 'A', durationSec: 120, localFixtureId: 't2' },
      commandId: 'cmd-fresh',
      expectedRoomVersion: created.state.roomVersion - 1,
    });
    expect(fresh.skipped).toBe('stale_version');
    expect(fresh.addedItem).toBeUndefined();
    expect(fresh.state.queue).toHaveLength(1);
  });

  it('M5: typing at the client rate (30/min) and seeks up to 60/min pass', async () => {
    const host = await connect();
    await emitAck(host, 'room:create', {
      name: 'Host',
      source: 'local',
      initialTracks: [{ id: 't1', title: 'One', artist: 'A', durationSec: 120, localFixtureId: 't1' }],
    });
    for (let i = 0; i < 30; i += 1) {
      expect((await emitAck(host, 'chat:typing', {})).ok).toBe(true);
    }
    let lastSeek;
    for (let i = 0; i < 61; i += 1) {
      lastSeek = await emitAck(host, 'player:seek', { positionMs: 1000 + i });
      if (i < 60) expect(lastSeek.ok).toBe(true);
    }
    expect(lastSeek.code).toBe('RATE_LIMITED');
  });

  it('C4/C5: room:create caps at 3/min/IP and room:kick disconnects & bans guest', async () => {
    const host = await connect();
    const guest = await connect();
    const created = await emitAck(host, 'room:create', { name: 'Host', source: 'local' });
    expect(created.ok).toBe(true);
    const joined = await emitAck(guest, 'room:join', { roomCode: created.roomCode, name: 'Guest', source: 'local' });
    expect(joined.ok).toBe(true);

    const kickedEvents = [];
    guest.on('room:kicked', (payload) => kickedEvents.push(payload));
    const kickRes = await emitAck(host, 'room:kick', { targetParticipantId: joined.participantId, ban: true });
    expect(kickRes.ok).toBe(true);
    await wait(100);
    expect(kickedEvents).toHaveLength(1);
    // Batch B: host and guest share one IP here (same Wi-Fi/localhost),
    // so the kick must not IP-ban the host's own address — rejoin from
    // that shared IP is allowed; account/token bans still apply.
    const rejoin = await emitAck(guest, 'room:join', { roomCode: created.roomCode, name: 'GuestAgain', source: 'local' });
    expect(rejoin.ok).toBe(true);

    const extra1 = await connect();
    const extra2 = await connect();
    const extra3 = await connect();
    expect((await emitAck(extra1, 'room:create', { name: 'H2', source: 'local' })).ok).toBe(true);
    expect((await emitAck(extra2, 'room:create', { name: 'H3', source: 'local' })).ok).toBe(true);
    const blocked = await emitAck(extra3, 'room:create', { name: 'H4', source: 'local' });
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe('RATE_LIMITED');
  });

  it('approving a pending request never yanks a socket already in the room', async () => {
    const host = await connect();
    const guest = await connect();
    const created = await emitAck(host, 'room:create', { name: 'Host', requireApproval: true });
    const pending = await emitAck(guest, 'room:join', { roomCode: created.roomCode, name: 'Guest' });
    expect(pending.pendingApproval).toBe(true);
    // Host turns approval off and the same socket joins directly.
    expect((await emitAck(host, 'room:settings', { requireApproval: false })).ok).toBe(true);
    const joined = await emitAck(guest, 'room:join', { roomCode: created.roomCode, name: 'Guest' });
    expect(joined.ok).toBe(true);
    const room = store.getRoom(created.roomCode);
    expect(room.participants.size).toBe(2);
    // Approving the stale pending request must not mint a duplicate slot.
    const res = await emitAck(host, 'room:join-respond', { requestId: pending.requestId, approve: true });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('GUEST_IN_ANOTHER_ROOM');
    expect(room.participants.size).toBe(2);
    expect(room.pendingJoins.size).toBe(0);
    expect((await emitAck(guest, 'sync:request')).ok).toBe(true);
  });

  it('host leaving over the socket promotes the guest and keeps the room open', async () => {
    const host = await connect();
    const guest = await connect();
    const created = await emitAck(host, 'room:create', { name: 'Host' });
    const joined = await emitAck(guest, 'room:join', { roomCode: created.roomCode, name: 'Guest' });
    const promoted = new Promise((resolve) => guest.once('host:promoted', resolve));
    const closed = [];
    guest.on('room:closed', (msg) => closed.push(msg));
    expect((await emitAck(host, 'room:leave')).ok).toBe(true);
    const notice = await promoted;
    expect(notice.participantId).toBe(joined.participantId);
    expect(closed).toEqual([]);
    const state = await emitAck(guest, 'sync:request');
    expect(state.ok).toBe(true);
    expect(state.state.participants).toHaveLength(1);
    expect(state.state.participants[0].role).toBe('host');
  });

  it('bug 4: rejoining with a fresh participant does not reset the IP member bucket', async () => {
    // Rebuild handlers with a tiny IP bucket so the limit is reachable.
    io.close();
    await new Promise((resolve) => httpServer.close(resolve));
    store = new RoomStore({ ttlMs: 60000, maxParticipants: 6, hostGraceMs: 5000 });
    httpServer = createServer();
    io = new Server(httpServer);
    registerSocketHandlers(io, store, {}, { memberIpBucket: { burst: 5, ratePerSec: 0 } });
    await new Promise((resolve) => httpServer.listen(0, resolve));
    url = `http://localhost:${httpServer.address().port}`;

    const host = await connect();
    const created = await emitAck(host, 'room:create', { name: 'Host' });
    for (let i = 0; i < 5; i += 1) {
      expect((await emitAck(host, 'player:ready', { ready: true })).ok).toBe(true);
    }
    expect((await emitAck(host, 'player:ready', { ready: true })).code).toBe('RATE_LIMITED');
    // A brand-new socket/participant from the same IP is still limited.
    const guest = await connect();
    const joined = await emitAck(guest, 'room:join', { roomCode: created.roomCode, name: 'Guest' });
    expect(joined.ok).toBe(true);
    expect(joined.participantId).not.toBe(created.participantId);
    expect((await emitAck(guest, 'player:ready', { ready: true })).code).toBe('RATE_LIMITED');
  });

  it('bug 5: room:create acks the cap instead of creating past it', async () => {
    store.maxRoomsPerCreator = 1;
    const host = await connect();
    expect((await emitAck(host, 'room:create', { name: 'Host' })).ok).toBe(true);
    const second = await connect();
    const res = await emitAck(second, 'room:create', { name: 'Host 2' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('CREATOR_ROOM_LIMIT');
    expect(store.rooms.size).toBe(1);
  });
});
