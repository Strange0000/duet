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
  return { row, db, directory, fetcher, config, run: () => sendOfflineEmails(db, directory, config, fetcher, now) };
}
describe('offline delivery', () => {
  it('sends one private notification with a stable retry key to the verified recipient', async () => {
    const { run, directory, fetcher, db } = fixture();
    await run();
    expect(directory.lookupEmail).toHaveBeenCalledWith('listener', { verifiedOnly: true });
    const request = fetcher.mock.calls[0][1];
    expect(request.headers['Idempotency-Key']).toBe('duet-offline-42');
    expect(JSON.parse(request.body)).toMatchObject({
      from: 'Duet <duet@example.test>', reply_to: 'duet@example.test',
      to: ['listener@example.test'], subject: 'New direct message on Duet',
    });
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
    expect(message).toContain('From: Duet <duet@example.test>\r\nReply-To: Duet <duet@example.test>\r\nTo: listener@example.test');
    expect(message).toContain('Message-ID: <duet-42@example.test>');
    expect(message).toContain('List-Unsubscribe: <https://duet.example/settings>');
    expect(message).toContain('multipart/alternative');
    const parts = message.split('--duet_42').slice(1, 3).map(part =>
      Buffer.from(part.split('\r\n\r\n')[1], 'base64').toString());
    expect(parts[0]).toContain('https://duet.example/messages');
    expect(parts[1]).toContain('href="https://duet.example/messages"');
    expect(message).toContain('Subject: New direct message on Duet');
  });
  it.each([[false, 'Join room'], [true, 'Request to join']])('links directly to the invited room with approval=%s', async (requireApproval, label) => {
    const { row, db, fetcher, run } = fixture();
    Object.assign(row, { kind: 'invite', roomCode: 'TEST22' });
    db.room = { findUnique: async () => ({ settings: { requireApproval } }) };
    await run();
    const { html, text } = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(html).toContain('href="https://duet.example/room/TEST22"');
    expect(html).toContain('>' + label + '</a>');
    expect(text).toContain(label + ': https://duet.example/room/TEST22');
    expect(html).toContain('href="https://duet.example/settings"');
  });
  it.each([['invite', '/room/TEST22'], ['message', '/messages'], ['announcement', '/notifications']])(
    'uses the current Pages domain for %s even with Netlify first', async (kind, path) => {
      const { config, row, db, run, fetcher } = fixture();
      config.CLIENT_ORIGIN = 'https://duet-music.netlify.app/,https://duet-music-app.pages.dev';
      Object.assign(row, { kind, roomCode: 'TEST22' });
      db.adminNotice = { findFirst: async () => ({ id: 1 }) };
      db.room = { findUnique: async () => ({ settings: { requireApproval: true } }) };
      await run();
      const { html, text } = JSON.parse(fetcher.mock.calls[0][1].body);
      for (const body of [html, text]) {
        expect(body).toContain('https://duet-music-app.pages.dev' + path);
        expect(body).toContain('https://duet-music-app.pages.dev/settings');
        expect(body).not.toContain('netlify.app');
      }
    },
  );
  it('keeps old invitations usable without guessing a room', async () => {
    const { row, fetcher, run } = fixture();
    row.kind = 'invite';
    await run();
    expect(JSON.parse(fetcher.mock.calls[0][1].body).html).toContain('href="https://duet.example/notifications"');
  });
  it.each([{ active: true }, { enabled: false }, { claimed: false }, { email: null }])('suppresses ineligible delivery %o', async options => {
    const { run, fetcher } = fixture(options);
    await run();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('leaves pending alerts untouched until the owner resumes delivery', async () => {
    const { db, run, fetcher } = fixture();
    db.siteFeature.findMany = vi.fn().mockResolvedValueOnce([{ key: 'offlineEmails', enabled: false }]).mockResolvedValue([]);
    await run();
    expect(fetcher).not.toHaveBeenCalled();
    expect(db.offlineEmail.deleteMany).not.toHaveBeenCalledWith({ where: { id: 42n } });
    await run();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('delivers an unread message to an active listener after the queue delay', async () => {
    const { db, row, fetcher, run } = fixture({ active: true });
    row.sourceId = 'message-1';
    db.communityMessage = { findFirst: vi.fn(async () => ({ id: row.sourceId })) };
    await run();
    expect(db.communityMessage.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: row.sourceId, recipientId: row.recipientId, readAt: null },
    }));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(['activitySeenAt', 'activityClearedAt'])('skips notifications already handled via %s', async field => {
    const { db, row, run, directory } = fixture();
    row.kind = 'invite';
    db.accountProfile.findUnique = async () => ({ emailAlerts: true, [field]: now });
    await run();
    expect(directory.lookupEmail).not.toHaveBeenCalled();
  });
  it('welcomes a verified active listener with a Studio link', async () => {
    const { row, fetcher, run, directory } = fixture({ active: true });
    row.kind = 'welcome';
    await run();
    expect(directory.lookupEmail).toHaveBeenCalledWith('listener', { verifiedOnly: true });
    const { text, html } = JSON.parse(fetcher.mock.calls[0][1].body);
    for (const body of [text, html]) {
      expect(body).toContain('Welcome to Duet');
      expect(body).toContain('https://duet.example/studio');
    }
  });
  it('retains a failed email for retry', async () => {
    const { run, db } = fixture({ status: 429 });
    await run();
    expect(db.offlineEmail.deleteMany).not.toHaveBeenCalledWith({ where: { id: 42n } });
  });
  it('keeps the queue untouched while email is unconfigured', async () => {
    const { db, directory, fetcher, config, run } = fixture();
    config.RESEND_API_KEY = '';
    await run();
    expect(fetcher).not.toHaveBeenCalled();
    expect(db.offlineEmail.deleteMany).not.toHaveBeenCalled();
  });
  it('sends a List-Unsubscribe header pointing at settings', async () => {
    const { run, fetcher } = fixture();
    await run();
    const body = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(body.headers['List-Unsubscribe']).toBe('<https://duet.example/settings>');
  });
});

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('queues one welcome and delayed unread messages for active and offline listeners, respecting opt-out', async () => {
  const db = new PrismaClient();
  const [senderId, recipientId] = [randomUUID(), randomUUID()];
  const createMessage = () => db.communityMessage.create({ data: { senderId, recipientId, text: 'private' } });
  try {
    await db.accountProfile.createMany({ data: [senderId, recipientId].map(userId => ({
      userId, name: 'Test', color: 'plum', handle: userId,
    })) });
    await db.roomInvite.createMany({ data: ['TEST22', 'TEST33'].map(roomCode => ({ senderId, recipientId, roomCode })) });
    const invites = await db.offlineEmail.findMany({ where: { recipientId, kind: 'invite' }, orderBy: { roomCode: 'asc' } });
    expect(invites.map(row => row.roomCode)).toEqual(['TEST22', 'TEST33']);
    await createMessage();
    await db.accountProfile.update({ where: { userId: recipientId }, data: { lastActiveAt: new Date() } });
    await createMessage();
    await db.accountProfile.update({ where: { userId: recipientId }, data: { lastActiveAt: null, emailAlerts: false } });
    await createMessage();
    await db.roomInvite.create({ data: { senderId, recipientId, roomCode: 'TEST44' } });
    expect(await db.offlineEmail.count({ where: { recipientId, kind: 'invite' } })).toBe(2);
    expect(await db.offlineEmail.count({ where: { recipientId, kind: 'welcome' } })).toBe(1);
    const messages = await db.offlineEmail.findMany({ where: { recipientId, kind: 'message' } });
    expect(messages).toHaveLength(2);
    for (const row of messages) expect(row.nextAttempt - row.eventAt).toBe(90000);
  } finally {
    await db.accountProfile.deleteMany({ where: { userId: { in: [senderId, recipientId] } } });
    await db.$disconnect();
  }
});

it.each(['invite', 'follow', 'announcement', 'like', 'comment', 'message', 'dedication'])('drops obsolete %s alerts before delivery', async kind => {
  const { row, db, run, fetcher } = fixture();
  Object.assign(row, { kind, sourceId: 'origin', actorId: 'actor', roomCode: 'TEST22' });
  const missing = { findFirst: async () => null, findUnique: async () => null };
  Object.assign(db, { room: missing, profileFollow: missing, adminNotice: missing, communityLike: missing,
    communityComment: missing, communityMessage: missing, songDedication: missing });
  await run();
  expect(fetcher).not.toHaveBeenCalled();
  expect(db.offlineEmail.deleteMany).toHaveBeenCalledWith({ where: { id: row.id } });
});

it.each([['partySoon', 5, true], ['partySoon', -1, false], ['partyStart', -2, true], ['partyStart', -16, false]])
  ('checks the delivery window for %s with %i minutes remaining', async (kind, minutes, deliver) => {
    const { row, db, run, fetcher } = fixture();
    Object.assign(row, { kind, roomCode: 'TEST22' });
    db.siteFeature.findMany = async () => [{ key: 'scheduling', enabled: false }];
    db.scheduledParty = { findUnique: async () => ({ startsAt: new Date(+now + minutes * 60000), reminders: [{}] }) };
    await run();
    expect(fetcher).toHaveBeenCalledTimes(deliver ? 1 : 0);
    if (deliver) {
      const { html, text } = JSON.parse(fetcher.mock.calls[0][1].body);
      expect(html).toContain('href="https://duet.example/party/TEST22"');
      expect(text).toContain('https://duet.example/party/TEST22');
    }
  });
