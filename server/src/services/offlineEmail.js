import { notificationEmail } from './notificationEmail.js';
import { gmailSender } from './gmailSender.js';
import { featureFlags } from './featureFlags.js';

const notifications = {
  partySoon: ['scheduling', 'Your scheduled listening room starts soon.'],
  partyStart: ['scheduling', 'Your scheduled listening room is starting.'],
  message: ['messages', 'You have a new direct message.'],
  invite: ['invites', 'You have a new room invitation.'],
  follow: ['friends', 'A listener followed you.'],
  like: ['community', 'A listener liked your post.'],
  comment: ['community', 'A listener commented on your post.'],
  dedication: ['dedications', 'You received a song dedication.'],
  announcement: [null, 'Duet has a new announcement.'],
};

export function emailConfigured(config) {
  const credentials = config.DUET_EMAIL_PROVIDER === 'gmail'
    ? config.GMAIL_CLIENT_ID && config.GMAIL_CLIENT_SECRET && config.GMAIL_REFRESH_TOKEN
    : config.RESEND_API_KEY;
  return Boolean(credentials && config.DUET_EMAIL_FROM && config.SUPABASE_SERVICE_ROLE_KEY);
}

export async function sendOfflineEmails(db, accounts, config, fetcher = fetch, now = new Date()) {
  // Expire stale alerts even while the sender is unconfigured.
  await db.offlineEmail.deleteMany({ where: { eventAt: { lt: new Date(+now - 23 * 3600000) } } });
  const gmail = config.DUET_EMAIL_PROVIDER === 'gmail';
  if (!accounts || !emailConfigured(config)) return;
  const sendGmail = gmail && gmailSender(config, fetcher);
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
      const profile = await db.accountProfile.findUnique({ where: { userId: row.recipientId }, select: { emailAlerts: true, lastActiveAt: true } });
      const [feature, text] = notifications[row.kind];
      if (profile?.emailAlerts && (!profile.lastActiveAt || +profile.lastActiveAt < +row.eventAt - 90000)
        && flags[feature] !== false && (row.kind !== 'dedication' || flags.friends !== false)) {
        const to = await accounts.lookupEmail(row.recipientId, { verifiedOnly: true });
        if (to) {
          const origin = config.CLIENT_ORIGIN.split(',')[0].trim().replace(/\/$/, '');
          const invite = row.kind === 'invite' && /^[A-Z2-9]{6}$/.test(row.roomCode ?? '');
          const room = invite ? await db.room.findUnique({
            where: { code: row.roomCode }, select: { settings: true },
          }) : null;
          const body = notificationEmail({
            origin, kind: row.kind, subject: text, roomCode: row.roomCode, approval: room?.settings?.requireApproval,
          });
          if (gmail) {
            await sendGmail(to, text, body, row.id);
          } else {
            const response = await fetcher('https://api.resend.com/emails', {
              method: 'POST', signal: AbortSignal.timeout(8000),
              headers: { Authorization: 'Bearer ' + config.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': 'duet-offline-' + row.id },
              body: JSON.stringify({ from: config.DUET_EMAIL_FROM, to: [to], subject: text, ...body }),
            });
            if (!response.ok) throw new Error('Email provider rejected delivery');
          }
        }
      }
      await db.offlineEmail.deleteMany({ where: { id: row.id } });
    } catch {
      console.error('Offline notification email failed. Delivery will retry.');
    }
  }
}
