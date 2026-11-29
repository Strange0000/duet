import { PrismaClient } from '@prisma/client';
import { expect, it } from 'vitest';
import { RoomStore } from '../src/stores/roomStore.js';
import { RoomPersistence } from '../src/stores/roomPersistence.js';
import { createScheduledParties, partyInput } from '../src/services/scheduledParties.js';

it.runIf(process.env.RUN_POSTGRES_TESTS === '1')('saves a safe, joinable planned room with two claimed reminders', async () => {
  const prisma = new PrismaClient();
  const persistence = new RoomPersistence(prisma);
  const store = new RoomStore({ persistence });
  const parties = createScheduledParties({ prisma, persistence, config: {} });
  const key = '7'.repeat(64);
  const guestKey = '8'.repeat(64);
  const startsAt = new Date(Date.now() + 3600000);
  const input = partyInput.parse({ title: '<i>Late Night</i>', note: '<b>Bring headphones</b>', startsAt: startsAt.toISOString() });
  const { party } = await parties.create(store, key, input);
  try {
    expect(party).toMatchObject({ title: 'Late Night', note: 'Bring headphones', joinOpen: false });
    expect((await prisma.room.findUnique({ where: { code: party.roomId } })).name).toBe('Late Night');
    expect(store.joinRoom({ roomCode: party.roomId }).code).toBe('PARTY_NOT_STARTED');
    await parties.remind(party.roomId, guestKey, null);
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
    store._now = () => startsAt.getTime();
    expect(store.joinRoom({ roomCode: party.roomId }).role).toBe('guest');
    expect(Array.from(store.getRoom(party.roomId).participants.values())[0].connected).toBe(false);
  } finally {
    await persistence.flush();
    await prisma.room.deleteMany({ where: { code: party.roomId } });
    await prisma.$disconnect();
  }
});
