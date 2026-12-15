import { PrismaClient } from '@prisma/client';
import { expect, it, vi } from 'vitest';
import { RoomStore } from '../src/stores/roomStore.js';
import { RoomPersistence } from '../src/stores/roomPersistence.js';
import { createScheduledParties, partyInput } from '../src/services/scheduledParties.js';

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('saves a safe, joinable planned room with two claimed reminders', async () => {
  const prisma = new PrismaClient();
  const persistence = new RoomPersistence(prisma);
  const store = new RoomStore({ persistence });
  const sendPush = vi.fn().mockResolvedValue(undefined);
  const parties = createScheduledParties({ prisma, persistence, sendPush,
    config: { VAPID_PUBLIC_KEY: 'test', VAPID_PRIVATE_KEY: 'test', VAPID_SUBJECT: 'mailto:test@example.test' } });
  const key = '7'.repeat(64);
  const guestKey = '8'.repeat(64);
  const startsAt = new Date(Date.now() + 3600000);
  const input = partyInput.parse({ title: '<i>Late Night</i>', note: '<b>Bring headphones</b>', startsAt: startsAt.toISOString() });
  const { party } = await parties.create(store, key, input);
  try {
    expect(party).toMatchObject({ title: 'Late Night', note: 'Bring headphones', joinOpen: false });
    expect((await prisma.room.findUnique({ where: { code: party.roomId } })).name).toBe('Late Night');
    expect(store.joinRoom({ roomCode: party.roomId }).code).toBe('PARTY_NOT_STARTED');
    await parties.remind(party.roomId, guestKey, {
      endpoint: 'https://fcm.googleapis.com/fcm/send/test',
      keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) },
    });
    expect((await parties.list(guestKey))[0].roomId).toBe(party.roomId);
    const early = new Date(startsAt.getTime() - 900000);
    await Promise.all([parties.sendDue(early), parties.sendDue(early)]);
    expect(await prisma.scheduledParty.findUnique({ where: { roomId: party.roomId } })).toMatchObject({
      reminder15Sent: true, reminderStartSent: false,
    });
    await Promise.all([parties.sendDue(startsAt), parties.sendDue(startsAt)]);
    expect(await prisma.scheduledParty.findUnique({ where: { roomId: party.roomId } })).toMatchObject({
      reminder15Sent: true, reminderStartSent: true,
    });
    expect(sendPush.mock.calls.map(([, body]) => JSON.parse(body).message)).toEqual([
      'Your listening party starts soon.',
      'Your listening party is starting now.',
    ]);
    store._now = () => startsAt.getTime();
    expect(store.joinRoom({ roomCode: party.roomId }).role).toBe('guest');
    expect(Array.from(store.getRoom(party.roomId).participants.values())[0].connected).toBe(false);
  } finally {
    await persistence.flush();
    await prisma.room.deleteMany({ where: { code: party.roomId } });
    await prisma.$disconnect();
  }
});

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('queues a UTC party link and retries only transient push failures', async () => {
  const prisma = new PrismaClient();
  const persistence = new RoomPersistence(prisma);
  const store = new RoomStore({ persistence });
  const attempts = [];
  const sendPush = vi.fn(async ({ endpoint }) => {
    const device = endpoint.at(-1);
    attempts.push(device);
    if (device === '2' && attempts.filter(x => x === '2').length === 1) throw Error('network');
    if (device === '3') throw Object.assign(Error('expired'), { statusCode: 410 });
  });
  const parties = createScheduledParties({ prisma, persistence, sendPush,
    config: { VAPID_PUBLIC_KEY: 'test', VAPID_PRIVATE_KEY: 'test', VAPID_SUBJECT: 'mailto:test@example.test' } });
  const startsAt = new Date(Date.now() + 600000);
  const { party } = await parties.create(store, '1'.repeat(64), { title: 'Retry test', note: '', startsAt });
  const userId = crypto.randomUUID();
  try {
    await prisma.accountProfile.create({ data: { userId, name: 'Test', handle: userId, color: 'blue' } });
    for (const device of ['1', '2', '3']) {
      await parties.remind(party.roomId, device.repeat(64), {
        endpoint: 'https://fcm.googleapis.com/fcm/send/' + device, keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) },
      }, userId);
    }
    const tick = new Date();
    await parties.sendDue(tick);
    const jobs = await prisma.offlineEmail.findMany({ where: { recipientId: userId, kind: 'partySoon' } });
    expect(jobs).toMatchObject([{ kind: 'partySoon', roomCode: party.roomId }]);
    expect(Math.abs(+jobs[0].nextAttempt - Date.now())).toBeLessThan(10000);
    await parties.sendDue(new Date(+tick + 61000));
    await parties.sendDue(new Date(+tick + 121000));
    expect(attempts.sort()).toEqual(['1', '2', '2', '3']);
    expect(await prisma.offlineEmail.count({ where: { recipientId: userId, kind: 'partySoon' } })).toBe(1);
  } finally {
    await persistence.flush();
    await prisma.room.deleteMany({ where: { code: party.roomId } });
    await prisma.accountProfile.deleteMany({ where: { userId } });
    await prisma.$disconnect();
  }
});
