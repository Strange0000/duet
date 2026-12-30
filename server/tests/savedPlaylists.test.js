import { once } from 'node:events';
import { io } from 'socket.io-client';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/index.js';
import { createAccounts } from '../src/services/accounts.js';

// Improvements B: account saved playlists + saved-playlist reuse rules.
const yt = (id, title) => ({ id: `yt-${id}`, youtubeId: id, title, artist: 'Artist', durationSec: 180 });

it('saves and lists account playlists, deduped, rejecting non-reusable tracks', async () => {
  const userId = '815cb6b9-7c61-4f27-b22a-5751c5313323';
  const profiles = new Map();
  const playlists = [];
  const prisma = {
    accountProfile: {
      findUnique: async ({ where }) => profiles.get(where.userId) ?? null,
      upsert: async ({ where, create, update }) => {
        const data = profiles.has(where.userId)
          ? { ...profiles.get(where.userId), ...update } : { ...create };
        profiles.set(where.userId, data);
        return data;
      },
    },
    savedPlaylist: {
      findMany: async ({ where }) => playlists.filter((entry) => entry.userId === where.userId),
      count: async ({ where }) => playlists.filter((entry) => entry.userId === where.userId).length,
      create: async ({ data }) => {
        const entry = {
          id: `pl-${playlists.length + 1}`, ...data,
          createdAt: new Date(), updatedAt: new Date(),
        };
        playlists.push(entry);
        return entry;
      },
    },
  };
  const fetcher = vi.fn(async (_url, options) => (
    options.headers.Authorization === 'Bearer verified-session'
      ? Response.json({ id: userId, email: 'listener@example.test' })
      : new Response(null, { status: 401 })
  ));
  const accounts = createAccounts(prisma, {
    SUPABASE_URL: 'https://accounts.example.test', SUPABASE_ANON_KEY: 'stub',
  }, fetcher);
  const { app, cleanupInterval } = createApp({ accounts });
  const authorized = (req) => req.set('Authorization', 'Bearer verified-session');
  try {
    await request(app).get('/api/account/playlists').expect(401);
    const saved = await authorized(request(app).post('/api/account/playlists')).send({
      name: 'Night drive',
      tracks: [yt('aaaaaaaaaaa', 'Alpha'), yt('aaaaaaaaaaa', 'Alpha again'), yt('bbbbbbbbbbb', 'Beta')],
    }).expect(201);
    expect(saved.body.playlist).toMatchObject({ name: 'Night drive', source: 'account' });
    expect(saved.body.playlist.tracks.map((track) => track.title)).toEqual(['Alpha', 'Beta']);

    const listed = await authorized(request(app).get('/api/account/playlists')).expect(200);
    expect(listed.body.playlists).toHaveLength(1);
    expect(listed.body.playlists[0].tracks).toHaveLength(2);

    // Uploads belong to their room: not reusable, rejected.
    await authorized(request(app).post('/api/account/playlists')).send({
      name: 'Uploads',
      tracks: [{
        id: 'u1', title: 'Mine', artist: 'Me', durationSec: 60,
        uploadId: '123e4567-e89b-12d3-a456-426614174000',
      }],
    }).expect(400);
    await authorized(request(app).post('/api/account/playlists')).send({
      name: '', tracks: [yt('ccccccccccc', 'Gamma')],
    }).expect(400);
  } finally {
    clearInterval(cleanupInterval);
  }
});

it('batch-adds a saved playlist with dedupe and honest guest-add blocking', async () => {
  const backend = createApp({});
  const sockets = [];
  try {
    backend.server.listen(0);
    await once(backend.server, 'listening');
    for (let i = 0; i < 2; i++) {
      const socket = io(`http://127.0.0.1:${backend.server.address().port}`, { transports: ['websocket'] });
      sockets.push(socket);
      await once(socket, 'connect');
    }
    const [host, guest] = sockets;
    const send = (socket, event, data) => socket.timeout(2000).emitWithAck(event, data);
    const alpha = yt('aaaaaaaaaaa', 'Alpha');
    const beta = { id: 'aud-1', audiusId: 'aud1', title: 'Beta', artist: 'Artist', durationSec: 120 };
    const { roomCode } = await send(host, 'room:create', { initialTracks: [alpha] });
    await send(guest, 'room:join', { roomCode });

    // Guest adds on (default): Alpha dedupes, Beta (non-YouTube) adds.
    const added = await send(guest, 'queue:import', { tracks: [alpha, beta] });
    expect(added).toMatchObject({ ok: true, added: 1 });
    expect(added.failures).toEqual([
      { title: 'Alpha', reason: 'Already in the queue.', code: 'ALREADY_IN_QUEUE' },
    ]);

    // Host turns guest adds off: the batch is refused plainly.
    await send(host, 'room:settings', { allowGuestQueue: false });
    const blocked = await send(guest, 'queue:import', { tracks: [yt('ccccccccccc', 'Gamma')] });
    expect(blocked).toMatchObject({ ok: false, code: 'GUEST_QUEUE_DISABLED', added: 0 });

    // The host can still add the same playlist.
    const hostAdded = await send(host, 'queue:import', { tracks: [yt('ccccccccccc', 'Gamma')] });
    expect(hostAdded).toMatchObject({ ok: true, added: 1 });
    expect(backend.store.getRoom(roomCode).queue.map(({ track }) => track.title))
      .toEqual(['Alpha', 'Beta', 'Gamma']);
  } finally {
    sockets.forEach((socket) => socket.disconnect());
    clearInterval(backend.cleanupInterval);
    await new Promise((resolve) => backend.io.close(resolve));
  }
});
