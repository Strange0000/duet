import { featureFlags } from '../src/services/featureFlags.js';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createAdmin } from '../src/services/admin.js';

it('rejects guests and ordinary accounts before reading admin data, then audits authorized reads', async () => {
  const findMany = vi.fn().mockResolvedValue([]);
  const create = vi.fn().mockResolvedValue({});
  const app = express();
  app.use('/api/admin', createAdmin({
    db: { adminRole: { findUnique: async () => null }, accountProfile: { findMany }, adminAudit: { create } },
    accounts: { authenticate: async id => ({ id, secondFactor: true }) },
    adminIds: 'owner',
  }));
  const api = request(app);
  await api.get('/api/admin/users').expect(401);
  await api.get('/api/admin/users').set('Authorization', 'Bearer listener').expect(403);
  expect(findMany).not.toHaveBeenCalled();
  const response = await api.get('/api/admin/users?q=music').set('Authorization', 'Bearer owner').expect(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toMatchObject({ rows: [], role: 'Owner' });
  expect(create).toHaveBeenCalledWith({ data: { actorId: 'owner', action: 'Viewed page', target: 'users' } });
});

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('verifies owner email and MFA, enforces team roles and audits reversible moderation', async () => {
  const { PrismaClient } = await import('@prisma/client');
  const { randomUUID } = await import('node:crypto');
  const db = new PrismaClient();
  const id = randomUUID();
  const analyst = randomUUID();
  const email = id + '@example.test';
  const room = { settings: { isPublic: true } };
  const closeRoom = vi.fn();
  const emit = vi.fn();
  const app = express();
  app.use(express.json());
  app.use(createAdmin({
    db, flags: featureFlags(db), ownerEmail: email, store: { listLiveRooms: () => [], getRoom: code => code === 'PUBLIC' ? room : null, closeRoom },
    io: { to: () => ({ emit }) },
    accounts: { authenticate: async token => ({
      id: token === 'staff' ? analyst : id, email: token === 'staff' ? null : email,
      verified: token !== 'unverified', secondFactor: token !== 'password',
    }) },
  }));
  const api = request(app);
  const call = (action, target, token = 'owner') => api.post('/actions').set('Authorization', 'Bearer ' + token)
    .send({ action, target, role: 'Analyst', reason: 'Integration test' });
  try {
    await api.get('/overview').set('Authorization', 'Bearer unverified').expect(403);
    await api.get('/overview').set('Authorization', 'Bearer password').expect(403);
    await db.accountProfile.create({ data: { userId: id, name: 'Test', username: 'dj_' + id.slice(0, 8), handle: id, color: 'blue' } });
    const post = await db.communityPost.create({ data: { authorId: id, text: 'Test' } });
    for (const page of ['users', 'community']) {
      const result = await api.get('/' + page).query({ q: '@DJ_' + id.slice(0, 8) }).set('Authorization', 'Bearer owner').expect(200);
      expect(result.body.rows).toHaveLength(1);
    }
    await call('grant', analyst).expect(204);
    await api.get('/analytics').set('Authorization', 'Bearer staff').expect(200);
    await call('hide', post.id, 'staff').expect(403);
    const change = (key, enabled, token = 'owner') => api.put('/features/' + key)
      .set('Authorization', 'Bearer ' + token).send({ enabled });
    await api.get('/emails').set('Authorization', 'Bearer staff').expect(403);
    await change('offlineEmails', false, 'staff').expect(403);
    const alerts = await api.get('/emails').set('Authorization', 'Bearer owner').expect(200);
    expect(alerts.body.metrics.Configuration).toBe('Incomplete');
    expect(alerts.body.previews[0]).toContain('Join room');
    expect(alerts.body.previews[1]).toContain('Request to join');
    expect(alerts.text).not.toContain(email);
    await change('friends', false, 'staff').expect(403);
    const before = await featureFlags(db).read();
    try {
      for (const key of ['community', 'friends', 'messages', 'dedications', 'offlineEmails']) {
        await change(key, false).expect(204);
        expect(await featureFlags(db).enabled(key)).toBe(false);
        await change(key, true).expect(204);
        expect(await featureFlags(db).enabled(key)).toBe(true);
      }
    } finally {
      for (const key of ['community', 'friends', 'messages', 'dedications', 'offlineEmails']) {
        if (key in before) await change(key, before[key]).expect(204);
        else await db.siteFeature.deleteMany({ where: { key } });
      }
    }
    await call('revoke', analyst).expect(204);
    await api.get('/analytics').set('Authorization', 'Bearer staff').expect(403);
    await call('restrict', id).expect(204);
    expect((await db.accountProfile.findUnique({ where: { userId: id } })).postingRestricted).toBe(true);
    await call('reinstate', id).expect(204);
    const report = await db.adminReport.create({ data: { postId: post.id, reporterId: id, reason: 'Test' } });
    await call('resolve', report.id).expect(204);
    await call('reopen', report.id).expect(204);
    await call('publish', email).expect(204);
    const notice = await db.adminNotice.findFirstOrThrow({ where: { text: email, active: true } });
    await call('withdraw', notice.id).expect(204);
    expect((await db.adminNotice.findUnique({ where: { id: notice.id } })).active).toBe(false);
    await call('close', 'PUBLIC').expect(204);
    expect(closeRoom).toHaveBeenCalledWith('PUBLIC');
    expect(emit).toHaveBeenCalledWith('room:closed', expect.any(Object));
    await call('hide', post.id).expect(204);
    expect((await db.communityPost.findUnique({ where: { id: post.id } })).hidden).toBe(true);
    await call('restore', post.id).expect(204);
    expect((await db.communityPost.findUnique({ where: { id: post.id } })).hidden).toBe(false);
    for (const page of ['overview', 'features', 'rooms', 'analytics', 'users', 'community', 'events', 'reports', 'team', 'music', 'health', 'audit', 'announcements']) {
      await api.get('/' + page).set('Authorization', 'Bearer owner').expect(200);
    }
    expect(await db.adminAudit.count({ where: { actorId: id, target: post.id } })).toBe(2);
  } finally {
    await db.adminReport.deleteMany({ where: { reporterId: id } });
    await db.adminNotice.deleteMany({ where: { text: email } });
    await db.adminRole.deleteMany({ where: { userId: analyst } });
    await db.adminAudit.deleteMany({ where: { actorId: { in: [id, analyst] } } });
    await db.accountProfile.deleteMany({ where: { userId: id } });
    await db.$disconnect();
  }
}, 20000);

it('restricts email and feature changes to owners and enforces disabled API routes', async () => {
  const lookupEmail = vi.fn().mockResolvedValue('listener@example.test');
  let setting;
  const db = {
    adminRole: { findUnique: async () => ({ role: 'Admin' }) },
    accountProfile: { findUnique: async () => ({ userId: 'listener' }) },
    adminAudit: { create: vi.fn() },
    siteFeature: {
      upsert: async ({ create }) => { setting = create; },
      findUnique: async () => setting,
    },
    $transaction: promises => Promise.all(promises),
  };
  const flags = featureFlags(db);
  const app = express();
  app.use(express.json());
  app.get('/live', flags.guard('live'), (_req, res) => res.sendStatus(200));
  app.use('/admin', createAdmin({
    db, flags, adminIds: 'owner', accounts: { authenticate: async id => ({ id, secondFactor: true }), lookupEmail },
  }));
  const api = request(app);
  await api.get('/admin/users/listener/email').set('Authorization', 'Bearer staff').expect(403);
  expect(lookupEmail).not.toHaveBeenCalled();
  await api.get('/admin/users/listener/email').set('Authorization', 'Bearer owner').expect(200, { email: 'listener@example.test' });
  const setLive = (id, enabled) => api.put('/admin/features/live').set('Authorization', 'Bearer ' + id).send({ enabled });
  await setLive('staff', false).expect(403);
  await api.get('/live').expect(200);
  await setLive('owner', false).expect(204);
  await api.get('/live').expect(403);
  await setLive('owner', true).expect(204);
  await api.get('/live').expect(200);
});
