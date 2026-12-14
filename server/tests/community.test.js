import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { createCommunity } from '../src/services/community.js';

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('shares photos and songs and isolates following, mute, and private hosted rooms', async () => {
  const db = new PrismaClient();
  const first = randomUUID();
  const second = randomUUID();
  const handle = 'fan-' + second;
  const author = 'author-' + first;
  const account = (id) => ({ id, email: 'private@example.test' });
  const app = express();
  app.use(express.json());
  app.use('/api/community', createCommunity(db, { authenticate: async (id) => [first, second].includes(id) ? account(id) : null },
    () => [{ roomCode: 'PUB222', roomName: 'Public listening room' }]));
  const api = request(app);
  const base = '/api/community';
  const authenticated = (req, id = second) => req.set('Authorization', 'Bearer ' + id);
  const profile = (name) => base + '/profiles/' + name;
  const follow = (action) => authenticated(api.put(profile(author) + '/follow')).send({ action });
  const patch = await sharp({ create: { width: 256, height: 192, channels: 3, background: '#3d0a1e' } }).png().toBuffer();
  try {
    await db.accountProfile.createMany({ data: [
      { userId: first, name: 'Author', handle: author, color: 'blue', bio: 'Two lines\nof bio', genres: ['Soul'] },
      { userId: second, name: 'Fan', handle, color: 'pink' },
    ] });
    await db.communityHostedRoom.createMany({ data: [
      { code: 'PUB222', hostId: first, name: 'Public' }, { code: 'PRI222', hostId: first, name: 'Private' },
    ] });
    const summary = (await api.get(profile(author)).expect(200)).body.profile;
    expect(summary).toMatchObject({ name: 'Author', bio: 'Two lines\nof bio', genres: ['Soul'], counts: { posts: 0, followers: 0 } });
    expect(summary).not.toHaveProperty('userId');
    expect(summary).not.toHaveProperty('email');
    expect((await api.get(profile(author) + '/rooms').expect(200)).body.rooms).toMatchObject([{ name: 'Public listening room', code: 'PUB222' }]);

    const song = { id: 'song123', title: 'Midnight City', artist: 'M83', youtubeId: 'dX3k_QDnzHE', durationSec: 243 };
    await api.post(base + '/posts').send({ text: 'Guest', song }).expect(401);
    await authenticated(api.post(base + '/posts'), first).field('text', '').attach('photo', Buffer.from('invalid'), 'file.png').expect(400);
    const caption = 'Photo\r\n'.padEnd(501, 'x');
    const photoPost = await authenticated(api.post(base + '/posts'), first).field('text', caption).attach('photo', patch, 'phone.jpg.png').expect(201);
    expect(photoPost.body.post).toMatchObject({ text: caption.replace('\r\n', '\n'), hasPhoto: true, author: { bio: 'Two lines\nof bio' } });
    await authenticated(api.post(base + '/posts'), first).field('text', 'x'.repeat(501)).attach('photo', patch, 'phone.png').expect(400);
    const published = (await authenticated(api.post(base + '/posts'), first)
      .field('text', 'Record of the night').field('song', JSON.stringify(song)).attach('photo', patch, 'cover.png').expect(201)).body.post;
    expect(published).toMatchObject({ text: 'Record of the night', song, hasPhoto: true });
    const post = base + '/posts/' + published.id;
    await api.get(post + '/photo').expect('Content-Type', 'image/webp').expect(200);

    expect((await follow('follow').expect(200)).body).toEqual({ following: true, muted: false });
    await follow('follow').expect(200);
    expect((await api.get(profile(author) + '/followers').expect(200)).body.profiles.map((entry) => entry.handle)).toEqual([handle]);
    expect((await authenticated(api.get(base + '/posts?feed=following')).expect(200)).body.posts.map((entry) => entry.id)).toContain(published.id);
    await follow('mute').expect(200, { following: true, muted: true });
    expect((await authenticated(api.get(base + '/posts')).expect(200)).body.posts.map((entry) => entry.id)).not.toContain(published.id);
    await follow('unmute').expect(200, { following: true, muted: false });
    await follow('unfollow').expect(200, { following: false, muted: false });
    expect((await api.get(profile(author) + '/followers').expect(200)).body.profiles).toEqual([]);

    await authenticated(api.put(post + '/like')).send({ liked: true }).expect(200);
    const liked = (await authenticated(api.put(post + '/like')).send({ liked: true }).expect(200)).body.post;
    expect(liked).toMatchObject({ liked: true, likeCount: 1 });
    await authenticated(api.post(post + '/comments')).send({ text: 'Good choice.' }).expect(201);
    expect((await api.get(post + '/comments').expect(200)).body.comments[0]).toMatchObject({ text: 'Good choice.', author: { handle } });
    await authenticated(api.delete(post)).expect(404);
    await authenticated(api.delete(post), first).expect(204);
    await api.get(post + '/photo').expect(404);
  } finally {
    await db.accountProfile.deleteMany({ where: { userId: { in: [first, second] } } });
    await db.$disconnect();
  }
});

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('keeps messages private and shows only the recipient’s activity', async () => {
  const db = new PrismaClient();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const [author, fan, stranger] = ids;
  const handles = ids.map((id) => 'inbox-' + id);
  const [authorHandle, fanHandle] = handles;
  const app = express();
  app.use(express.json());
  app.use('/api/community', createCommunity(db, { authenticate: async (id) => ids.includes(id) ? { id } : null }, undefined,
    (code, token) => code === 'PRI222' && token === 'a'.repeat(48)));
  const api = request(app);
  const route = '/api/community';
  const withUser = (req, id) => req.set('Authorization', 'Bearer ' + id);
  try {
    await db.accountProfile.createMany({ data: ids.map((userId, i) => ({
      userId, handle: handles[i], color: 'blue', name: ['Author', 'Fan', 'Stranger'][i],
    })) });
    await api.get(route + '/inbox').expect(401);
    await api.get(route + '/activity').expect(401);
    const toAuthor = route + '/inbox/' + authorHandle;
    await withUser(api.post(toAuthor), fan).send({ text: 'Hello' }).expect(403);
    await withUser(api.put(route + '/profiles/' + authorHandle + '/follow'), fan).send({ action: 'follow' }).expect(200);
    const sent = (await withUser(api.post(toAuthor), fan).send({ text: 'Hello' }).expect(201)).body.message;
    expect(sent).toMatchObject({ mine: true, text: 'Hello', readAt: null });
    expect(sent).not.toHaveProperty('senderId');
    const reply = route + '/inbox/' + fanHandle;
    const inbox = (await withUser(api.get(route + '/inbox'), author).expect(200)).body.threads;
    expect(inbox).toMatchObject([{ peer: { handle: fanHandle }, unread: true, last: { text: 'Hello', mine: false } }]);
    expect((await withUser(api.get(reply), stranger).expect(200)).body).toMatchObject({ canSend: false, messages: [] });
    await withUser(api.put(reply + '/read'), stranger).send({ through: sent.id }).expect(404);
    await withUser(api.put(reply + '/read'), author).send({ through: sent.id }).expect(204);
    const afterRead = (await withUser(api.get(route + '/inbox'), author).expect(200)).body.threads[0];
    expect(afterRead.unread).toBe(false);
    expect(afterRead.last.readAt).toBeTruthy();
    await withUser(api.post(reply), author).send({ text: 'Welcome' }).expect(201);
    expect((await withUser(api.get(toAuthor), fan).expect(200)).body.messages.map((message) => message.text)).toEqual(['Hello', 'Welcome']);

    const post = await db.communityPost.create({ data: { authorId: author, text: 'Record pick' } });
    await withUser(api.put(route + '/posts/' + post.id + '/like'), fan).send({ liked: true }).expect(200);
    await withUser(api.post(route + '/posts/' + post.id + '/comments'), fan).send({ text: 'Great record' }).expect(201);
    const invite = { recipient: authorHandle, roomCode: 'PRI222', sessionToken: 'a'.repeat(48) };
    const sendInvite = (id, body) => withUser(api.post(route + '/room-invites'), id).send(body);
    await sendInvite(fan, { ...invite, sessionToken: 'b'.repeat(48) }).expect(403);
    await sendInvite(stranger, invite).expect(403);
    await sendInvite(fan, invite).expect(204);
    await sendInvite(fan, invite).expect(204);
    expect((await withUser(api.get(route + '/activity'), fan)).body.entries.some(entry => entry.type === 'roomInvite')).toBe(false);
    const receipt = await withUser(api.post(route + '/room-invites?receipt=1'), fan).send(invite).expect(200);
    expect(receipt.body.sent).toBe(false);
    const act = (await withUser(api.get(route + '/activity'), author).expect(200)).body.entries;
    expect(act.map(({ type }) => type).sort()).toEqual(['comment', 'follow', 'like', 'roomInvite']);
    expect(act.every(({ actor, unread }) => actor.handle === fanHandle && unread)).toBe(true);
    expect((await withUser(api.get(route + '/activity'), stranger).expect(200)).body.entries).toEqual([]);
    await withUser(api.put(route + '/activity/read'), author).send({ through: act[0].createdAt }).expect(204);
    expect((await withUser(api.get(route + '/activity'), author).expect(200)).body.entries.every((entry) => !entry.unread)).toBe(true);
    await withUser(api.delete(route + '/activity'), author).send({ through: act[0].createdAt }).expect(204);
    expect((await withUser(api.get(route + '/activity'), author)).body.entries).toEqual([]);
    await withUser(api.post(route + '/posts/' + post.id + '/comments'), fan).send({ text: 'Another record' }).expect(201);
    expect((await withUser(api.get(route + '/activity'), author)).body.entries.map(entry => entry.text)).toEqual(['Another record']);
    await sendInvite(fan, invite).expect(204);
    const repeated = (await withUser(api.get(route + '/activity'), author)).body.entries.filter(entry => entry.type === 'roomInvite');
    expect(repeated).toMatchObject([{ roomCode: 'PRI222', unread: true }]);
    expect(Date.parse(repeated[0].createdAt)).toBeGreaterThan(Date.parse(act[0].createdAt));
    const queued = await db.offlineEmail.findMany({ where: { recipientId: author, kind: 'invite' } });
    expect(queued.filter(item => item.actorId === fan && +item.eventAt === Date.parse(repeated[0].createdAt))).toHaveLength(1);
  } finally {
    await db.accountProfile.deleteMany({ where: { userId: { in: ids } } });
    await db.$disconnect();
  }
});

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('publishes playable videos and keeps saved posts private to their owner', async () => {
  const db = new PrismaClient();
  const ids = [randomUUID(), randomUUID()];
  const app = express();
  app.use(express.json());
  app.use('/api/community', createCommunity(db, { authenticate: async id => ids.includes(id) ? { id } : null }));
  const api = request(app);
  const auth = (req, i = 0) => req.set('Authorization', 'Bearer ' + ids[i]);
  try {
    await db.accountProfile.createMany({ data: ids.map(userId => ({ userId, handle: userId, name: 'Listener', color: 'blue', bio: 'My bio' })) });
    const clip = await readFile(new URL('../../public/home/listening-film.mp4', import.meta.url));
    await auth(api.post('/api/community/posts')).field('text', '').attach('video', Buffer.from('invalid'), 'bad.mp4').expect(400);
    const result = await auth(api.post('/api/community/posts')).field('text', 'A clip\r\n'.padEnd(501, 'v')).attach('video', clip, 'session.mp4').expect(201);
    expect(result.body.post).toMatchObject({ hasVideo: true, hasPhoto: false, saved: false, text: 'A clip\n'.padEnd(500, 'v'), author: { bio: 'My bio' } });
    const post = '/api/community/posts/' + result.body.post.id;
    await api.get(post + '/photo').set('Range', 'bytes=0-63').expect(206).expect('Content-Type', 'video/mp4')
      .expect('Content-Range', 'bytes 0-63/' + clip.length).expect('Content-Length', '64');
    await api.get('/api/community/saved').expect(401);
    for (let attempt = 0; attempt < 2; attempt++) await auth(api.put(post + '/save'), 1).send({ saved: true }).expect(200);
    expect((await auth(api.get('/api/community/saved'), 1)).body.posts.map(p => p.id)).toEqual([result.body.post.id]);
    expect((await auth(api.get('/api/community/saved?userId=' + ids[1]))).body.posts).toEqual([]);
    await auth(api.put(post + '/save'), 1).send({ saved: false }).expect(200);
    expect((await auth(api.get('/api/community/saved'), 1)).body.posts).toEqual([]);
    const posts = Array.from({ length: 25 }, () => ({ id: randomUUID(), authorId: ids[0], text: 'Saved track' }));
    await db.communityPost.createMany({ data: posts });
    await db.communitySave.createMany({ data: posts.map(({ id }) => ({ userId: ids[1], postId: id })) });
    const first = (await auth(api.get('/api/community/saved'), 1).expect(200)).body;
    expect(first.posts).toHaveLength(24);
    const second = (await auth(api.get('/api/community/saved').query(first.next), 1).expect(200)).body;
    expect(second.next).toBeNull();
    expect(new Set([...first.posts, ...second.posts].map(p => p.id)).size).toBe(25);
  } finally {
    await db.accountProfile.deleteMany({ where: { userId: { in: ids } } });
    await db.$disconnect();
  }
});
import { compareTaste } from '../src/services/musicFriends.js';

