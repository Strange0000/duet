// Reuse the access token within one delivery batch. Only the server holds the refresh token.
export function gmailSender(config, fetcher) {
  let accessToken;
  return async function send(to, subject, body, notificationId, { listUnsubscribe } = {}) {
    const from = config.DUET_EMAIL_FROM;
    const singleAddress = /^[^\s@<>,;:"\\]+@[^\s@<>,;:"\\]+$/u;
    if (!singleAddress.test(to) || !singleAddress.test(from) || /[\r\n]/.test(subject)) {
      throw new Error('Invalid email headers');
    }
    if (!accessToken) {
      const response = await fetcher('https://oauth2.googleapis.com/token', {
        method: 'POST', signal: AbortSignal.timeout(8000),
        body: new URLSearchParams({
          grant_type: 'refresh_token', client_id: config.GMAIL_CLIENT_ID,
          client_secret: config.GMAIL_CLIENT_SECRET, refresh_token: config.GMAIL_REFRESH_TOKEN,
        }),
      });
      // A Testing-mode Google OAuth app expires refresh tokens after 7 days;
      // publish the consent screen to production to stop this recurring.
      if (!response.ok) throw new Error('Gmail authorization unavailable (HTTP ' + response.status + '; refresh token may have expired)');
      accessToken = (await response.json()).access_token;
      if (!accessToken) throw new Error('Missing Gmail access token');
    }
    const boundary = 'duet_' + notificationId;
    const part = (type, content) => [
      '--' + boundary, 'Content-Type: text/' + type + '; charset=UTF-8',
      'Content-Transfer-Encoding: base64', '',
      Buffer.from(content).toString('base64').match(/.{1,76}/g).join('\r\n'),
    ];
    const unsubscribe = /^https:\/\/[^\s<>]+$/.test(listUnsubscribe ?? '')
      ? ['List-Unsubscribe: <' + listUnsubscribe + '>'] : [];
    const raw = [
      'From: Duet <' + from + '>', 'To: ' + to, 'Subject: ' + subject, ...unsubscribe,
      'Message-ID: <duet-offline-' + notificationId + '.' + from.replace('@', '.') + '@' + from.split('@')[1] + '>',
      'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="' + boundary + '"', '',
      ...part('plain', body.text), ...part('html', body.html), '--' + boundary + '--', '',
    ].join('\r\n');
    const response = await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: Buffer.from(raw).toString('base64url') }),
    });
    if (response.status === 401) accessToken = undefined; // force refresh next attempt
    if (!response.ok) throw new Error('Gmail rejected delivery (HTTP ' + response.status + ')');
  };
}
