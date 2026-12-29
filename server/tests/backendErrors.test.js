import { describe, expect, it, vi } from 'vitest';
// index.js imports PrismaClient at module load; these tests never touch a
// real database, so stub it (also lets the suite run where the generated
// Prisma client is unavailable).
vi.mock('@prisma/client', () => ({ PrismaClient: class {} }));
import express from 'express';
import request from 'supertest';
import { io as ioc } from 'socket.io-client';
import { createApp } from '../src/index.js';
import { guardSocketHandler } from '../src/sockets/registerSocketHandlers.js';
import { createErrorReports } from '../src/services/errorReports.js';
import { RoomPersistence } from '../src/stores/roomPersistence.js';

describe('socket handler guard', () => {
  it('acks a clear server error instead of hanging on sync throw / async reject', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const acks = [];
      guardSocketHandler('room:create', () => { throw new Error('boom'); })({}, (r) => acks.push(r));
      guardSocketHandler('room:join', async () => { throw Object.assign(new Error('db'), { code: 'P1001' }); })({}, (r) => acks.push(r));
      await vi.waitFor(() => expect(acks).toHaveLength(2));
      for (const ack of acks) {
        expect(ack).toEqual({ ok: false, code: 'SERVER_ERROR', error: 'Something went wrong on the server. Please try again.' });
      }
      expect(log.mock.calls.flat().join(' ')).toContain('P1001');
      expect(log.mock.calls.flat().join(' ')).not.toContain('boom');
    } finally { log.mockRestore(); }
  });

  it('never double-acks and passes successful acks through', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const acks = [];
      guardSocketHandler('x', (_raw, ack) => { ack({ ok: true }); throw new Error('late'); })({}, (r) => acks.push(r));
      guardSocketHandler('y', (_raw, ack) => ack({ ok: true, n: 1 }))({}, (r) => acks.push(r));
      expect(acks).toEqual([{ ok: true }, { ok: true, n: 1 }]);
    } finally { log.mockRestore(); }
  });
});

describe('HTTP error surface', () => {
  it('answers JSON 404 for unknown API routes and 400 for malformed JSON', async () => {
    const backend = createApp();
    try {
      const missing = await request(backend.app).get('/api/does-not-exist');
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({ error: 'Not found.' });
      const bad = await request(backend.app).post('/api/search')
        .set('Content-Type', 'application/json').send('{');
      expect(bad.status).toBe(400);
      expect(bad.body.error).toMatch(/Invalid JSON/);
    } finally {
      clearInterval(backend.cleanupInterval);
      backend.io.close();
    }
  });

  it('error reports: DB failure is a logged 503 without leaking report text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const create = vi.fn(async () => { throw Object.assign(new Error('down'), { code: 'P1001' }); });
      const api = request(express().use(createErrorReports({ errorReport: { create } })));
      const res = await api.post('/').send({ description: 'secret user text' });
      expect(res.status).toBe(503);
      const logged = log.mock.calls.flat().join(' ');
      expect(logged).toContain('save_failed');
      expect(logged).not.toContain('secret user text');
    } finally { log.mockRestore(); }
  });

  it('/ready probe times out fast when Postgres hangs', async () => {
    const persistence = new RoomPersistence({ $queryRaw: () => new Promise(() => {}) });
    const started = Date.now();
    await expect(persistence.isReady(50)).resolves.toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('restore gate (cold start)', () => {
  const mockPersistence = (load) => ({
    load, flush: async () => {}, isReady: async () => true,
    save() {}, savePlayback() {}, remove() {},
  });

  it('health answers while restoring, rooms/sockets gated, then opens', async () => {
    let release;
    const backend = createApp({ persistence: mockPersistence(() => new Promise((r) => { release = () => r([]); })) });
    backend.server.listen(0, '127.0.0.1');
    await new Promise((r) => backend.server.once('listening', r));
    const restoring = backend.restore();
    try {
      const health = await request(backend.app).get('/health');
      expect(health.status).toBe(200);
      expect(health.body.status).toBe('starting');
      expect((await request(backend.app).get('/ready')).status).toBe(503);
      expect((await request(backend.app).get('/api/rooms/live')).status).toBe(503);

      const client = ioc(`http://127.0.0.1:${backend.server.address().port}`,
        { transports: ['websocket'], reconnection: false, forceNew: true });
      const event = await new Promise((resolve) => {
        client.once('connect', () => resolve('connect'));
        client.once('connect_error', () => resolve('connect_error'));
      });
      client.close();
      expect(event).toBe('connect_error');

      release();
      await restoring;
      expect((await request(backend.app).get('/health')).body.status).toBe('ok');
      expect((await request(backend.app).get('/api/rooms/live')).status).toBe(200);
    } finally {
      clearInterval(backend.cleanupInterval);
      clearInterval(backend.snapshotInterval);
      await new Promise((r) => backend.io.close(r));
    }
  });

  it('failed restore keeps the gate closed and reports restoreFailed', async () => {
    const backend = createApp({ persistence: mockPersistence(async () => { throw new Error('db down'); }) });
    try {
      await expect(backend.restore()).rejects.toThrow('db down');
      const health = await request(backend.app).get('/health');
      expect(health.body).toMatchObject({ status: 'starting', restoring: true, restoreFailed: true });
      expect((await request(backend.app).get('/ready')).status).toBe(503);
    } finally {
      clearInterval(backend.cleanupInterval);
      clearInterval(backend.snapshotInterval);
      backend.io.close();
    }
  });
});
