import { expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/index.js';
import { queueAddSchema, createRoomSchema } from '../src/validators/events.js';

it('limits MP3 uploads to hosts and reads to current members of the same room', async () => {
  const { app, store, cleanupInterval, snapshotInterval, io } = createApp();
  try {
    const host = store.createRoom({ name: 'Host' });
    const other = store.createRoom({ name: 'Other' });
    const guest = store.joinRoom({ roomCode: host.room.code });
    const path = '/api/rooms/' + host.room.code + '/audio';
    const bytes = Buffer.concat([Buffer.from([255, 251, 144, 0]), Buffer.alloc(413)]);
    const upload = (who, data) => request(app).post(path).auth(who.sessionToken, { type: 'bearer' })
      .type('audio/mpeg').send(data);
    await upload(guest, bytes).expect(403);
    await upload(host, Buffer.alloc(512)).expect(400);
    const { body } = await upload(host, bytes).expect(201);
    const url = path + '/' + body.id;
    await request(app).get(url).expect(403);
    const range = value => request(app).get(url).auth(host.sessionToken, { type: 'bearer' }).set('Range', value);
    await range('bytes=-10').expect(206).expect('Content-Range', 'bytes 407-416/417').expect('Content-Length', '10');
    await range('bytes=-').expect(416);
    await range('bytes=-0').expect(416);
    await request(app).get(url).auth(other.sessionToken, { type: 'bearer' }).expect(403);
    await request(app).get(url.replace(host.room.code, other.room.code)).auth(other.sessionToken, { type: 'bearer' }).expect(404);
    await request(app).get(url).auth(guest.sessionToken, { type: 'bearer' }).expect('Cache-Control', /no-store/).expect(200);
    const track = { title: 'Test', artist: 'Host', id: 'upload-' + body.id, uploadId: body.id, durationSec: 30 };
    expect(createRoomSchema.safeParse({ initialTracks: [track] }).success).toBe(false);
    expect(store.addToQueue(other.room.code, other.participantId, { track }).code).toBe('INVALID_UPLOAD');
    expect(store.addToQueue(host.room.code, guest.participantId, { track }).code).toBe('INVALID_UPLOAD');
    expect(store.addToQueue(host.room.code, host.participantId, { track }).addedItem.track).toMatchObject(track);
    store.closeRoom(host.room.code);
    await request(app).get(url).auth(guest.sessionToken, { type: 'bearer' }).expect(403);
  } finally {
    clearInterval(cleanupInterval);
    clearInterval(snapshotInterval);
    io.close();
  }
});

it('accepts an Audius ID and rejects mixed providers and arbitrary paths', () => {
  const track = { title: 'Test', artist: 'Artist', id: 'audius-xyz', audiusId: 'xyz', durationSec: 20 };
  expect(queueAddSchema.safeParse({ track }).success).toBe(true);
  expect(queueAddSchema.safeParse({ track: { ...track, youtubeId: 'abcdefghijk' } }).success).toBe(false);
  expect(queueAddSchema.safeParse({ track: { ...track, audiusId: '../abc' } }).success).toBe(false);
});
