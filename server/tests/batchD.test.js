// Batch D (1.0.28): backend bug batch D1-D11 regression tests.
import { once } from 'node:events';
import express from 'express';
import request from 'supertest';
import { io } from 'socket.io-client';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/index.js';
import { createAccounts } from '../src/services/accounts.js';
import { createCommunity } from '../src/services/community.js';
import { createListeningHistory } from '../src/services/listeningHistory.js';
import { accountBanKey } from '../src/sockets/registerSocketHandlers.js';
import { RoomPersistence } from '../src/stores/roomPersistence.js';
import { RoomStore } from '../src/stores/roomStore.js';

const track = { id: 't1', title: 'Song', artist: 'Artist', durationSec: 180, youtubeId: 'dQw4w9WgXcQ' };
const p2002 = () => Object.assign(new Error('unique'), { code: 'P2002' });

async function withSockets(backend, count, work) {
  backend.server.listen(0, '127.0.0.1');
  await once(backend.server, 'listening');
  const url = `http://127.0.0.1:${backend.server.address().port}`;
  const sockets = Array.from({ length: count }, () => io(url, { forceNew: true, transports: ['websocket'] }));
  try {
    await Promise.all(sockets.map((socket) => once(socket, 'connect')));
    return await work(sockets, (socket, event, data = {}) => socket.timeout(3000).emitWithAck(event, data));
  } finally {
    sockets.forEach((socket) => socket.disconnect());
    clearInterval(backend.cleanupInterval);
    clearInterval(backend.snapshotInterval);
    await new Promise((resolve) => backend.io.close(resolve));
  }
}

describe('D1 account ban identity on join', () => {
  it('roomProfile returns identity even without a profile row, only when asked', async () => {
    const userId = '815cb6b9-7c61-4f27-b22a-5751c5313323';
    const prisma = { accountProfile: { findUnique: async () => null } };
    const accounts = createAccounts(prisma, { SUPABASE_URL: 'https://x.example.test', SUPABASE_ANON_KEY: 'stub' },
      async () => Response.json({ id: userId, email: 'a@example.test' }));
    expect(await accounts.roomProfile('tok', false)).toBeNull();
    expect(await accounts.roomProfile('tok', true)).toEqual({ userId });
  });

  it('banned account cannot rejoin even with the IP key removed', async () => {
    const accounts = {
      router: express.Router(),
      roomProfile: async (token) => (token === 'bad-token'
        ? { userId: 'user-bad', name: 'Bad', color: 'pink', avatar: null } : null),
      authenticate: async () => null,
    };
    const backend = createApp({ accounts });
    await withSockets(backend, 3, async ([host, guest, guest2], send) => {
      const created = await send(host, 'room:create', { name: 'Host', initialTracks: [track] });
      expect(created.ok).toBe(true);
      const joined = await send(guest, 'room:join', { roomCode: created.roomCode, name: 'Guest', accountToken: 'bad-token' });
      expect(joined.ok).toBe(true);
      const room = backend.store.getRoom(created.roomCode);
      const participant = room.participants.get(joined.participantId);
      // Hashed acct key captured at join; raw account id nowhere.
      expect(participant.banKeys).toContain(accountBanKey('user-bad'));
      expect(JSON.stringify(participant.banKeys)).not.toContain('user-bad');
      expect(JSON.stringify(joined.state)).not.toContain('user-bad');

      const kicked = await send(host, 'room:kick', { targetParticipantId: joined.participantId, ban: true });
      expect(kicked.ok).toBe(true);
      // Simulate a different network: drop only the IP key. The acct
      // key alone must still block the rejoin (the D1 bypass).
      for (const key of [...room.bannedKeys]) if (key.startsWith('ip:')) room.bannedKeys.delete(key);
      const rejoined = await send(guest2, 'room:join', { roomCode: created.roomCode, name: 'Alias', accountToken: 'bad-token' });
      expect(rejoined).toMatchObject({ ok: false, code: 'BANNED' });
    });
  });
});

