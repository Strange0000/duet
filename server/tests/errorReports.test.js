import { expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { createErrorReports } from '../src/services/errorReports.js';
import { createAdmin } from '../src/services/admin.js';

it('rejects malformed reports and re-encodes valid screenshots', async () => {
  const create = vi.fn(async () => ({ id: 'example' }));
  const api = request(express().use(createErrorReports({ errorReport: { create } })));
  for (const body of [{}, { description: {} }, { errors: [{ message: 'x'.repeat(65000) }] },
    { screenshot: 'data:image/png;base64,AAAA' }]) await api.post('/').send(body).expect(400);
  expect(create).not.toHaveBeenCalled();
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } }).png().toBuffer();
  const errors = Array.from({ length: 30 }, () => ({ message: '"'.repeat(500), stack: '"'.repeat(1000) }));
  await api.post('/').send({ errors, screenshot: 'data:image/png;base64,' + png.toString('base64') }).expect(201);
  const saved = create.mock.calls[0][0].data;
  expect(JSON.parse(saved.errors)).toEqual(errors);
  expect(saved.screenshot).toMatch(/^data:image\/jpeg;base64,/);
});

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('stores, restricts, audits and resolves reports in Postgres', async () => {
  const { PrismaClient } = await import('@prisma/client');
  const db = new PrismaClient();
  const api = request(express().use('/report', createErrorReports(db)).use(express.json()).use(createAdmin({
    db, adminIds: 'owner', accounts: { authenticate: async id => ({ id, secondFactor: true }) },
  })));
  try {
    const { body: { id } } = await api.post('/report').send({ description: 'Screenshot failed' }).expect(201);
    await api.get('/bugs/' + id).expect(401);
    await api.get('/bugs/' + id).set('Authorization', 'Bearer user').expect(403);
    const owner = 'Bearer owner';
    const list = await api.get('/bugs').set('Authorization', owner).expect(200);
    expect(list.body.rows.find(r => r.id === id)).not.toHaveProperty('screenshot');
    await api.post('/actions').set('Authorization', owner).send({ action: 'resolveBug', target: id, reason: 'Verified fix' }).expect(204);
    const detail = await api.get('/bugs/' + id).set('Authorization', owner).expect(200);
    expect(detail.body.status).toBe('Resolved');
    expect(await db.adminAudit.count({ where: { target: id } })).toBeGreaterThanOrEqual(2);
  } finally { await db.$disconnect(); }
});
