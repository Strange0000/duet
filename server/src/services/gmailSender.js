// Gmail API sender for Duet notification mail.
//
// Deliverability notes (no domain owned, sending from a gmail.com mailbox):
// - Gmail signs mail from its own domain, so SPF/DKIM/DMARC pass only while
//   the From address is the exact mailbox that authorized the refresh token
//   (or a verified "Send mail as" alias on that account). A mismatched From
//   is rewritten or rejected by Gmail and looks spoofed to filters, so the
//   configured address is used verbatim and never invented here.
// - Every message carries both a plain-text and an HTML part, a stable
//   Message-ID, a Date, a Reply-To on the same mailbox, List-Unsubscribe
//   and Auto-Submitted, which is the header set filters expect from
//   legitimate automated mail.
// - Only the server holds the refresh token; it is never logged.

// Dot-atom local part and labelled domain, so near-miss values such as
// "a@b..com" or ".a@b.com" count as malformed (queue held, see
// emailConfigured) instead of passing here and being rejected by Gmail
// after retries are burned.
const ADDRESS = /^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~]+(\.[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~]+)*@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/u;

// Accept "team.duetmusic@gmail.com", "Duet <team.duetmusic@gmail.com>" and
// '"Duet" <team.duetmusic@gmail.com>' so a display-name value pasted into
// DUET_EMAIL_FROM cannot silently break (or mislabel) sending.
export function parseMailbox(value, defaultName = 'Duet') {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const angled = trimmed.match(/^(.*?)\s*<\s*([^<>\s]+)\s*>$/u);
  const address = (angled ? angled[2] : trimmed).toLowerCase();
  if (!ADDRESS.test(address)) return null;
  let name = angled ? angled[1].trim().replace(/^"(.*)"$/u, '$1').trim() : '';
  if (!name || /[\r\n]/u.test(name)) name = defaultName;
  return { name, address };
}

// RFC 2047 encoded-word for non-ASCII display names / subjects; plain ASCII
// passes through, with quoting when the name contains header specials.
function encodeHeaderText(value) {
  if (/^[\x20-\x7e]*$/u.test(value)) return value;
  // RFC 2047 caps an encoded-word at 75 characters, so fold long text into
  // several words (42 UTF-8 bytes each) instead of one over-long word that
  // strict parsers may drop or show raw.
  const chunks = [];
  let chunk = '';
  for (const char of value) {
    if (Buffer.byteLength(chunk + char, 'utf8') > 42) { chunks.push(chunk); chunk = char; }
    else chunk += char;
  }
  if (chunk) chunks.push(chunk);
  return chunks.map(part => '=?UTF-8?B?' + Buffer.from(part, 'utf8').toString('base64') + '?=')
    .join('\r\n ');
}