it('compares only available categories and balances a unique shared mix', () => {
  const profile = (...titles) => ({ genres: [], posts: titles.map(title => ({ song: { title, artist: 'M83', youtubeId: 'dX3k_QDnzHE' } })) });
  expect(compareTaste(profile(), profile('A')).score).toBeNull();
  const result = compareTaste(profile('A', 'A', 'B'), profile('a', 'C'));
  expect(result.score).toBe(67);
  expect(result.mix.map(song => song.title)).toEqual(['A', 'B', 'C']);
});

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('limits activity to opted-in mutuals and keeps scheduled songs private until delivery', async () => {
  const db = new PrismaClient();
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
  const member = { connected: true, socketId: 'one' };
  const room = { settings: { isPublic: true }, participants: new Map([[1, member]]), playback: { playbackState: 'playing' } };
  const store = { getParticipantBySessionToken: () => member, getRoom: () => room };
  const app = express();
  app.use(express.json());
  app.use(createCommunity(db, { authenticate: async id => ({ id }) }, () => room.settings.isPublic ? [{ roomCode: 'ABC234' }] : [], undefined, undefined, store));
  const api = request(app);
  const as = (req, id = a) => req.set('Authorization', 'Bearer ' + id);
  const list = async () => (await as(api.get('/friends'), b).expect(200)).body.friends;
  const payload = { recipient: b, note: 'At the bridge', startSec: 10,
    song: { id: 'song123', title: 'Midnight City', artist: 'M83', youtubeId: 'dX3k_QDnzHE', durationSec: 243 } };
  try {
    await db.accountProfile.createMany({ data: [a,b,c].map(userId => ({ userId, handle: userId, name: 'Listener', color: 'blue', genres: ['Soul'] })) });
    await as(api.post('/dedications')).send(payload).expect(403);
    for (const [from,to] of [[a,b],[b,a]]) await as(api.put('/profiles/' + to + '/follow'), from).send({ action: 'follow' }).expect(200);
    expect((await list())[0].room).toBeNull();
    await as(api.post('/presence')).send({ roomCode: 'ABC234', sessionToken: randomUUID(), enabled: true }).expect(200);
    expect((await list())[0].room.playing).toBe(true);
    room.settings.isPublic = false;
    expect((await list())[0].room).toBeNull();
    member.socketId = 'two';
    room.settings.isPublic = true;
    expect((await list())[0].room).toBeNull();
    expect((await as(api.get('/taste/' + b)).expect(200)).body.score).toBe(100);
    const { id } = (await as(api.post('/dedications')).send({ ...payload, deliverAt: new Date(Date.now()+60000).toISOString() }).expect(201)).body;
    const save = user => as(api.put('/dedications/' + id), user).send({ saved: true });
    await save(b).expect(404);
    expect((await as(api.get('/dedications'), b)).body.items).toHaveLength(0);
    expect((await as(api.get('/activity'), b)).body.entries.some(item => item.id === id)).toBe(false);
    await db.songDedication.update({ where: { id }, data: { deliverAt: new Date() } });
    await save(c).expect(404);
    await save(b).expect(204);
    expect((await as(api.get('/dedications?view=saved'), b)).body.items[0].note).toBe(payload.note);
    expect((await as(api.get('/activity'), b)).body.entries.some(item => item.id === id)).toBe(true);
    await as(api.put('/profiles/' + a + '/follow'), b).send({ action: 'mute' }).expect(200);
    expect(await list()).toEqual([]);
  } finally {
    await db.accountProfile.deleteMany({ where: { userId: { in: [a,b,c] } } });
    await db.$disconnect();
  }
});
