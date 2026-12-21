import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { io as ioc } from 'socket.io-client';
import { createApp } from '../src/index.js';
import { env } from '../src/config/env.js';

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res) => resolve(res));
  });
}

describe('Duet Backend HTTP & Socket.IO Integration', () => {
  let server;
  let app;
  let port;
  let url;
  let cleanupInterval;

  // Requests in one test must not consume another test’s per-IP join budget.
  beforeEach(async () => {
    const created = createApp();
    app = created.app;
    server = created.server;
    cleanupInterval = created.cleanupInterval;
    await new Promise((resolve) => {
      server.listen(0, () => {
        port = server.address().port;
        url = `http://localhost:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    clearInterval(cleanupInterval);
    await new Promise((resolve) => server.close(resolve));
  });

  it('separates listener budgets behind a single trusted proxy', async () => {
    const old = process.env.DUET_PROXY_HOPS;
    process.env.DUET_PROXY_HOPS = '1';
    let instance;
    try {
      instance = createApp();
      const read = ip => request(instance.app).get('/api/features')
        .set('X-Forwarded-For', ip).expect(200);
      const a = await read('192.0.2.1');
      const b = await read('192.0.2.2');
      const aAgain = await read('192.0.2.1');
      expect(a.headers['ratelimit-remaining']).toBe('119');
      expect(b.headers['ratelimit-remaining']).toBe('119');
      expect(aAgain.headers['ratelimit-remaining']).toBe('118');
    } finally {
      if (old === undefined) delete process.env.DUET_PROXY_HOPS;
      else process.env.DUET_PROXY_HOPS = old;
      clearInterval(instance?.cleanupInterval);
      clearInterval(instance?.snapshotInterval);
      instance?.io.close();
    }
  });

  it('shares the host stage, singer and scheduled song with listeners and late joins', async () => {
    const sockets = Array.from({ length: 3 }, () => ioc(url, { transports: ['websocket'], forceNew: true }));
    const [host, guest, late] = sockets;
    const stage = (socket, action, extra = {}) => emitAck(socket, 'karaoke:update', { action, ...extra });
    function until(socket, matches) {
      return new Promise(resolve => {
        const read = state => {
          if (matches(state)) { socket.off('room:state', read); resolve(state); }
        };
        socket.on('room:state', read);
      });
    }
    try {
      const initialTracks = ['first','second'].map(id => ({ id, title: id, artist: 'Test', durationSec: 120, localFixtureId: id }));
      const { roomCode } = await emitAck(host, 'room:create', { source: 'local', name: 'Host', initialTracks });
      const join = (socket, name) => emitAck(socket, 'room:join', { roomCode, name, source: 'local' });
      const joined = await join(guest, 'Listener');
      expect((await stage(guest, 'start')).ok).toBe(false);
      const opened = until(guest, s => s.karaoke);
      const start = await stage(host, 'start');
      expect(start.ok).toBe(true);
      const { sessionId } = (await opened).karaoke;
      const arrived = await join(late, 'Late');
      expect(arrived.state.karaoke.sessionId).toBe(sessionId);
      const singerId = joined.participantId;
      const passed = until(late, s => s.karaoke?.order[0] === singerId);
      expect((await stage(host, 'singer', { sessionId, singerId })).ok).toBe(true);
      expect((await passed).karaoke.order).toHaveLength(3);
      expect((await emitAck(guest, 'player:next')).ok).toBe(false);
      const changes = sockets.map(socket => until(socket, s => s.playback.trackId === 'second'));
      const queueItemId = arrived.state.queue[1].queueItemId;
      expect((await stage(guest, 'select', { sessionId, queueItemId })).ok).toBe(false);
      expect((await stage(host, 'select', { sessionId, queueItemId, expectedRoomVersion: 1 })).ok).toBe(true);
      const states = await Promise.all(changes);
      for (const state of states) {
        expect(state.playback).toEqual(states[0].playback);
        expect(state.currentQueueItemId).toBe(queueItemId);
        expect(state.karaoke.sessionId).toBe(sessionId);
      }
      const backing = { id: 'audius:abc', audiusId: 'abc', title: 'Backing', artist: 'Test', durationSec: 90 };
      const playing = sockets.map(socket => until(socket, s => s.playback.trackId === backing.id));
      const add = await stage(host, 'backing', { sessionId, track: backing });
      expect(add.ok).toBe(true);
      const started = await Promise.all(playing);
      for (const state of started) {
        expect(state.queue).toHaveLength(3);
        expect(state.playback).toEqual(add.state.playback);
        expect(state.playback.playbackState).toBe('playing');
      }
      const previous = await stage(host, 'previous', { sessionId });
      expect(previous.state.playback.trackId).toBe('second');
      const again = await stage(host, 'backing', { sessionId, track: { ...backing, id: 'audius-abc' } });
      expect(again.state.queue).toHaveLength(3);
      expect(again.state.currentQueueItemId).toBe(add.state.currentQueueItemId);
      expect((await stage(guest, 'stop', { sessionId })).ok).toBe(false);
      const closed = until(guest, s => !s.karaoke);
      expect((await stage(host, 'stop', { sessionId })).ok).toBe(true);
      await closed;
      const fresh = await stage(host, 'start');
      expect(fresh.state.karaoke.sessionId).not.toBe(sessionId);
      expect((await stage(host, 'next', { sessionId })).ok).toBe(false);
      expect((await stage(host, 'next', { sessionId: fresh.state.karaoke.sessionId })).ok).toBe(true);
    } finally { sockets.forEach(socket => socket.disconnect()); }
  });

  it('notifies both waiting guests with identical names when the room closes', async () => {
    const [host, first, second] = Array.from({ length: 3 }, () => ioc(url, { transports: ['websocket'], forceNew: true }));
    try {
      const { roomCode } = await emitAck(host, 'room:create', { name: 'Host', source: 'local', requireApproval: true });
      const guests = [first, second];
      const pending = await Promise.all(guests.map(socket => emitAck(socket, 'room:join', { roomCode, name: 'Guest' })));
      expect(pending.every(item => item.pendingApproval)).toBe(true);
      expect(pending[0].requestId).not.toBe(pending[1].requestId);
      const ended = guests.map(socket => new Promise(resolve => socket.once('room:join-ended', resolve)));
      await emitAck(host, 'room:close');
      expect(await Promise.all(ended)).toEqual(pending.map(({ requestId }) => ({ roomCode, requestId })));
    } finally {
      host.disconnect();
      first.disconnect();
      second.disconnect();
    }
  });

  it('returns JSON errors for malformed API requests and rejected origins', async () => {
    await request(app).get('/api/features').set('Origin', 'https://outside.example')
      .expect(403).expect('Content-Type', /json/);
    await request(app).post('/api/playlists/preview').set('Content-Type', 'application/json')
      .send('{').expect(400).expect('Content-Type', /json/);
  });

  it('enforces the origin allowlist for direct WebSocket connections', async () => {
    const client = ioc(url, {
      transports: ['websocket'], reconnection: false, forceNew: true,
      extraHeaders: { Origin: 'https://outside.example' },
    });
    try {
      const event = await new Promise(resolve => {
        client.once('connect', () => resolve('connect'));
        client.once('connect_error', () => resolve('connect_error'));
      });
      expect(event).toBe('connect_error');
    } finally {
      client.close();
    }
  });

  it('serves /health, /ready, and /api/providers', async () => {
    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');

    const ready = await request(app).get('/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.ready).toBe(true);

    const providers = await request(app).get('/api/providers');
    expect(providers.status).toBe(200);
    expect(providers.body.youtube.available).toBe(true);
    expect(providers.body.spotify.available).toBe(true);
  });

  it('GET /api/youtube/resolve reports configured:false with no API key (N-01)', async () => {
    const origKey = env.YOUTUBE_API_KEY;
    try {
      env.YOUTUBE_API_KEY = '';
      const res = await request(app).get('/api/youtube/resolve?title=Midnight%20City&artist=M83');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ item: null, configured: false });

      const missing = await request(app).get('/api/youtube/resolve');
      expect(missing.status).toBe(400);
    } finally {
      env.YOUTUBE_API_KEY = origKey;
    }
  });

  it('player:duration corrects an unknown duration; wrong version/range rejected (N-02)', async () => {
    const hostSocket = ioc(url, { transports: ['websocket'] });
    await new Promise((r) => hostSocket.on('connect', r));
    try {
      const created = await emitAck(hostSocket, 'room:create', {
        name: 'Sumit',
        source: 'local',
        initialTracks: [
          { id: 'fix-1', title: 'Pulse Horizon', artist: 'Duet Fixture', durationSec: 120, localFixtureId: 'pulse-horizon' },
        ],
      });
      expect(created.ok).toBe(true);
      const tv = created.state.playback.trackVersion;

      const ok = await emitAck(hostSocket, 'player:duration', { durationMs: 274000, trackVersion: tv });
      expect(ok.ok).toBe(true);
      expect(ok.playback.durationMs).toBe(274000);
      expect(ok.state.queue[0].track.durationSec).toBe(274);

      const wrongVersion = await emitAck(hostSocket, 'player:duration', { durationMs: 200000, trackVersion: tv + 9 });
      expect(wrongVersion.ok).toBe(false);
      expect(wrongVersion.code).toBe('VERSION_MISMATCH');

      const tooShort = await emitAck(hostSocket, 'player:duration', { durationMs: 5000, trackVersion: tv });
      expect(tooShort.ok).toBe(false);

      // Host socket was attached at creation (N-04): the host occupies a slot,
      // so the room fills at 6 participants (host + 5 guests). The 7th join
      // is proven ROOM_FULL in the lifecycle test below — this file shares
      // one 15-join/minute IP rate limit, so this test fills the room and
      // checks the count via the API instead of spending a 7th join here.
      const guestSockets = Array.from({ length: 5 }, () => ioc(url, { transports: ['websocket'] }));
      await Promise.all(guestSockets.map((s) => new Promise((r) => s.on('connect', r))));
      try {
        for (let i = 0; i < 5; i += 1) {
          const guest = await emitAck(guestSockets[i], 'room:join', {
            roomCode: created.roomCode,
            name: `Guest${i + 1}`,
          });
          expect(guest.ok).toBe(true);
        }
        const info = await request(app).get(`/api/rooms/${created.roomCode}`);
        expect(info.status).toBe(200);
        expect(info.body.participantCount).toBe(6);
        expect(info.body.maxParticipants).toBe(6);
      } finally {
        guestSockets.forEach((s) => s.disconnect());
      }
    } finally {
      hostSocket.disconnect();
    }
  });

  it('room:join with a sessionToken rejoins the same guest slot after refresh (M4)', async () => {
    const hostSocket = ioc(url, { transports: ['websocket'] });
    const guestSocket = ioc(url, { transports: ['websocket'] });
    await Promise.all([
      new Promise((r) => hostSocket.on('connect', r)),
      new Promise((r) => guestSocket.on('connect', r)),
    ]);
    try {
      const created = await emitAck(hostSocket, 'room:create', { name: 'Host', source: 'local' });
      const joined = await emitAck(guestSocket, 'room:join', { roomCode: created.roomCode, name: 'Guest' });
      expect(joined.ok).toBe(true);

      // Guest "refreshes": new socket, same sessionToken — same participant,
      // no ROOM_FULL, even though the room already has 2 participants.
      guestSocket.disconnect();
      await new Promise((r) => setTimeout(r, 50));
      const refreshed = ioc(url, { transports: ['websocket'] });
      await new Promise((r) => refreshed.on('connect', r));
      try {
        const rejoined = await emitAck(refreshed, 'room:join', {
          roomCode: created.roomCode,
          name: 'Guest',
          sessionToken: joined.sessionToken,
        });
        expect(rejoined.ok).toBe(true);
        expect(rejoined.participantId).toBe(joined.participantId);
        expect(rejoined.sessionToken).toBe(joined.sessionToken);
        expect(rejoined.state.participants).toHaveLength(2);
      } finally {
        refreshed.disconnect();
      }
    } finally {
      hostSocket.disconnect();
      guestSocket.disconnect();
    }
  });

  it('approving a join after the guest disconnected creates no ghost participant (N-05)', async () => {
    const hostSocket = ioc(url, { transports: ['websocket'] });
    const guestSocket = ioc(url, { transports: ['websocket'] });
    await Promise.all([
      new Promise((r) => hostSocket.on('connect', r)),
      new Promise((r) => guestSocket.on('connect', r)),
    ]);
    try {
      const created = await emitAck(hostSocket, 'room:create', { name: 'Host', source: 'local' });
      const roomCode = created.roomCode;
      const settings = await emitAck(hostSocket, 'room:settings', { requireApproval: true });
      expect(settings.ok).toBe(true);

      const pending = await emitAck(guestSocket, 'room:join', { roomCode, name: 'Guest' });
      expect(pending.ok).toBe(true);
      expect(pending.pendingApproval).toBe(true);
      expect(pending.sessionToken).toBeUndefined();

      // Guest's socket drops before the host approves.
      guestSocket.disconnect();
      await new Promise((r) => setTimeout(r, 100));

      const decision = await emitAck(hostSocket, 'room:join-respond', {
        requestId: pending.requestId,
        approve: true,
      });
      expect(decision.ok).toBe(false);
      // No ghost: the room still has only the host, and a new guest can join.
      const state = await emitAck(hostSocket, 'sync:request', {});
      expect(state.state.participants).toHaveLength(1);

      const replacement = ioc(url, { transports: ['websocket'] });
      await new Promise((r) => replacement.on('connect', r));
      try {
        const joined = await emitAck(replacement, 'room:join', { roomCode, name: 'Replacement' });
        // Still requireApproval: a fresh pending request, not a ROOM_FULL.
        expect(joined.ok).toBe(true);
        expect(joined.pendingApproval).toBe(true);
      } finally {
        replacement.disconnect();
      }
    } finally {
      hostSocket.disconnect();
      guestSocket.disconnect();
    }
  });

  it('lets the requesting socket cancel and broadcasts removal, decline and approval', async () => {
    const isolated = createApp();
    await new Promise((resolve) => isolated.server.listen(0, resolve));
    const testUrl = `http://localhost:${isolated.server.address().port}`;
    const host = ioc(testUrl, { transports: ['websocket'] });
    const guest = ioc(testUrl, { transports: ['websocket'] });
    const other = ioc(testUrl, { transports: ['websocket'] });
    const once = (socket, event) => new Promise((resolve) => socket.once(event, resolve));
    try {
      await Promise.all([host, guest, other].map((socket) => once(socket, 'connect')));
      const { roomCode } = await emitAck(host, 'room:create', { name: 'Host', source: 'local' });
      await emitAck(host, 'room:settings', { requireApproval: true });
      const ask = () => emitAck(guest, 'room:join', { roomCode, name: 'Guest' });
      const first = await ask();
      expect(first).toMatchObject({ ok: true, roomCode, pendingApproval: true });
      const cancel = { roomCode, requestId: first.requestId };
      expect(await emitAck(other, 'room:join-cancel', cancel)).toMatchObject({ ok: false, code: 'UNAUTHORIZED' });
      const removed = new Promise((resolve) => {
        const onState = (state) => {
          if (state.pendingJoins?.some((request) => request.id === first.requestId)) return;
          host.off('room:state', onState);
          resolve(state);
        };
        host.on('room:state', onState);
      });
      expect(await emitAck(guest, 'room:join-cancel', cancel)).toMatchObject({ ok: true, alreadyJoined: false });
      expect((await removed).pendingJoins).toEqual([]);
      expect(await emitAck(host, 'room:join-respond', { requestId: first.requestId, approve: true })).toMatchObject({ ok: false });

      const second = await ask();
      const declined = once(guest, 'room:join-declined');
      expect(await emitAck(host, 'room:join-respond', { requestId: second.requestId, approve: false })).toMatchObject({ ok: true });
      expect(await declined).toMatchObject({ roomCode, requestId: second.requestId });

      const third = await ask();
      const joined = once(guest, 'room:joined');
      expect(await emitAck(host, 'room:join-respond', { requestId: third.requestId, approve: true })).toMatchObject({ ok: true });
      expect(await joined).toMatchObject({ ok: true, roomCode, role: 'guest' });
    } finally {
      for (const socket of [host, guest, other]) socket.disconnect();
      clearInterval(isolated.cleanupInterval);
      await new Promise((resolve) => isolated.server.close(resolve));
    }
  });

  it('player:seek and chat:typing are rate-limited per participant (N-06, N-11)', async () => {
    const hostSocket = ioc(url, { transports: ['websocket'] });
    await new Promise((r) => hostSocket.on('connect', r));
    try {
      const created = await emitAck(hostSocket, 'room:create', {
        name: 'Host',
        source: 'local',
        initialTracks: [
          { id: 'fix-1', title: 'Pulse Horizon', artist: 'Duet Fixture', durationSec: 120, localFixtureId: 'pulse-horizon' },
        ],
      });
      expect(created.ok).toBe(true);

      let lastSeek = null;
      for (let i = 0; i < 11; i++) {
        lastSeek = await emitAck(hostSocket, 'player:seek', { positionMs: 1000 + i });
      }
      expect(lastSeek.ok).toBe(false);
      expect(lastSeek.code).toBe('RATE_LIMITED');

      let lastTyping = null;
      for (let i = 0; i < 11; i++) {
        lastTyping = await emitAck(hostSocket, 'chat:typing', {});
      }
      expect(lastTyping.ok).toBe(false);
      expect(lastTyping.code).toBe('RATE_LIMITED');
    } finally {
      hostSocket.disconnect();
    }
  });

  it('player:next, player:previous and queue:clear validate payloads but accept valid calls (N-13)', async () => {
    const hostSocket = ioc(url, { transports: ['websocket'] });
    await new Promise((r) => hostSocket.on('connect', r));
    try {
      const created = await emitAck(hostSocket, 'room:create', {
        name: 'Host',
        source: 'local',
        initialTracks: [
          { id: 'fix-1', title: 'Pulse Horizon', artist: 'Duet Fixture', durationSec: 120, localFixtureId: 'pulse-horizon' },
          { id: 'fix-2', title: 'Velvet Drift', artist: 'Duet Fixture', durationSec: 140, localFixtureId: 'velvet-drift' },
        ],
      });
      expect(created.ok).toBe(true);

      const next = await emitAck(hostSocket, 'player:next', {});
      expect(next.ok).toBe(true);
      expect(next.state.playback.trackId).toBe('fix-2');

      const prev = await emitAck(hostSocket, 'player:previous', { commandId: 'cmd-prev-1' });
      expect(prev.ok).toBe(true);
      expect(prev.state.playback.trackId).toBe('fix-1');

      const bad = await emitAck(hostSocket, 'player:next', { expectedRoomVersion: 'not-a-number' });
      expect(bad.ok).toBe(false);

      const cleared = await emitAck(hostSocket, 'queue:clear', {});
      expect(cleared.ok).toBe(true);
      expect(cleared.state.queue).toHaveLength(0);
    } finally {
      hostSocket.disconnect();
    }
  });

  it('runs full two-client room lifecycle, auth, playback sync, queue, and reconnect', async () => {
    const hostSocket = ioc(url, { transports: ['websocket'] });
    const guestSocket = ioc(url, { transports: ['websocket'] });
    const thirdSocket = ioc(url, { transports: ['websocket'] });
    // Extra guests to fill the room to its 6-person limit (host + Aarav + 4).
    const extraSockets = Array.from({ length: 4 }, () => ioc(url, { transports: ['websocket'] }));

    await Promise.all([
      new Promise((r) => hostSocket.on('connect', r)),
      new Promise((r) => guestSocket.on('connect', r)),
      new Promise((r) => thirdSocket.on('connect', r)),
      ...extraSockets.map((s) => new Promise((r) => s.on('connect', r))),
    ]);

    try {
      // 1. Host creates room
      const created = await emitAck(hostSocket, 'room:create', {
        name: 'Sumit',
        source: 'local',
        initialTracks: [
          {
            id: 'fix-1',
            title: 'Pulse Horizon',
            artist: 'Duet Fixture',
            durationSec: 120,
            localFixtureId: 'pulse-horizon',
          },
          {
            id: 'fix-2',
            title: 'Velvet Drift',
            artist: 'Duet Fixture',
            durationSec: 140,
            localFixtureId: 'velvet-drift',
          },
        ],
      });
      expect(created.ok).toBe(true);
      expect(created.role).toBe('host');
      const roomCode = created.roomCode;

      // 2. Guest joins room
      const joined = await emitAck(guestSocket, 'room:join', {
        roomCode,
        name: 'Aarav',
        source: 'local',
      });
      expect(joined.ok).toBe(true);
      expect(joined.role).toBe('guest');

      // 3. Room fills to 6, then the 7th participant is rejected
      for (let i = 0; i < extraSockets.length; i += 1) {
        const extra = await emitAck(extraSockets[i], 'room:join', { roomCode, name: `Guest${i + 2}` });
        expect(extra.ok).toBe(true);
      }
      const third = await emitAck(thirdSocket, 'room:join', { roomCode, name: 'Intruder' });
      expect(third.ok).toBe(false);
      expect(third.code).toBe('ROOM_FULL');

      // 4. Invalid room rejected
      const invalid = await emitAck(thirdSocket, 'room:join', { roomCode: 'ZZZZZZ', name: 'X' });
      expect(invalid.ok).toBe(false);

      // 5. Guest cannot issue host transport controls
      const unauthPlay = await emitAck(guestSocket, 'player:play', { positionMs: 1000 });
      expect(unauthPlay.ok).toBe(false);
      expect(unauthPlay.code).toBe('UNAUTHORIZED');

      // 6. Host plays & seeks -> guest receives playback:state
      const guestPlaybackPromise = new Promise((resolve) => {
        guestSocket.once('playback:state', resolve);
      });
      const playRes = await emitAck(hostSocket, 'player:play', { positionMs: 12000 });
      expect(playRes.ok).toBe(true);
      const guestPlayback = await guestPlaybackPromise;
      expect(guestPlayback.playbackState).toBe('playing');
      expect(guestPlayback.anchorPositionMs).toBe(12000);

      // 7. Clock sync ping/pong
      const pong = await emitAck(guestSocket, 'sync:ping', { clientSentAtMs: performance.now(), seq: 1 });
      expect(pong.ok).toBe(true);
      expect(typeof pong.serverReceivedAtMs).toBe('number');

      // 8. Guest disconnects and reconnects with sessionToken
      guestSocket.disconnect();
      await new Promise((r) => setTimeout(r, 50));
      guestSocket.connect();
      await new Promise((r) => guestSocket.on('connect', r));

      const rec = await emitAck(guestSocket, 'room:reconnect', {
        roomCode,
        sessionToken: joined.sessionToken,
      });
      expect(rec.ok).toBe(true);
      expect(rec.role).toBe('guest');
      expect(rec.state.playback.playbackState).toBe('playing');
    } finally {
      hostSocket.disconnect();
      guestSocket.disconnect();
      thirdSocket.disconnect();
      extraSockets.forEach((s) => s.disconnect());
    }
  });

  it('adds one copy when a host and guest queue the same track together', async () => {
    const options = { transports: ['websocket'], extraHeaders: { 'x-forwarded-for': '192.0.2.50' } };
    const host = ioc(url, options);
    const guest = ioc(url, { ...options, forceNew: true });
    const track = { id: 'original', title: 'Instant Crush', artist: 'Daft Punk', durationSec: 340, youtubeId: 'a5uQMwRMHcs' };
    try {
      await Promise.all([host, guest].map((socket) => new Promise((resolve) => socket.once('connect', resolve))));
      const created = await emitAck(host, 'room:create');
      const joined = await emitAck(guest, 'room:join', { roomCode: created.roomCode });
      expect(joined.ok).toBe(true);
      const settings = await emitAck(host, 'room:settings', { allowGuestQueue: true });
      expect(settings.ok).toBe(true);

      const updates = [];
      guest.on('queue:updated', (state) => updates.push(state));
      const expectedRoomVersion = settings.state.roomVersion;
      const results = await Promise.all([
        emitAck(host, 'queue:add', { track, expectedRoomVersion }),
        emitAck(guest, 'queue:add', { track: { ...track, id: 'via-video' }, expectedRoomVersion }),
      ]);
      expect(results.filter((result) => result.addedItem)).toHaveLength(1);
      expect(results.filter((result) => result.alreadyInQueue)).toHaveLength(1);
      for (const result of results) {
        expect(result.ok).toBe(true);
        expect(result.state.queue).toHaveLength(1);
      }
      expect(updates).toHaveLength(1);
      expect(updates[0].queue).toHaveLength(1);
    } finally {
      host.disconnect();
      guest.disconnect();
    }
  });

});
