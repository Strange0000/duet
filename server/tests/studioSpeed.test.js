import { it, expect, vi } from 'vitest';
import { createServer } from 'node:http';
import express from 'express';
import request from 'supertest';
import { Server } from 'socket.io';
import { io } from 'socket.io-client';
import { createCommunity } from '../src/services/community.js';
import { createAccounts } from '../src/services/accounts.js';
import { inboxUpdates } from '../src/services/inboxUpdates.js';

it('shares concurrent auth calls only for the same token and verifies later requests again', async () => {
  const fetcher = vi.fn(async () => Response.json({ id: '815cb6b9-7c61-4f27-b22a-5751c5313323' }));
  const accounts = createAccounts({}, { SUPABASE_URL: 'https://example.test', SUPABASE_ANON_KEY: 'test' }, fetcher);
  const results = await Promise.all(Array.from({ length: 4 }, () => accounts.authenticate('one')));
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(results[0].id).toBeTruthy();
  await Promise.all(['one', 'two'].map(token => accounts.authenticate(token)));
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('bounds the first feed response and keeps equal-time rows on the next page', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({
    id: String(1000 - i).padStart(4, '0'), text: 'Test post', createdAt: new Date(1600000000000),
    author: { handle: 'fixture', name: 'Listener' }, photo: null, _count: { likes: 1, comments: 2 },
  }));
  const findMany = vi.fn(async ({ take, where }) => rows.filter(row =>
    !where.OR || row.id < where.OR[1].id.lt).slice(0, take));
  const app = express();
  app.use(createCommunity({ communityPost: { findMany } }));
  const legacy = await request(app).get('/posts').expect(200);
  const first = await request(app).get('/posts?feed=for-you&pageSize=10').expect(200);
  expect(first.body.posts).toHaveLength(10);
  expect(first.body.hasMore).toBe(true);
  expect(findMany.mock.calls[1][0].take).toBe(11);
  expect(first.text.length).toBeLessThan(legacy.text.length / 4);
  console.log('Feed fixture bytes', legacy.text.length, first.text.length);
  const last = first.body.posts.at(-1);
  const next = await request(app).get('/posts').query({ pageSize: 10, before: last.createdAt, beforeId: last.id }).expect(200);
  expect(next.body.posts[0].id).toBe(rows[10].id);
  expect(findMany.mock.calls[2][0].where.hidden).toBe(false);
  await request(app).get('/posts?pageSize=51').expect(400);
});

it('signals a private inbox change to the recipient without sending message data', async () => {
  const app = express();
  const server = createServer(app);
  const sockets = new Server(server);
  const accounts = { authenticate: async token => ({ id: token }) };
  const notify = inboxUpdates(sockets, accounts, { enabled: async () => true });
  const db = {
    accountProfile: { findUnique: async ({ where }) => ({ userId: where.userId || where.handle }) },
    profileFollow: { findUnique: async () => ({ followerId: 'sender' }) },
    communityMessage: { findFirst: async () => null, create: async ({ data }) => ({ ...data, id: 'message' }) },
  };
  app.use(express.json(), createCommunity(db, accounts, undefined, undefined, undefined, undefined, notify));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const clients = ['recipient', 'other'].map(token => io('http://127.0.0.1:' + server.address().port + '/inbox',
    { transports: ['websocket'], forceNew: true, auth: { token } }));
  try {
    await Promise.all(clients.map(socket => new Promise(resolve => socket.once('connect', resolve))));
    const unexpected = vi.fn();
    clients[1].on('changed', unexpected);
    const changed = new Promise(resolve => clients[0].once('changed', (...args) => resolve(args)));
    await request(server).post('/inbox/recipient').set('Authorization','Bearer sender').send({ text: 'Test' }).expect(201);
    expect(await changed).toEqual([]);
    expect(unexpected).not.toHaveBeenCalled();
  } finally {
    clients.forEach(socket => socket.disconnect());
    await new Promise(resolve => sockets.close(resolve));
  }
});
