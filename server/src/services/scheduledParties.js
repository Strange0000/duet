import { sendNotification } from 'web-push';
import { z } from 'zod';
import { env } from '../config/env.js';
import { hashHistoryKey } from './listeningHistory.js';

const FIFTEEN_MINUTES = 15 * 60 * 1000;
// A party room is deleted after 24h empty (roomStore expiry); a party that
// was never joined is empty from its start time, so that is its join window.
export const PARTY_JOIN_WINDOW_MS = 24 * 60 * 60 * 1000;
export const PARTY_LIST_LIMIT = 50;

// When joining stops being possible, or null while the room is occupied
// (emptySince null) and therefore not expiring.
export function partyExpiresAt(party) {
  const emptySince = party.room?.emptySince;
  if (emptySince === null) return null;
  const base = emptySince ? new Date(emptySince).getTime() : new Date(party.startsAt).getTime();
  return Number.isFinite(base) ? new Date(base + PARTY_JOIN_WINDOW_MS) : null;
}
export function isPartyExpired(party, now = new Date()) {
  const expiresAt = partyExpiresAt(party);
  return Boolean(expiresAt && now >= expiresAt);
}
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
  const expiresAt = partyExpiresAt(party);
  const expired = Boolean(expiresAt && now >= expiresAt);
  return {
    roomId: party.roomId, title: party.title, note: party.note, startsAt: party.startsAt,
    ...(party.room ? { everJoined: party.room.emptySince?.getTime() !== party.startsAt.getTime() } : {}),
    expiresAt, expired,
    joinOpen: party.startsAt <= now && !expired, reminded: Boolean(reminded),
    reminder: reminded && (party.reminderStartSent && now - party.startsAt <= FIFTEEN_MINUTES
      ? 'Your listening party is starting now.'
      : party.reminder15Sent && party.startsAt > now && party.startsAt - now <= FIFTEEN_MINUTES
        ? 'Your listening party starts soon.' : null),
  };
}

export function createScheduledParties({ prisma, persistence, config = env, sendPush = sendNotification, push = null }) {
  const canPush = Boolean(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY && config.VAPID_SUBJECT);
  const publicKey = canPush ? config.VAPID_PUBLIC_KEY : null;

  return {
    publicKey,
    async create(store, key, { title, note, startsAt }) {
      if (startsAt <= new Date()) throw new Error('Choose a time in the future.');
      const created = store.createRoom(
        { name: 'Host', isPublic: false },
        { deferSave: true, creatorKey: `party:${hashHistoryKey(key)}` },
      );
      if (created.error) throw new Error(created.error);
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
    async list(key, now = new Date()) {
      const deviceKey = hashHistoryKey(key);
      // Upcoming parties plus the last 24h (live/missed, still inside the
      // join window) — never the whole history. Oldest upcoming first,
      // bounded, so "Coming Up" cannot be crowded out by past parties.
      const parties = await prisma.scheduledParty.findMany({
        where: {
          startsAt: { gte: new Date(now.getTime() - PARTY_JOIN_WINDOW_MS) },
          OR: [{ createdBy: deviceKey }, { invitees: { has: deviceKey } }],
        },
        include: {
          room: { select: { emptySince: true } },
          reminders: { where: { deviceKey }, select: { deviceKey: true } },
        },
        orderBy: [{ startsAt: 'asc' }, { roomId: 'asc' }],
        take: PARTY_LIST_LIMIT,
      });
      return parties
        .map((party) => publicParty(party, deviceKey, now))
        .filter((party) => !party.expired);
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
      const updateData = accountId ? { ...data, accountId } : data;
      await prisma.partyReminder.upsert({
        where: { roomId_deviceKey: { roomId, deviceKey } },
        create: { roomId, deviceKey, ...data, accountId }, update: updateData,
      });
    },
    async sendDue(now = new Date()) {
      const parties = await prisma.scheduledParty.findMany({
        where: {
          startsAt: { gte: new Date(now.getTime() - FIFTEEN_MINUTES), lte: new Date(now.getTime() + FIFTEEN_MINUTES) },
          OR: [
            { startsAt: { gt: now }, OR: [{ reminder15Sent: false }, { reminders: { some: { soonPushAt: { lte: now } } } }] },
            { startsAt: { lte: now }, OR: [{ reminderStartSent: false }, { reminders: { some: { startPushAt: { lte: now } } } }] },
          ],
        },
        select: { roomId: true, title: true, startsAt: true, reminder15Sent: true, reminderStartSent: true },
      });
      for (const party of parties) {
        const atStart = party.startsAt <= now;
        const flag = atStart ? 'reminderStartSent' : 'reminder15Sent';
        const due = atStart ? 'startPushAt' : 'soonPushAt';
        const roomId = party.roomId;
        // Party flags claim the event once, including its email trigger.
        // Device jobs survive process restarts independently of the event flag.
        let claimedEvent = false;
        if (!party[flag]) {
          await prisma.$transaction(async tx => {
            const claim = await tx.scheduledParty.updateMany({
              where: { roomId, [flag]: false }, data: { [flag]: true },
            });
            claimedEvent = claim.count > 0;
            if (claim.count && canPush) await tx.partyReminder.updateMany({
              where: { roomId }, data: { [due]: now },
            });
          });
        }
        // FCM (Android) fires once on the claim, to every account that set
        // a reminder — independent of VAPID web-push availability. The
        // notificationKey matches the in-app event reminder, so the shade
        // shows one notification even if both paths deliver.
        if (claimedEvent && push) {
          try {
            const reminders = await prisma.partyReminder.findMany({
              where: { roomId, accountId: { not: null } },
              select: { accountId: true }, distinct: ['accountId'],
            });
            for (const { accountId } of reminders) {
              void push.notifyEvent?.(accountId, 'event', {
                eventId: roomId, title: party.title,
                body: atStart
                  ? 'Your listening party is starting now.'
                  : 'Your listening party starts soon.',
                route: `/party/${roomId}`,
              })?.catch?.(() => {});
            }
          } catch { /* reminder push is best-effort */ }
        }
        if (!canPush) continue;
        const expires = +party.startsAt + (atStart ? FIFTEEN_MINUTES : 0);
        const body = JSON.stringify({ title: party.title, roomId,
          message: atStart ? 'Your listening party is starting now.' : 'Your listening party starts soon.' });
        const jobs = await prisma.partyReminder.findMany({ where: { roomId, [due]: { lte: now } } });
        await Promise.all(jobs.map(async ({ subscription, deviceKey }) => {
          const lease = new Date(+now + 60000);
          const claimed = await prisma.partyReminder.updateMany({
            where: { roomId, deviceKey, [due]: { lte: now } }, data: { [due]: lease },
          });
          if (!claimed.count) return;
          if (subscription) {
            try {
              await sendPush(subscription, body, {
                TTL: Math.max(1, Math.ceil((expires - now) / 1000)), timeout: 5000,
                vapidDetails: { subject: config.VAPID_SUBJECT, publicKey, privateKey: config.VAPID_PRIVATE_KEY },
              });
            } catch (error) {
              const status = error?.statusCode;
              if (!status || status >= 500 || status === 408 || status === 429) {
                console.warn('Party push temporarily unavailable. Retrying within the reminder window.');
                return;
              }
              console.warn('Party push rejected. Skipping this device for this reminder.');
            }
          }
          await prisma.partyReminder.updateMany({
            where: { roomId, deviceKey, [due]: lease }, data: { [due]: null },
          });
        }));
      }
    },
  };
}