describe('D2/D11 bans and creator cap survive restart', () => {
  it('snapshot persists hashed bannedKeys/creatorKey and restore enforces both', async () => {
    let captured;
    const prisma = {
      $transaction: async (ops) => { captured = ops; },
      room: { upsert: (arg) => arg },
      roomMember: { deleteMany: () => ({}), createMany: (arg) => arg },
      queueItem: { deleteMany: () => ({}), createMany: (arg) => arg },
    };
    const persistence = new RoomPersistence(prisma);
    const store = new RoomStore({ persistence, maxRoomsPerCreator: 1 });
    const creatorKey = accountBanKey('creator-1');
    const { room, participantId } = store.createRoom({ name: 'Host' }, { creatorKey });
    const guest = store.joinRoom({ roomCode: room.code, name: 'Bad', banKeys: [accountBanKey('user-bad')] });
    store.kickParticipant(room.code, participantId, guest.participantId, { ban: true });
    await persistence.flush();

    const savedRoom = captured[0].create;
    expect(savedRoom.creatorKey).toBe(creatorKey);
    expect(savedRoom.bannedKeys).toContain(accountBanKey('user-bad'));
    expect(JSON.stringify(savedRoom)).not.toContain('user-bad');
    const members = captured[3].data;

    const restored = new RoomStore({ maxRoomsPerCreator: 1 });
    restored.restoreRooms([{
      ...savedRoom,
      members,
      queue: [],
      emptySince: null,
    }]);
    const restoredRoom = restored.getRoom(room.code);
    expect(restoredRoom.creatorKey).toBe(creatorKey);
    expect(restored.joinRoom({ roomCode: room.code, name: 'Alias', banKeys: [accountBanKey('user-bad')] }).code).toBe('BANNED');
    expect(restored.createRoom({ name: 'Again' }, { creatorKey }).code).toBe('CREATOR_ROOM_LIMIT');
    // Restored host member kept their ban keys for a later ban.
    expect(restoredRoom.participants.get(participantId).banKeys).toEqual([]);
  });
});

describe('D3 idempotency', () => {
  it('room chat dedupes by sender + clientMsgId and hides the key', () => {
    const store = new RoomStore({});
    const { room, participantId } = store.createRoom({ name: 'Host' });
    const first = store.addChatMessage(room.code, participantId, 'hello', 'key-12345678');
    const retry = store.addChatMessage(room.code, participantId, 'hello', 'key-12345678');
    expect(retry.deduplicated).toBe(true);
    expect(retry.message.id).toBe(first.message.id);
    expect(room.chat).toHaveLength(1);
    expect(store.serializeRoom(room).chat[0]).not.toHaveProperty('clientMsgId');
    // A different sender may reuse the same key string independently.
    const guest = store.joinRoom({ roomCode: room.code, name: 'Guest' });
    expect(store.addChatMessage(room.code, guest.participantId, 'hi', 'key-12345678').deduplicated).toBeUndefined();
  });

  it('DM, post and comment retries return the first row', async () => {
    const profiles = new Map([
      ['u1', { userId: 'u1', handle: 'one', username: 'one', name: 'One', avatar: null, bio: '', genres: [], postingRestricted: false }],
      ['u2', { userId: 'u2', handle: 'two', username: 'two', name: 'Two', avatar: null, bio: '', genres: [], postingRestricted: false }],
    ]);
    const messages = []; const posts = []; const comments = [];
    const prisma = {
      accountProfile: {
        findUnique: async ({ where }) => profiles.get(where.userId)
          ?? [...profiles.values()].find((p) => p.handle === where.handle) ?? null,
      },
      profileFollow: { findUnique: async () => ({ followerId: 'u1' }) },
      communityMessage: {
        findFirst: async () => messages[0] ?? null,
        create: async ({ data }) => {
          if (data.clientKey && messages.some((m) => m.senderId === data.senderId && m.clientKey === data.clientKey)) throw p2002();
          const row = { id: `m${messages.length + 1}`, ...data, createdAt: new Date(), readAt: null };
          messages.push(row); return row;
        },
        findUnique: async ({ where }) => messages.find((m) => m.senderId === where.senderId_clientKey.senderId
          && m.clientKey === where.senderId_clientKey.clientKey) ?? null,
      },
      communityPost: {
        create: async ({ data }) => {
          if (data.clientKey && posts.some((p) => p.authorId === data.authorId && p.clientKey === data.clientKey)) throw p2002();
          const row = {
            id: `p${posts.length + 1}`, text: data.text, song: data.song ?? null, createdAt: new Date(),
            author: { handle: 'one', username: 'one', name: 'One', avatar: null, bio: '', genres: [] },
            photo: null, _count: { likes: 0, comments: 0 }, saves: [], likes: [],
            authorId: data.authorId, clientKey: data.clientKey,
          };
          posts.push(row); return row;
        },
        findUnique: async ({ where }) => (where.id
          ? posts.find((p) => p.id === where.id) ?? null
          : posts.find((p) => p.authorId === where.authorId_clientKey.authorId
            && p.clientKey === where.authorId_clientKey.clientKey) ?? null),
      },
      communityComment: {
        create: async ({ data }) => {
          if (data.clientKey && comments.some((c) => c.authorId === data.authorId && c.clientKey === data.clientKey)) throw p2002();
          const row = {
            id: `c${comments.length + 1}`, ...data, createdAt: new Date(),
            author: { handle: 'one', username: 'one', name: 'One', avatar: null, bio: '', genres: [] },
          };
          comments.push(row); return row;
        },
        findUnique: async ({ where }) => comments.find((c) => c.authorId === where.authorId_clientKey.authorId
          && c.clientKey === where.authorId_clientKey.clientKey) ?? null,
      },
    };
    const app = express();
    app.use(express.json());
    app.use('/api/community', createCommunity(prisma, { authenticate: async (id) => ({ id }) }));
    const api = request(app);
    const auth = (req) => req.set('Authorization', 'Bearer u1');

    const dm = await auth(api.post('/api/community/inbox/two')).send({ text: 'hi', clientKey: 'dm-key-1234' }).expect(201);
    const dmRetry = await auth(api.post('/api/community/inbox/two')).send({ text: 'hi', clientKey: 'dm-key-1234' }).expect(200);
    expect(dmRetry.body).toMatchObject({ deduplicated: true, message: { id: dm.body.message.id } });
    expect(dmRetry.body.message).not.toHaveProperty('recipientId');
    expect(messages).toHaveLength(1);

    const post = await auth(api.post('/api/community/posts')).send({ text: 'hello post', clientKey: 'post-key-12' }).expect(201);
    const postRetry = await auth(api.post('/api/community/posts')).send({ text: 'hello post', clientKey: 'post-key-12' }).expect(200);
    expect(postRetry.body).toMatchObject({ deduplicated: true, post: { id: post.body.post.id } });
    expect(posts).toHaveLength(1);

    const comment = await auth(api.post(`/api/community/posts/${post.body.post.id}/comments`))
      .send({ text: 'nice', clientKey: 'comment-123' }).expect(201);
    const commentRetry = await auth(api.post(`/api/community/posts/${post.body.post.id}/comments`))
      .send({ text: 'nice', clientKey: 'comment-123' }).expect(200);
    expect(commentRetry.body).toMatchObject({ deduplicated: true, comment: { id: comment.body.comment.id } });
    expect(comments).toHaveLength(1);

    await auth(api.post('/api/community/inbox/two')).send({ text: 'hi', clientKey: 'bad key!' }).expect(400);
  });
});

