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

export async function sendOfflineEmails(db, accounts, config, fetcher = fetch, now = new Date()) {
  // Expire stale alerts even while the sender is unconfigured.
  await db.offlineEmail.deleteMany({ where: { eventAt: { lt: new Date(+now - 23 * 3600000) } } });
  if (!config.RESEND_API_KEY || !config.DUET_EMAIL_FROM || !config.SUPABASE_SERVICE_ROLE_KEY) return;
  const due = await db.offlineEmail.findMany({ where: { nextAttempt: { lte: now } }, orderBy: { id: 'asc' }, take: 40 });
  if (!due.length) return;
  const flags = await featureFlags(db).read();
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
          const response = await fetcher('https://api.resend.com/emails', {
            method: 'POST', signal: AbortSignal.timeout(8000),
            headers: { Authorization: 'Bearer ' + config.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': 'duet-offline-' + row.id },
            body: JSON.stringify({ from: config.DUET_EMAIL_FROM, to: [to], subject: text,
              text: text + '\n\nOpen Duet: ' + origin + (row.kind === 'message' ? '/messages' : row.kind.startsWith('party') ? '/scheduled' : '/notifications')
                + '\n\nManage offline emails: ' + origin + '/settings' }),
          });
          if (!response.ok) throw new Error('Email provider rejected delivery');
        }
      }
      await db.offlineEmail.deleteMany({ where: { id: row.id } });
    } catch {
      console.error('Offline notification email failed. Delivery will retry.');
    }
  }
}
