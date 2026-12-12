import { sendNotification } from 'web-push';
import { z } from 'zod';
import { env } from '../config/env.js';
import { hashHistoryKey } from './listeningHistory.js';

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const plain = (text) => text.replace(/<[^>]*>/g, '').replace(/[<>\p{Cc}]/gu, '').trim();

export const partyInput = z.object({
  title: z.string().max(200).transform((title) => plain(title).slice(0, 70)).pipe(z.string().min(1)),
  note: z.string().max(500).default('').transform((note) => plain(note).slice(0, 280)),
  startsAt: z.string().datetime({ offset: true }).transform((value) => new Date(value)),
});

const pushSubscription = z.object({
  endpoint: z.string().url().max(2048).refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      (['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(url.hostname) ||
        url.hostname.endsWith('.notify.windows.com'));
  }),
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{87}$/), auth: z.string().regex(/^[\w-]{22}$/) }),
});

function publicParty(party, deviceKey, now = new Date()) {
  const reminded = party.reminders?.some((entry) => entry.deviceKey === deviceKey);
  return {
    roomId: party.roomId, title: party.title, note: party.note, startsAt: party.startsAt,
    ...(party.room ? { everJoined: party.room.emptySince?.getTime() !== party.startsAt.getTime() } : {}),
    joinOpen: party.startsAt <= now, reminded: Boolean(reminded),
    reminder: reminded && (party.reminderStartSent && now - party.startsAt <= FIFTEEN_MINUTES
      ? 'Your listening party is starting now.'
      : party.reminder15Sent && party.startsAt > now && party.startsAt - now <= FIFTEEN_MINUTES
        ? 'Your listening party starts soon.' : null),
  };
}

export function createScheduledParties({ prisma, persistence, config = env, sendPush = sendNotification }) {
  const canPush = Boolean(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY && config.VAPID_SUBJECT);
  const publicKey = canPush ? config.VAPID_PUBLIC_KEY : null;

  return {
    publicKey,
    async create(store, key, { title, note, startsAt }) {
      if (startsAt <= new Date()) throw new Error('Choose a time in the future.');
      const created = store.createRoom({ name: 'Host' }, { deferSave: true });
      const { room } = created;
      room.name = title;
      room.settings.scheduledStartAtMs = startsAt.getTime();
      room.emptySinceMs = startsAt.getTime();
      room.participants.get(created.participantId).connected = false;
      try {
        await persistence.createRoom(room, { party: { title, note, startsAt, createdBy: hashHistoryKey(key), invitees: [] } });
      } catch (error) {
        store.closeRoom(room.code, { discard: true });
        throw error;
      }
      return { party: publicParty({ roomId: room.code, title, note, startsAt, room: { emptySince: startsAt } }), sessionToken: created.sessionToken };
    },
    async list(key) {
      const deviceKey = hashHistoryKey(key);
      const parties = await prisma.scheduledParty.findMany({
        where: { OR: [{ createdBy: deviceKey }, { invitees: { has: deviceKey } }] },
        include: {
          room: { select: { emptySince: true } },
          reminders: { where: { deviceKey }, select: { deviceKey: true } },
        },
        orderBy: { startsAt: 'asc' },
      });
      return parties.map((party) => publicParty(party, deviceKey));
    },
    async byCode(roomId, key) {
      const deviceKey = key && hashHistoryKey(key);
      const party = await prisma.scheduledParty.findUnique({
        where: { roomId },
        include: {
          room: { select: { emptySince: true } },
          ...(deviceKey ? { reminders: { where: { deviceKey }, select: { deviceKey: true } } } : {}),
        },
      });
      return party && publicParty(party, deviceKey);
    },
    async invite(roomId, key) {
      const deviceKey = hashHistoryKey(key);
      await prisma.scheduledParty.updateMany({
        where: { roomId, createdBy: { not: deviceKey }, NOT: { invitees: { has: deviceKey } } },
        data: { invitees: { push: deviceKey } },
      });
    },
    async remind(roomId, key, subscription, accountId = null) {
      const deviceKey = hashHistoryKey(key);
      const parsed = pushSubscription.safeParse(subscription);
      const data = parsed.success && canPush ? { subscription: parsed.data } : {};
      await this.invite(roomId, key);
      await prisma.partyReminder.upsert({
        where: { roomId_deviceKey: { roomId, deviceKey } },
        create: { roomId, deviceKey, ...data, accountId }, update: { ...data, accountId },
      });
    },
    async sendDue(now = new Date()) {
      const parties = await prisma.scheduledParty.findMany({
        where: {
          startsAt: { gte: new Date(now.getTime() - FIFTEEN_MINUTES), lte: new Date(now.getTime() + FIFTEEN_MINUTES) },
          OR: [{ reminder15Sent: false }, { reminderStartSent: false }],
        },
        include: { reminders: true },
      });
      for (const party of parties) {
        const atStart = party.startsAt <= now;
        const flag = atStart ? 'reminderStartSent' : 'reminder15Sent';
        const claim = await prisma.scheduledParty.updateMany({
          where: { roomId: party.roomId, [flag]: false },
          data: { [flag]: true },
        });
        if (!claim.count || !canPush) continue;
        const body = JSON.stringify({ title: party.title, roomId: party.roomId,
          message: atStart ? 'Your listening party is starting now.' : 'Your listening party starts soon.' });
        await Promise.allSettled(party.reminders.filter(({ subscription }) => subscription).map(({ subscription }) =>
          sendPush(subscription, body, {
            TTL: 900, timeout: 5000,
            vapidDetails: { subject: config.VAPID_SUBJECT, publicKey, privateKey: config.VAPID_PRIVATE_KEY },
          })));
      }
    },
  };
}