function formatMailbox({ name, address }) {
  const encoded = encodeHeaderText(name);
  const display = encoded === name && /[()<>[\]:;@\\",.]/u.test(name)
    ? '"' + name.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"'
    : encoded;
  return display + ' <' + address + '>';
}

// Google error payloads carry a stable machine-readable code
// (invalid_grant, invalid_client, rateLimitExceeded, ...). Surface only
// that code: it is what the owner needs in Render logs, and it can never
// contain the token, the recipient or the message body.
async function googleErrorCode(response) {
  try {
    const payload = await response.clone().json();
    const code = payload?.error?.status
      ?? payload?.error?.errors?.[0]?.reason
      ?? (typeof payload?.error === 'string' ? payload.error : null);
    return typeof code === 'string' && /^[\w.-]{1,64}$/u.test(code) ? code : null;
  } catch {
    return null;
  }
}

export function gmailSender(config, fetcher) {
  let accessToken;
  let accessTokenExpiresAt = 0;
  let refreshing;

  // Concurrent sends share one refresh instead of each minting a token.
  function refreshAccessToken() {
    refreshing ??= refreshAccessTokenOnce().finally(() => { refreshing = undefined; });
    return refreshing;
  }

  async function refreshAccessTokenOnce() {
    const response = await fetcher('https://oauth2.googleapis.com/token', {
      method: 'POST', signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        grant_type: 'refresh_token', client_id: config.GMAIL_CLIENT_ID,
        client_secret: config.GMAIL_CLIENT_SECRET, refresh_token: config.GMAIL_REFRESH_TOKEN,
      }),
    });
    if (!response.ok) {
      accessToken = undefined;
      accessTokenExpiresAt = 0;
      const code = await googleErrorCode(response);
      // invalid_grant almost always means the refresh token expired or was
      // revoked. A Testing-mode Google OAuth app expires refresh tokens
      // after 7 days; publish the consent screen to production, then
      // regenerate GMAIL_REFRESH_TOKEN once. See docs/email-google-jiosaavn-ops.md.
      const hint = code === 'invalid_grant'
        ? '; refresh token expired or revoked — publish the OAuth consent screen to production and regenerate GMAIL_REFRESH_TOKEN'
        : code === 'invalid_client'
          ? '; GMAIL_CLIENT_ID/GMAIL_CLIENT_SECRET do not match the OAuth client that issued the refresh token'
          : '';
      throw new Error('Gmail authorization unavailable (HTTP ' + response.status
        + (code ? ', ' + code : '') + hint + ')');
    }
    const payload = await response.json();
    accessToken = payload.access_token;
    if (!accessToken) throw new Error('Missing Gmail access token');
    // Reuse the token until shortly before Google expires it (usually 1h),
    // instead of assuming it stays valid for a whole delivery batch.
    const lifetimeSeconds = Number(payload.expires_in) > 0 ? Number(payload.expires_in) : 3600;
    accessTokenExpiresAt = Date.now() + Math.max(0, lifetimeSeconds - 60) * 1000;
    return accessToken;
  }

  return async function send(to, subject, body, notificationId, { listUnsubscribe, date = new Date() } = {}) {
    const from = parseMailbox(config.DUET_EMAIL_FROM);
    // Replies must land on a monitored mailbox on the same account, never a
    // no-reply address: unanswered mail and "report spam" clicks are what
    // hurt a small sender's reputation.
    // A set-but-malformed Reply-To is an error, not a silent fallback:
    // emailConfigured already holds the queue for it, this keeps direct
    // callers honest too.
    const replyTo = config.DUET_EMAIL_REPLY_TO
      ? parseMailbox(config.DUET_EMAIL_REPLY_TO, from?.name) : from;
    const recipient = typeof to === 'string' ? to.trim().toLowerCase() : '';
    if (!from || !replyTo || !ADDRESS.test(recipient) || typeof subject !== 'string'
      || !subject.trim() || /[\r\n]/u.test(subject) || !body?.text || !body?.html) {
      throw new Error('Invalid email headers');
    }
    const idPart = String(notificationId ?? 'notification')
      .replace(/[^A-Za-z0-9._-]+/gu, '-').replace(/^[.-]+|[.-]+$/gu, '') || 'notification';
    const boundary = 'duet_' + idPart.replaceAll('.', '_');
    const part = (type, content) => [
      '--' + boundary, 'Content-Type: text/' + type + '; charset=UTF-8',
      'Content-Transfer-Encoding: base64', '',
      (Buffer.from(content, 'utf8').toString('base64').match(/.{1,76}/g) ?? ['']).join('\r\n'),
    ];
    const unsubscribe = /^https:\/\/[^\s<>]+$/u.test(listUnsubscribe ?? '')
      ? ['List-Unsubscribe: <' + listUnsubscribe + '>'] : [];
    const raw = [
      'From: ' + formatMailbox(from),
      'Reply-To: ' + formatMailbox(replyTo),
      'To: ' + recipient,
      'Subject: ' + encodeHeaderText(subject.trim()),
      'Date: ' + date.toUTCString(),
      // Stable per queued notification, on the sending domain: retries of
      // the same alert keep one identity instead of looking like new mail.
      'Message-ID: <duet-' + idPart + '@' + from.address.split('@')[1] + '>',
      ...unsubscribe,
      'Auto-Submitted: auto-generated',
      'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="' + boundary + '"', '',
      ...part('plain', body.text), ...part('html', body.html), '--' + boundary + '--', '',
    ].join('\r\n');
    const payload = JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url') });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!accessToken || Date.now() >= accessTokenExpiresAt) await refreshAccessToken();
      const response = await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST', signal: AbortSignal.timeout(8000),
        headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: payload,
      });
      if (response.ok) {
        // Gmail's message id is safe to return for admin diagnostics.
        try { return await response.json(); } catch { return {}; }
      }
      // A 401 means the access token died mid-batch and Gmail did not
      // accept the message, so one refresh + resend cannot duplicate it.
      // Other failures (403 quota/permissions, 429 rate limit) go back to
      // the queue's backoff instead of hammering the API.
      if (response.status === 401 && attempt === 0) {
        accessToken = undefined;
        accessTokenExpiresAt = 0;
        continue;
      }
      const code = await googleErrorCode(response);
      throw new Error('Gmail rejected delivery (HTTP ' + response.status
        + (code ? ', ' + code : '') + ')');
    }
    throw new Error('Gmail rejected delivery (HTTP 401)');
  };
}
