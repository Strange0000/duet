import { notificationEmail } from './notificationEmail.js';
import { gmailSender, parseMailbox } from './gmailSender.js';
import { featureFlags } from './featureFlags.js';

// Subjects name the app and the event plainly, with no urgency, caps,
// exclamation or vague "you have a new ..." phrasing: consistent,
// recognizable subjects are what keep a small sender out of Spam and let
// recipients trust the mail at a glance. The subject doubles as the body
// heading, so it must read well in both places.
const notifications = {
  welcome: [null, 'Welcome to Duet'],
  partySoon: [null, 'Your Duet listening room starts soon'],
  partyStart: [null, 'Your Duet listening room is starting'],
  message: ['messages', 'New direct message on Duet'],
  invite: ['invites', 'Room invitation on Duet'],
  follow: ['friends', 'A listener followed you on Duet'],
  like: ['community', 'A listener liked your Duet post'],
  comment: ['community', 'A listener commented on your Duet post'],
  dedication: ['dedications', 'Song dedication on Duet'],
  announcement: [null, 'Duet announcement'],
};

export function emailConfigured(config) {
  const credentials = config.DUET_EMAIL_PROVIDER === 'gmail'
    ? config.GMAIL_CLIENT_ID && config.GMAIL_CLIENT_SECRET && config.GMAIL_REFRESH_TOKEN
    : config.RESEND_API_KEY;
  // A malformed From (or Reply-To) counts as unconfigured so the queue is
  // held untouched instead of burning retries on a header error. For
  // Gmail the From must also be the exact mailbox that authorized the
  // refresh token; that part only the account owner can confirm.
  const from = parseMailbox(config.DUET_EMAIL_FROM);
  const replyTo = !config.DUET_EMAIL_REPLY_TO || parseMailbox(config.DUET_EMAIL_REPLY_TO);
  return Boolean(credentials && from && replyTo && config.SUPABASE_SERVICE_ROLE_KEY);
}

// Validate the original activity again after a delay or provider retry.
async function deliveryContext(db, row, now) {
  const { kind, recipientId, roomCode, sourceId, actorId, eventAt } = row;
  if (kind === 'partyStart' || kind === 'partySoon') {
    if (!roomCode) return null;
    const party = await db.scheduledParty.findUnique({
      where: { roomId: roomCode },
      select: { startsAt: true, reminders: { where: { accountId: recipientId }, select: { accountId: true }, take: 1 } },
    });
    if (!party?.reminders.length) return null;
    const age = now - party.startsAt;
    if (kind === 'partySoon' ? (age < -900000 || age >= 0) : (age < 0 || age >= 900000)) return null;
    return {};
  }
  if (kind === 'invite' && roomCode) {
    const room = await db.room.findUnique({
      where: { code: roomCode }, select: { settings: true, createdAt: true },
    });
    if (!room || room.createdAt > eventAt) return null;
    if (actorId && !await db.roomInvite.findFirst({
      where: { recipientId, senderId: actorId, roomCode, createdAt: eventAt }, select: { roomCode: true },
    })) return null;
    return { approval: room.settings?.requireApproval };
  }
  if (kind === 'follow') {
    return db.profileFollow.findFirst({
      where: { targetId: recipientId, followerId: actorId ?? undefined, createdAt: eventAt }, select: { targetId: true },
    });
  }
  if (kind === 'announcement') {
    return db.adminNotice.findFirst({ where: { id: sourceId ?? undefined, active: true, createdAt: eventAt }, select: { id: true } });
  }
  if (kind === 'like' || kind === 'comment') {
    const post = { authorId: recipientId, hidden: false };
    return kind === 'like'
      ? db.communityLike.findFirst({ where: { post, postId: sourceId ?? undefined, userId: actorId ?? undefined, createdAt: eventAt }, select: { postId: true } })
      : db.communityComment.findFirst({ where: { post, id: sourceId ?? undefined, createdAt: eventAt }, select: { id: true } });
  }
  if (kind === 'message' && sourceId) {
    return db.communityMessage.findFirst({ where: { id: sourceId, recipientId, readAt: null }, select: { id: true } });
  }
  if (kind === 'dedication' && sourceId) {
    return db.songDedication.findFirst({ where: { id: sourceId, recipientId, deliverAt: eventAt }, select: { id: true } });
  }
  return {};
}

