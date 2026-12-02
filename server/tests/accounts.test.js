import { expect, it, vi } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { createApp } from '../src/index.js';
import { createAccounts } from '../src/services/accounts.js';

it('isolates optional profiles by verified identity and validates uploads before storage', async () => {
  const id = '815cb6b9-7c61-4f27-b22a-5751c5313323';
  const profiles = new Map();
  let storageFailure = false;
  const prisma = { accountProfile: {
    findUnique: async ({ where, select }) => fieldsFor(profiles.get(where.userId), select),
    upsert: async ({ where, create, update, select }) => {
      const data = profiles.has(where.userId) ? { ...profiles.get(where.userId), ...update } : { ...create };
      delete data.userId;
      profiles.set(where.userId, data);
      return fieldsFor(data, select);
    },
  } };
  const fetcher = vi.fn(async (url, options) => {
    if (url.endsWith('/auth/v1/user')) {
      return options.headers.Authorization === 'Bearer verified-session'
        ? Response.json({ id, email: 'listener@example.test' })
        : new Response(null, { status: 401 });
    }
    expect(url).toBe(`https://accounts.example.test/storage/v1/object/avatars/${id}/avatar.webp`);
    expect(await sharp(options.body).metadata()).toMatchObject({ format: 'webp', width: 512, height: 512 });
    if (storageFailure) throw new TypeError('storage connection closed');
    return new Response(null, { status: 200 });
  });
  const accounts = createAccounts(prisma, {
    SUPABASE_URL: 'https://accounts.example.test', SUPABASE_ANON_KEY: 'stub', SUPABASE_SERVICE_ROLE_KEY: 'stub-role',
  }, fetcher);
  const { app, cleanupInterval } = createApp({ accounts });
  const authorized = (req) => req.set('Authorization', 'Bearer verified-session');
  try {
    await request(app).get('/api/account/profile').set('Authorization', 'Bearer expired').expect(401);
    await request(app).put('/api/account/avatar').type('image/png').send(Buffer.from('guest upload')).expect(401);
    const form = { name: 'Studio listener', color: 'blue', avatar: 'preset-2' };
    await authorized(request(app).put('/api/account/profile')).send(form).expect(200);
    expect((await authorized(request(app).get('/api/account/profile')).expect(200)).body.profile).toEqual(form);
    expect(await accounts.roomProfile('verified-session')).toEqual(form);
    const edited = { ...form, bio: 'Digging for records.', genres: ['Jazz', 'Soul'] };
    expect((await authorized(request(app).put('/api/account/profile')).send(edited).expect(200)).body.profile).toEqual(edited);
    expect((await authorized(request(app).get('/api/account/profile')).expect(200)).body.profile).toEqual(edited);
    expect(await accounts.roomProfile('verified-session')).toEqual(form);

    const avatarRequest = (path = '/api/account/avatar') => authorized(request(app).put(path))
      .set('Origin', 'https://duet-music-app.pages.dev').type('image/png').expect('Content-Type', /json/)
      .expect('Access-Control-Allow-Origin', 'https://duet-music-app.pages.dev');
    await request(app).options('/api/account/avatar?stage=1')
      .set('Origin', 'https://duet-music-app.pages.dev').set('Access-Control-Request-Method', 'PUT')
      .set('Access-Control-Request-Headers', 'authorization, content-type')
      .expect('Access-Control-Allow-Methods', /PUT/).expect('Access-Control-Allow-Headers', 'authorization, content-type').expect(204);
    await request(app).options('/api/account/avatar').set('Origin', 'https://other.example.test')
      .set('Access-Control-Request-Method', 'PUT').expect(403).expect('Content-Type', /json/);
    await authorized(request(app).put('/api/account/avatar')).type('image/gif')
      .send(Buffer.from('GIF')).expect('Content-Type', /json/).expect(415);
    await avatarRequest().send(Buffer.from('invalid')).expect(400);
    await avatarRequest().send(Buffer.alloc(2 * 1024 * 1024 + 1)).expect(413);
    await authorized(request(app).put('/api/account/avatar')).type('json').send('{').expect('Content-Type', /json/).expect(400);
    const image = (width, height) => sharp({ create: { width, height, channels: 3, background: '#333333' } }).png().toBuffer();
    await avatarRequest().send(await image(3, 5)).expect(400);
    await avatarRequest('/api/account/avatar?stage=1').send(await image(128, 128)).expect(200);
    const square = await image(1600, 1600);
    const result = await avatarRequest().send(square).expect(200);
    expect(result.body.profile.avatar).toMatch(new RegExp(`^upload:${id}:\\d+$`));
    expect(fields(await accounts.roomProfile('verified-session'))).toEqual({ name: form.name, color: form.color });

    profiles.clear();
    const staged = await avatarRequest('/api/account/avatar?stage=1').send(square).expect(200);
    expect(await accounts.roomProfile('verified-session')).toBeNull();
    await authorized(request(app).put('/api/account/profile')).send({
      ...form, avatar: 'upload:00000000-0000-4000-8000-000000000000:123',
    }).expect(400);
    const completed = { ...form, avatar: staged.body.avatar };
    await authorized(request(app).put('/api/account/profile')).send(completed).expect(200);
    storageFailure = true;
    await avatarRequest().send(square).expect(503, { error: 'Couldn’t upload your picture. Try again.' });
    expect(await accounts.roomProfile('verified-session')).toEqual(completed);
  } finally {
    clearInterval(cleanupInterval);
  }
});

const fields = ({ name, color }) => ({ name, color });
const fieldsFor = (data, select) => data ? Object.fromEntries(Object.entries(data).filter(([key]) => select[key])) : null;