describe('D5 persistence retry', () => {
  it('a failing room neither blocks others nor stalls: backoff retry recovers ready', async () => {
    const written = [];
    let failuresLeft = 1; // first room write fails, everything after succeeds
    const prisma = {
      $queryRaw: async () => [{ value: 1 }],
      $transaction: async (ops) => {
        const code = ops[0].where.code;
        if (failuresLeft > 0) { failuresLeft -= 1; throw new Error('db down'); }
        written.push(code);
      },
      room: { upsert: (arg) => arg },
      roomMember: { deleteMany: () => ({}), createMany: (arg) => arg },
      queueItem: { deleteMany: () => ({}), createMany: (arg) => arg },
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const persistence = new RoomPersistence(prisma, { retryBaseMs: 50, retryMaxMs: 100 });
      const store = new RoomStore({ persistence });
      store.createRoom({ name: 'A' }); // its first write will fail
      const b = store.createRoom({ name: 'B' });
      await persistence.flush();
      // B saved in the same pass despite A failing.
      expect(written).toContain(b.room.code);
      expect(await persistence.isReady()).toBe(false);
      // No new save needed: the backoff retry writes A and ready recovers.
      await expect.poll(() => persistence.isReady()).toBe(true);
      expect(persistence.pending.size).toBe(0);
    } finally { log.mockRestore(); }
  });
});

describe('D6 listening history pagination', () => {
  it('caps page size and reports hasMore', async () => {
    let args;
    const prisma = {
      session: {
        findMany: async (query) => {
          args = query;
          return Array.from({ length: query.take }, (_, i) => ({ id: `s${i}`, plays: [] }));
        },
      },
    };
    const history = createListeningHistory(prisma);
    const key = 'a'.repeat(64);
    const page = await history.listPage(key, { offset: 0, limit: 500 });
    expect(args.take).toBe(101); // clamped to 100 + hasMore probe
    expect(args.plays ?? args.select.plays.take).toBe(200);
    expect(page).toMatchObject({ hasMore: true, limit: 100, offset: 0 });
    expect(page.sessions).toHaveLength(100);
    expect(await history.list(key)).toHaveLength(50);
  });
});