// Share provider configuration and templates between queued alerts and owner tests.
export function notificationSender(config, fetcher = fetch) {
  const sendGmail = config.DUET_EMAIL_PROVIDER === 'gmail' && gmailSender(config, fetcher);
  return async (to, kind, subject, id, context = {}) => {
    const client = config.CLIENT_ORIGIN.split(',')[0].trim().replace(/\/$/, '');
    const origin = ['https://duet-music.netlify.app', 'https://duet-music.pages.dev'].includes(client)
      ? 'https://duet-music-app.pages.dev' : client;
    const body = notificationEmail({ origin, kind, subject, ...context });
    // A real List-Unsubscribe target (the settings page) is a strong
    // anti-spam signal for Gmail/Yahoo bulk-sender rules.
    const listUnsubscribe = origin + '/settings';
    if (sendGmail) return sendGmail(to, subject, body, id, { listUnsubscribe });
    // Same identity rules as the Gmail path: a named From and a monitored
    // Reply-To on the sending mailbox, never a bare or no-reply address.
    const from = parseMailbox(config.DUET_EMAIL_FROM);
    const replyTo = config.DUET_EMAIL_REPLY_TO
      ? parseMailbox(config.DUET_EMAIL_REPLY_TO, from?.name) : from;
    if (!from || !replyTo) throw new Error('Invalid email headers');
    // Quote display names containing specials ("Team, Duet"); Resend takes
    // plain UTF-8 here, unlike the Gmail path's RFC 2047 encoding.
    const fromHeader = (/[()<>[\]:;@\\",.]/u.test(from.name)
      ? '"' + from.name.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"'
      : from.name) + ' <' + from.address + '>';
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + config.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': 'duet-offline-' + id },
      body: JSON.stringify({
        from: fromHeader,
        reply_to: replyTo.address, to: [to], subject, ...body,
        headers: {
          'List-Unsubscribe': '<' + listUnsubscribe + '>',
          'Auto-Submitted': 'auto-generated',
        },
      }),
    });
    // Status only, never the provider body: 401/403 = bad key or unverified
    // domain, 429 = rate limit, 422 = invalid from/to. See ops doc.
    if (!response.ok) throw new Error('Email provider rejected delivery (HTTP ' + response.status + ')');
  };
}

export async function sendOfflineEmails(db, accounts, config, fetcher = fetch, now = new Date()) {
  // Never drain the queue while email is unconfigured: a missing/expired
  // provider credential must not silently delete queued alerts. They are
  // revalidated in deliveryContext() before any late send.
  if (!accounts || !emailConfigured(config)) return;
  // Expire only truly stale alerts (7 days). The old 23h cut-off deleted
  // everything queued during a provider outage longer than a day.
  await db.offlineEmail.deleteMany({ where: { eventAt: { lt: new Date(+now - 7 * 24 * 3600000) } } });
  const send = notificationSender(config, fetcher);
  const due = await db.offlineEmail.findMany({ where: { nextAttempt: { lte: now } }, orderBy: { id: 'asc' }, take: 40 });
  if (!due.length) return;
  const flags = await featureFlags(db).read();
  if (flags.offlineEmails === false) return;
  for (const row of due) {
    const claim = await db.offlineEmail.updateMany({
      where: { id: row.id, nextAttempt: { lte: now } },
      data: { attempts: { increment: 1 }, nextAttempt: new Date(+now + Math.min(60, 2 ** Math.min(6, row.attempts + 1)) * 60000) },
    });
    if (!claim.count) continue;
    try {
      const profile = await db.accountProfile.findUnique({ where: { userId: row.recipientId }, select: { emailAlerts: true, lastActiveAt: true, activitySeenAt: true, activityClearedAt: true } });
      const [feature, text] = notifications[row.kind];
      const offlineOnly = ['like', 'follow'].includes(row.kind) || (row.kind === 'message' && !row.sourceId);
      const handled = ['invite', 'comment', 'announcement', 'like', 'follow', 'dedication'].includes(row.kind)
        && (profile?.activitySeenAt >= row.eventAt || profile?.activityClearedAt >= row.eventAt);
      if (profile?.emailAlerts && !handled && (!offlineOnly || !profile.lastActiveAt || +profile.lastActiveAt < +row.eventAt - 90000)
        && flags[feature] !== false && (row.kind !== 'dedication' || flags.friends !== false)) {
        const to = await accounts.lookupEmail(row.recipientId, { verifiedOnly: true });
        const context = to && await deliveryContext(db, row, now);
        if (context) {
          await send(to, row.kind, text, row.id, { roomCode: row.roomCode, approval: context.approval });
        }
      }
      await db.offlineEmail.deleteMany({ where: { id: row.id } });
    } catch (error) {
      console.error('Offline notification email failed. Delivery will retry.', error?.message ?? '');
    }
  }
}
