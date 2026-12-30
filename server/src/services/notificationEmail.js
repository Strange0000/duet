const actions = {
  test: ['Delivery check', 'Open email alerts', '/admin/emails'],
  welcome: ['Getting started', 'Open Studio', '/studio'],
  message: ['Messages', 'Read message', '/messages'],
  partySoon: ['Scheduled room', 'View schedule', '/scheduled'],
  partyStart: ['Scheduled room', 'View schedule', '/scheduled'],
  dedication: ['Song dedication', 'View dedication'],
  announcement: ['Duet news', 'Read announcement'],
  follow: ['New follower', 'View notifications'],
  like: ['Community', 'View activity'],
  comment: ['Community', 'View comment'],
  invite: ['Room invitation', 'View invitations'],
};

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function notificationEmail({ origin, kind, subject, roomCode, approval }) {
  const [category, defaultAction, path = '/notifications'] = actions[kind];
  const invite = kind === 'invite' && /^[A-Z2-9]{6}$/.test(roomCode ?? '');
  const party = ['partySoon', 'partyStart'].includes(kind) && /^[A-Z2-9]{6}$/.test(roomCode ?? '');
  const url = origin + (invite ? '/room/' + roomCode : party ? '/party/' + roomCode : path);
  const settings = origin + '/settings';
  const action = invite ? (approval ? 'Request to join' : 'Join room') : party ? 'View listening party' : defaultAction;
  const heading = invite ? 'You’re invited to listen together.' : subject;
  const detail = kind === 'test'
    ? 'You requested this test from Duet Admin. Receiving it confirms that notification email reached your mailbox. No settings have changed.'
    : kind === 'welcome'
    ? 'Your listener profile is ready. Open Studio to create your first room, share the invite code with a friend, or join their room.'
    : invite
    ? (approval ? 'Send a request to the host. You’ll enter the room once they approve.'
      : 'Join the room to hear what’s playing and add songs to the shared queue.')
    : 'Open Duet for the details. We keep private content out of email.';
  // The plain-text part carries the same words and links as the HTML part:
  // an empty or link-only text alternative is a classic spam signal, and
  // some recipients only ever see this version. The footer says why the
  // mail arrived and how to stop it, in plain words.
  const footer = 'You are receiving this email because email alerts are on for your Duet account. '
    + 'Reply to this email if you need help.';
  const text = [heading, detail, invite && 'Room code: ' + roomCode, action + ': ' + url,
    footer, 'Turn off email alerts: ' + settings].filter(Boolean).join('\n\n');
  // Inline styles and table layout survive email clients that strip stylesheets and remote images.
  const bars = [10,18,28,16,38,24,12,20,34,44,26,16,30,20,8].map(height =>
    `<td style="padding:0 2px;vertical-align:middle"><div style="width:4px;height:${height}px;background:#e4c4f4;border-radius:4px;font-size:0;line-height:0">&nbsp;</div></td>`).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#f5f0f6;color:#241b2a;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border-radius:20px;border:1px solid #e5dbe8">
<tr><td style="background:#2b1d33;border-radius:19px 19px 0 0;padding:22px 28px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td style="font:bold 32px Georgia,serif;color:#fff">Duet</td><td align="right"><table aria-hidden="true" role="presentation" cellspacing="0" cellpadding="0"><tr>${bars}</tr></table></td></tr></table>
</td></tr>
<tr><td style="padding:32px 28px 30px">
<p style="margin:0 0 12px;font:bold 12px Arial,sans-serif;letter-spacing:1.6px;color:#75458a;text-transform:uppercase">${escapeHtml(category)}</p>
<h1 style="margin:0 0 14px;font:normal 34px/1.14 Georgia,serif;letter-spacing:-0.8px;color:#241b2a">${escapeHtml(heading)}</h1>
<p style="margin:0 0 24px;font:16px/1.55 Arial,sans-serif;color:#574d5b">${detail}</p>
${invite ? `<div style="background:#f5f0f6;border-radius:12px;padding:16px 10px;text-align:center;margin-bottom:16px"><div style="font:14px Arial,sans-serif;color:#615268;margin-bottom:6px">Room code</div><strong style="font:bold 26px monospace;letter-spacing:5px;color:#382443">${roomCode}</strong></div>` : ''}
<a href="${escapeHtml(url)}" style="display:block;text-align:center;background:#75458a;color:#ffffff;text-decoration:none;font:bold 16px/22px Arial,sans-serif;padding:15px 8px;border-radius:12px">${action}</a>
</td></tr>
<tr><td style="border-top:1px solid #ede6ef;padding:20px 28px;font:14px/1.55 Arial,sans-serif;color:#695b70">You are receiving this email because email alerts are on for your Duet account. Reply to this email if you need help.<br><a style="color:#69397d;text-decoration:underline" href="${escapeHtml(settings)}">Turn off email alerts</a></td></tr>
</table></td></tr></table></body></html>`;
  return { text, html };
}
