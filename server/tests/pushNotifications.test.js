import { generateKeyPairSync, verify } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import {
  createFcmSender,
  createPushNotifications,
  parseServiceAccount,
  pushEventData,
  serviceAccountJwt,
} from '../src/services/pushNotifications.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccount = {
  project_id: 'duet-test-project',
  client_email: 'firebase-adminsdk@duet-test-project.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  token_uri: 'https://oauth2.googleapis.com/token',
};
const config = { FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(serviceAccount) };
const quiet = { warn: vi.fn() };

function mockFetcher(sendResponse) {
  return vi.fn(async (url) => {
    if (String(url).includes('oauth2.googleapis.com')) {
      return { ok: true, status: 200, json: async () => ({ access_token: 'ya29.test', expires_in: 3600 }) };
    }
    return sendResponse;
  });
}

describe('FCM sender', () => {
  it('parses the service account and rejects junk', () => {
    expect(parseServiceAccount(config.FIREBASE_SERVICE_ACCOUNT_JSON)?.projectId).toBe('duet-test-project');
    expect(parseServiceAccount('')).toBeNull();
    expect(parseServiceAccount('not json')).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ project_id: 'x' }))).toBeNull();
    // Render env values often carry literal \n in the PEM.
    const escaped = JSON.stringify({ ...serviceAccount, private_key: serviceAccount.private_key.replace(/\n/g, '\\n') });
    expect(parseServiceAccount(escaped)?.privateKey).toContain('\n');
  });

  it('signs a verifiable RS256 service-account JWT', () => {
    const account = parseServiceAccount(config.FIREBASE_SERVICE_ACCOUNT_JSON);
    const jwt = serviceAccountJwt(account, 1_700_000_000_000);
    const [header, claims, signature] = jwt.split('.');
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    const parsed = JSON.parse(Buffer.from(claims, 'base64url').toString());
    expect(parsed.iss).toBe(serviceAccount.client_email);
    expect(parsed.scope).toContain('firebase.messaging');
    expect(parsed.exp - parsed.iat).toBe(3600);
    expect(verify('RSA-SHA256', Buffer.from(`${header}.${claims}`), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
  });

  it('no-ops with one log line when env is missing', async () => {
    const logger = { warn: vi.fn() };
    const sender = createFcmSender({ config: {}, fetcher: vi.fn(), logger });
    expect(sender.configured).toBe(false);
    expect(await sender.sendToDevice('fid-1', { type: 'message' })).toEqual({ ok: false, skipped: true });
    expect(await sender.sendToDevice('fid-1', { type: 'message' })).toEqual({ ok: false, skipped: true });
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('exchanges the JWT once, caches the token, sends data-only HIGH priority to the FID', async () => {
    const fetcher = mockFetcher({ ok: true, status: 200, json: async () => ({ name: 'projects/x/messages/1' }) });
    const sender = createFcmSender({ config, fetcher, logger: quiet });
    const data = pushEventData('message', { name: 'Sana', handle: 'sana', text: 'hi', messageId: 'd1' });
    expect(await sender.sendToDevice('fid-abc', data)).toEqual({ ok: true });
    expect(await sender.sendToDevice('fid-abc', data)).toEqual({ ok: true });
    const tokenCalls = fetcher.mock.calls.filter(([url]) => String(url).includes('oauth2'));
    const sendCalls = fetcher.mock.calls.filter(([url]) => String(url).includes('fcm.googleapis.com'));
    expect(tokenCalls).toHaveLength(1);
    expect(sendCalls).toHaveLength(2);
    expect(sendCalls[0][0]).toBe('https://fcm.googleapis.com/v1/projects/duet-test-project/messages:send');
    expect(sendCalls[0][1].headers.Authorization).toBe('Bearer ya29.test');
    const body = JSON.parse(sendCalls[0][1].body);
    expect(body.message.fid).toBe('fid-abc');
    expect(body.message.notification).toBeUndefined();
    expect(body.message.android.priority).toBe('HIGH');
    expect(body.message.data.notificationKey).toBe('dm:sana:d1');
    expect(Object.values(body.message.data).every((v) => typeof v === 'string')).toBe(true);
  });

  it('reports UNREGISTERED / 404 as invalid for pruning, other errors not', async () => {
    const unregistered = createFcmSender({
      config, logger: quiet,
      fetcher: mockFetcher({
        ok: false, status: 404,
        json: async () => ({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }),
      }),
    });
    expect(await unregistered.sendToDevice('fid-gone', {})).toEqual({ ok: false, invalid: true });

    const quota = createFcmSender({
      config, logger: quiet,
      fetcher: mockFetcher({
        ok: false, status: 429,
        json: async () => ({ error: { status: 'RESOURCE_EXHAUSTED', details: [{ errorCode: 'QUOTA_EXCEEDED' }] } }),
      }),
    });
    expect(await quota.sendToDevice('fid-ok', {})).toEqual({ ok: false, invalid: false });
  });

  it('never throws on network failure', async () => {
    const sender = createFcmSender({
      config, logger: quiet,
      fetcher: vi.fn(async () => { throw new Error('offline'); }),
    });
    expect(await sender.sendToDevice('fid-1', {})).toEqual({ ok: false, invalid: false });
  });
});

describe('push event payloads mirror the JS notification builders', () => {
  it('keys match androidNotifications.js dedupe scheme', () => {
    expect(pushEventData('follow', { actorName: 'Sana', handle: 'sana' }).notificationKey).toBe('social:follow-sana');
    expect(pushEventData('like', { actorName: 'Rohan', handle: 'rohan', postId: 'p1' }).notificationKey).toBe('social:like-p1-rohan');
    expect(pushEventData('comment', { actorName: 'Rohan', handle: 'rohan', postId: 'p1', entryId: 'c1', text: 'nice' }).notificationKey).toBe('social:c1');
    expect(pushEventData('roomInvite', { actorName: 'Sana', handle: 'sana', roomCode: 'MQ2Y4Q' }).notificationKey).toBe('event:invite-MQ2Y4Q-sana');
    expect(pushEventData('event', { eventId: 'MQ2Y4Q', title: 'Party' }).notificationKey).toBe('event:MQ2Y4Q');
    expect(pushEventData('join', { name: 'Meera', requestId: 'r1', roomCode: 'MQ2Y4Q' }).notificationKey).toBe('join:r1');
  });

  it('channels, toggles and routes are correct per kind', () => {
    const dm = pushEventData('message', { name: 'Sana', handle: 'sana', text: 'hi', messageId: 'd1' });
    expect(dm).toMatchObject({ channel: 'duet_messages_v2', toggle: 'messages', route: '/messages?to=sana' });
    expect(pushEventData('follow', { handle: 'sana' })).toMatchObject({ channel: 'duet_social_v2', toggle: 'followers', route: '/profile/sana' });
    expect(pushEventData('roomInvite', { handle: 'sana', roomCode: 'MQ2Y4Q' })).toMatchObject({ channel: 'duet_events_v2', toggle: 'invites', route: '/room/MQ2Y4Q' });
    expect(pushEventData('join', { requestId: 'r1', roomCode: 'MQ2Y4Q' })).toMatchObject({ channel: 'duet_join_requests_v2', toggle: 'join', route: '/room/MQ2Y4Q' });
    expect(pushEventData('nope', {})).toBeNull();
  });
});

function mockPrisma() {
  const devices = [];
  return {
    devices,
    accountProfile: {
      findUnique: vi.fn(async ({ where }) => (where.userId === 'user-1' ? { userId: 'user-1' } : null)),
    },
    pushDevice: {
      upsert: vi.fn(async ({ where, create, update }) => {
        const existing = devices.find((d) => d.token === where.token);
        if (existing) Object.assign(existing, update);
        else devices.push({ id: `dev-${devices.length + 1}`, lastSeenAt: new Date(), ...create });
        return existing ?? devices.at(-1);
      }),
      findMany: vi.fn(async ({ where, skip = 0, take }) => {
        const rows = devices.filter((d) => !where?.userId || d.userId === where.userId);
        return take ? rows.slice(skip, skip + take) : rows.slice(skip);
      }),
      deleteMany: vi.fn(async ({ where }) => {
        const before = devices.length;
        for (let i = devices.length - 1; i >= 0; i -= 1) {
          const d = devices[i];
          const match = (where.id?.in ? where.id.in.includes(d.id) : !where.id || d.id === where.id)
            && (!where.token || d.token === where.token)
            && (!where.userId || d.userId === where.userId);
          if (match) devices.splice(i, 1);
        }
        return { count: before - devices.length };
      }),
    },
    communityHostedRoom: {
      findUnique: vi.fn(async ({ where }) => (where.code === 'MQ2Y4Q' ? { hostId: 'user-1' } : null)),
    },
  };
}

describe('push device registry + fan-out', () => {
  function setup(sender) {
    const prisma = mockPrisma();
    const accounts = { authenticate: async (token) => (token === 'good-token' ? { id: 'user-1' } : null) };
    const push = createPushNotifications({ prisma, accounts, config: {}, sender });
    const app = express();
    app.use(express.json());
    app.use('/api/push', push.router);
    return { prisma, push, api: request(app) };
  }
  const auth = (req) => req.set('Authorization', 'Bearer good-token');

  it('requires auth and validates the identifier', async () => {
    const { api } = setup({ configured: false, sendToDevice: vi.fn() });
    await api.post('/api/push/register').send({ token: 'fid-valid-123' }).expect(401);
    await auth(api.post('/api/push/register')).send({ token: 'bad token!' }).expect(400);
    await auth(api.post('/api/push/register')).send({ token: 'short' }).expect(400);
    await auth(api.post('/api/push/register')).send({ token: 'fid-valid-123', platform: 'ios' }).expect(400);
  });

  it('registers, re-registers idempotently, and unregisters only its own device', async () => {
    const { api, prisma } = setup({ configured: true, sendToDevice: vi.fn() });
    const res = await auth(api.post('/api/push/register')).send({ token: 'fid-valid-123' }).expect(200);
    expect(res.body).toEqual({ ok: true, pushConfigured: true });
    await auth(api.post('/api/push/register')).send({ token: 'fid-valid-123' }).expect(200);
    expect(prisma.devices).toHaveLength(1);
    await auth(api.delete('/api/push/register')).send({ token: 'fid-valid-123' }).expect(204);
    expect(prisma.devices).toHaveLength(0);
  });

  it('notifyEvent sends to every device and prunes UNREGISTERED ones', async () => {
    const sender = {
      configured: true,
      sendToDevice: vi.fn(async (token) => (token === 'fid-gone-123'
        ? { ok: false, invalid: true } : { ok: true })),
    };
    const { api, prisma, push } = setup(sender);
    await auth(api.post('/api/push/register')).send({ token: 'fid-live-123' }).expect(200);
    await auth(api.post('/api/push/register')).send({ token: 'fid-gone-123' }).expect(200);
    const result = await push.notifyEvent('user-1', 'follow', { actorName: 'Sana', handle: 'sana' });
    expect(result.sent).toBe(1);
    expect(sender.sendToDevice).toHaveBeenCalledTimes(2);
    expect(prisma.devices.map((d) => d.token)).toEqual(['fid-live-123']);
  });

  it('notifyEvent is a safe no-op when FCM is unconfigured', async () => {
    const sender = { configured: false, sendToDevice: vi.fn(async () => ({ ok: false, skipped: true })) };
    const { push } = setup(sender);
    expect(await push.notifyEvent('user-1', 'message', { handle: 'sana', messageId: 'd1' }))
      .toEqual({ sent: 0, skipped: true });
    expect(await push.notifyEvent(null, 'message', {})).toEqual({ sent: 0 });
  });

  it('join requests push the signed-in host only', async () => {
    const sender = { configured: true, sendToDevice: vi.fn(async () => ({ ok: true })) };
    const { api, push } = setup(sender);
    await auth(api.post('/api/push/register')).send({ token: 'fid-host-123' }).expect(200);
    const sent = await push.notifyJoinRequest({
      roomCode: 'MQ2Y4Q', request: { id: 'r1', name: 'Meera' }, listening: 3,
    });
    expect(sent.sent).toBe(1);
    expect(sender.sendToDevice.mock.calls[0][1]).toMatchObject({
      type: 'join', notificationKey: 'join:r1', route: '/room/MQ2Y4Q',
    });
    expect(await push.notifyJoinRequest({ roomCode: 'ZZZZZZ', request: { id: 'r2' } })).toEqual({ sent: 0 });
  });
});
