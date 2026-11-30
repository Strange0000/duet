import { expect, it, vi } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { createApp } from '../src/index.js';
import { createAccounts } from '../src/services/accounts.js';

it('isolates optional profiles by verified identity and validates uploads before storage', async () => {
  const id = '815cb6b9-7c61-4f27-b22a-5751c5313323';
  const profiles = new Map();
  const prisma = { accountProfile: {
    findUnique: async ({ where }) => profiles.get(where.userId) ?? null,
    upsert: async ({ where, create, update }) => {
      const data = profiles.has(where.userId) ? { ...profiles.get(where.userId), ...update } : { ...create };
      delete data.userId;
      profiles.set(where.userId, data);
      return data;
    },
  } };
  const fetcher = vi.fn(async (url, options) => {
    if (url.endsWith('/auth/v1/user')) {
      return options.headers.Authorization === 'Bearer verified-session'
        ? Response.json({ id, email: 'listener@example.test' })
        : new Response(null, { status: 401 });
    }
    expect(url).toBe(`https://accounts.example.test/storage/v1/object/avatars/${id}/avatar.webp`);
    expect((await sharp(options.body).metadata()).format).toBe('webp');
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

    await authorized(request(app).put('/api/account/avatar')).type('image/png').send(Buffer.from('invalid')).expect(400);
    await authorized(request(app).put('/api/account/avatar')).type('image/png').send(Buffer.alloc(2 * 1024 * 1024 + 1)).expect(413);
    const image = (width, height) => sharp({ create: { width, height, channels: 3, background: '#333333' } }).png().toBuffer();
    await authorized(request(app).put('/api/account/avatar')).type('image/png').send(await image(3, 5)).expect(400);
    const result = await authorized(request(app).put('/api/account/avatar')).type('image/png').send(await image(4, 4)).expect(200);
    expect(result.body.profile.avatar).toMatch(new RegExp(`^upload:${id}:\\d+$`));
    expect(fields(await accounts.roomProfile('verified-session'))).toEqual({ name: form.name, color: form.color });
    expect(fetcher.mock.calls.filter(([url]) => url.includes('/storage/'))).toHaveLength(1);
  } finally {
    clearInterval(cleanupInterval);
  }
});

const fields = ({ name, color }) => ({ name, color });
