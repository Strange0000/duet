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