describe('D8 fair MP3 capacity', () => {
  it('rooms do not block each other; per-room cap still applies', async () => {
    const backend = createApp();
    try {
      const bytes = Buffer.concat([Buffer.from([255, 251, 144, 0]), Buffer.alloc(413)]);
      const upload = (host) => request(backend.app)
        .post(`/api/rooms/${host.room.code}/audio`)
        .auth(host.sessionToken, { type: 'bearer' }).type('audio/mpeg').send(bytes);
      const hosts = [0, 1, 2].map(() => backend.store.createRoom({ name: 'Host' }));
      // 6 files across 3 rooms = the old global cap.
      for (const host of hosts) { await upload(host).expect(201); await upload(host).expect(201); }
      // A fourth room can still upload (old code: 429 for everyone).
      const fourth = backend.store.createRoom({ name: 'Host' });
      await upload(fourth).expect(201);
      // Per-room fairness: third file ok, fourth refused for that room.
      await upload(hosts[0]).expect(201);
      const refused = await upload(hosts[0]).expect(429);
      expect(refused.body.error).toContain('This room already has 3');
    } finally {
      clearInterval(backend.cleanupInterval);
      clearInterval(backend.snapshotInterval);
      backend.io.close();
    }
  });
});

describe('D9 player:status broadcast throttle', () => {
  it('position-only reports do not each broadcast full room state', async () => {
    const backend = createApp();
    await withSockets(backend, 2, async ([host, guest], send) => {
      const created = await send(host, 'room:create', { name: 'Host', initialTracks: [track] });
      await send(guest, 'room:join', { roomCode: created.roomCode, name: 'Guest' });
      let states = 0;
      guest.on('room:state', () => { states += 1; });
      for (let i = 0; i < 5; i++) {
        await send(host, 'player:status', { reportedPositionMs: i * 1000, driftMs: 0 });
      }
      const afterPositions = states;
      expect(afterPositions).toBeLessThanOrEqual(1);
      // A meaningful change broadcasts immediately.
      await send(host, 'player:status', { buffering: true });
      await expect.poll(() => states).toBeGreaterThan(afterPositions);
    });
  });
});

describe('D10 saved playlist cap race + duplicate', () => {
  it('parallel saves cannot exceed the cap and a retry dedupes', async () => {
    const userId = '815cb6b9-7c61-4f27-b22a-5751c5313323';
    const profiles = new Map();
    const playlists = Array.from({ length: 49 }, (_, i) => ({
      id: `pl-${i}`, userId, name: `Old ${i}`, tracks: [], clientKey: null,
      createdAt: new Date(), updatedAt: new Date(),
    }));
    const savedPlaylist = {
      findUnique: async ({ where }) => playlists.find((p) => p.userId === where.userId_clientKey.userId
        && p.clientKey === where.userId_clientKey.clientKey) ?? null,
      count: async ({ where }) => playlists.filter((p) => p.userId === where.userId).length,
      create: async ({ data }) => {
        if (data.clientKey && playlists.some((p) => p.userId === data.userId && p.clientKey === data.clientKey)) throw p2002();
        const row = { id: `pl-${playlists.length}`, ...data, createdAt: new Date(), updatedAt: new Date() };
        playlists.push(row); return row;
      },
    };
    // Simulate the advisory lock: transactions run one at a time.
    let chain = Promise.resolve();
    const prisma = {
      accountProfile: {
        findUnique: async ({ where }) => profiles.get(where.userId) ?? null,
        upsert: async ({ where, create, update }) => {
          const data = { ...(profiles.get(where.userId) ?? create), ...update };
          profiles.set(where.userId, data); return data;
        },
      },
      savedPlaylist,
      $transaction: (work) => {
        const run = chain.then(() => work({ savedPlaylist, $executeRaw: async () => 1 }));
        chain = run.catch(() => {});
        return run;
      },
    };
    const accounts = createAccounts(prisma, { SUPABASE_URL: 'https://x.example.test', SUPABASE_ANON_KEY: 'stub' },
      async () => Response.json({ id: userId, email: 'a@example.test' }));
    const backend = createApp({ accounts });
    try {
      const save = (clientKey) => request(backend.app).post('/api/account/playlists')
        .set('Authorization', 'Bearer good').set('Idempotency-Key', clientKey)
        .send({ name: 'Race', tracks: [{ id: 'yt-a', youtubeId: 'aaaaaaaaaaa', title: 'A', artist: 'B', durationSec: 10 }] });
      const [first, second] = await Promise.all([save('save-key-aaa'), save('save-key-bbb')]);
      expect([first.status, second.status].sort()).toEqual([201, 409]);
      expect(playlists).toHaveLength(50);
      // Retry of the winner returns it instead of a duplicate/409.
      const winnerKey = first.status === 201 ? 'save-key-aaa' : 'save-key-bbb';
      const retry = await save(winnerKey).expect(200);
      expect(retry.body.deduplicated).toBe(true);
      expect(playlists).toHaveLength(50);
    } finally {
      clearInterval(backend.cleanupInterval);
      clearInterval(backend.snapshotInterval);
      backend.io.close();
    }
  });
});
