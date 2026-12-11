import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { sendOfflineEmails } from '../src/services/offlineEmail.js';

const now = new Date('2026-12-11T12:00:00Z');
function fixture({ active = false, enabled = true, email = 'listener@example.test', status = 200, claimed = true } = {}) {
  const row = { id: 42n, attempts: 0, kind: 'message', recipientId: 'listener', eventAt: now };
  const db = {
    offlineEmail: { deleteMany: vi.fn(), findMany: async () => [row], updateMany: async () => ({ count: +claimed }) },
    siteFeature: { findMany: async () => [] },
    accountProfile: { findUnique: async () => ({ emailAlerts: enabled, lastActiveAt: active ? now : null }) },
  };
  const directory = { lookupEmail: vi.fn(async () => email) };
  const fetcher = vi.fn(async () => ({ ok: status === 200 }));
  const config = { CLIENT_ORIGIN: 'https://duet.example', SUPABASE_SERVICE_ROLE_KEY: 'fixture', RESEND_API_KEY: 'fixture', DUET_EMAIL_FROM: 'duet@example.test' };
  return { db, directory, fetcher, config, run: () => sendOfflineEmails(db, directory, config, fetcher, now) };
}
describe('offline delivery', () => {
  it('sends one private notification with a stable retry key to the verified recipient', async () => {
    const { run, directory, fetcher, db } = fixture();
    await run();
    expect(directory.lookupEmail).toHaveBeenCalledWith('listener', { verifiedOnly: true });
    const request = fetcher.mock.calls[0][1];
    expect(request.headers['Idempotency-Key']).toBe('duet-offline-42');
    expect(JSON.parse(request.body)).toMatchObject({ to: ['listener@example.test'], subject: 'You have a new direct message.' });
    expect(db.offlineEmail.deleteMany).toHaveBeenCalledWith({ where: { id: 42n } });
  });
  it('routes a verified offline notification through the authorized Gmail mailbox', async () => {
    const { run, fetcher, config } = fixture();
    Object.assign(config, { DUET_EMAIL_PROVIDER: 'gmail', GMAIL_CLIENT_ID: 'client', GMAIL_CLIENT_SECRET: 'secret', GMAIL_REFRESH_TOKEN: 'token', RESEND_API_KEY: '' });
    fetcher.mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'access' }) });
    await run();
    expect(fetcher).toHaveBeenCalledTimes(2);
    const [url, request] = fetcher.mock.calls[1];
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    expect(request.headers.Authorization).toBe('Bearer access');
    const message = Buffer.from(JSON.parse(request.body).raw, 'base64url').toString();
    expect(message).toContain('From: Duet <duet@example.test>\r\nTo: listener@example.test');
    expect(message).toContain('Subject: You have a new direct message.');
  });
  it.each([{ active: true }, { enabled: false }, { claimed: false }, { email: null }])('suppresses ineligible delivery %o', async options => {
    const { run, fetcher } = fixture(options);
    await run();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('retains a failed email for retry', async () => {
    const { run, db } = fixture({ status: 429 });
    await run();
    expect(db.offlineEmail.deleteMany).not.toHaveBeenCalledWith({ where: { id: 42n } });
  });
});

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('queues committed offline messages and suppresses active and opted-out recipients', async () => {
  const db = new PrismaClient();
  const [senderId, recipientId] = [randomUUID(), randomUUID()];
  const createMessage = () => db.communityMessage.create({ data: { senderId, recipientId, text: 'private' } });
  try {
    await db.accountProfile.createMany({ data: [senderId, recipientId].map(userId => ({
      userId, name: 'Test', color: 'plum', handle: userId,
    })) });
    await createMessage();
    await db.accountProfile.update({ where: { userId: recipientId }, data: { lastActiveAt: new Date() } });
    await createMessage();
    await db.accountProfile.update({ where: { userId: recipientId }, data: { lastActiveAt: null, emailAlerts: false } });
    await createMessage();
    expect(await db.offlineEmail.findMany({ where: { recipientId }, select: { kind: true } })).toEqual([{ kind: 'message' }]);
  } finally {
    await db.accountProfile.deleteMany({ where: { userId: { in: [senderId, recipientId] } } });
    await db.$disconnect();
  }
});
