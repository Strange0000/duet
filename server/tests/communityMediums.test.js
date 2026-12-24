import { expect, it } from 'vitest';
import { createScheduledParties, isPartyExpired } from '../src/services/scheduledParties.js';

it('expires a never-joined party 24h after its start, not while occupied (M11)', () => {
  const startsAt = new Date('2026-12-20T18:00:00Z');
  const party = { startsAt, room: { emptySince: startsAt } };
  expect(isPartyExpired(party, new Date(startsAt.getTime() + 60_000))).toBe(false);
  expect(isPartyExpired(party, new Date(startsAt.getTime() + 24 * 60 * 60 * 1000))).toBe(true);
  expect(isPartyExpired({ startsAt, room: { emptySince: null } },
    new Date(startsAt.getTime() + 72 * 60 * 60 * 1000))).toBe(false);
});

it('lists only upcoming/recent parties, bounded, oldest first (M10)', async () => {
  const now = new Date('2026-12-25T12:00:00Z');
  const upcoming = new Date(now.getTime() + 60_000);
  let query;
  const prisma = { scheduledParty: { findMany: async (args) => {
    query = args;
    return [
      { roomId: 'OLD222', title: 'Ended', note: '', startsAt: new Date(now.getTime() - 3_600_000),
        room: { emptySince: new Date(now.getTime() - 25 * 3_600_000) }, reminders: [] },
      { roomId: 'NEW222', title: 'Soon', note: '', startsAt: upcoming,
        room: { emptySince: upcoming }, reminders: [] },
    ];
  } } };
  const parties = createScheduledParties({ prisma, persistence: {}, config: {} });
  const listed = await parties.list('7'.repeat(64), now);
  expect(query.where.startsAt.gte).toEqual(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  expect(query.take).toBe(50);
  expect(query.orderBy).toEqual([{ startsAt: 'asc' }, { roomId: 'asc' }]);
  expect(listed.map((party) => party.roomId)).toEqual(['NEW222']);
  expect(listed[0]).toMatchObject({ joinOpen: false, expired: false });
  expect(listed[0].expiresAt).toEqual(new Date(upcoming.getTime() + 24 * 60 * 60 * 1000));
});
