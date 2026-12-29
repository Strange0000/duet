import { describe, expect, it, vi } from 'vitest';
import { gmailSender, parseMailbox } from '../src/services/gmailSender.js';

const body = { text: 'Hello\n\nTurn off email alerts: https://duet.example/settings', html: '<p>Hello</p>' };
const date = new Date('2026-12-30T00:00:00Z');

function fixture({ from = 'team.duetmusic@gmail.com', replyTo, token, send } = {}) {
  const config = {
    DUET_EMAIL_FROM: from, DUET_EMAIL_REPLY_TO: replyTo,
    GMAIL_CLIENT_ID: 'client', GMAIL_CLIENT_SECRET: 'secret', GMAIL_REFRESH_TOKEN: 'refresh',
  };
  const fetcher = vi.fn(async url => url.includes('oauth2')
    ? (token ?? Response.json({ access_token: 'access', expires_in: 3600 }))
    : (send ?? Response.json({ id: 'gmail-id', threadId: 'thread-id' })));
  return { config, fetcher, sendMail: gmailSender(config, fetcher) };
}

function rawMessage(fetcher, call = -1) {
  return Buffer.from(JSON.parse(fetcher.mock.calls.at(call)[1].body).raw, 'base64url').toString();
}

describe('parseMailbox', () => {
  it.each([
    ['team.duetmusic@gmail.com', { name: 'Duet', address: 'team.duetmusic@gmail.com' }],
    ['Duet <Team.DuetMusic@Gmail.com>', { name: 'Duet', address: 'team.duetmusic@gmail.com' }],
    ['"Team Duet" <team.duetmusic@gmail.com>', { name: 'Team Duet', address: 'team.duetmusic@gmail.com' }],
    ['not-an-address', null],
    ['Duet <missing-domain>', null],
    ['', null],
    [undefined, null],
  ])('parses %s', (value, expected) => {
    expect(parseMailbox(value)).toEqual(expected);
  });
});

describe('gmailSender', () => {
  it('sends a complete, filter-friendly message through the Gmail API', async () => {
    const { fetcher, sendMail } = fixture();
    const result = await sendMail('Listener@Example.test', 'New direct message on Duet', body, 42,
      { listUnsubscribe: 'https://duet.example/settings', date });
    expect(result).toEqual({ id: 'gmail-id', threadId: 'thread-id' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const message = rawMessage(fetcher);
    expect(message).toContain('From: Duet <team.duetmusic@gmail.com>\r\n');
    expect(message).toContain('Reply-To: Duet <team.duetmusic@gmail.com>\r\n');
    expect(message).toContain('To: listener@example.test\r\n');
    expect(message).toContain('Subject: New direct message on Duet\r\n');
    expect(message).toContain('Date: Wed, 30 Dec 2026 00:00:00 GMT\r\n');
    expect(message).toContain('Message-ID: <duet-42@gmail.com>\r\n');
    expect(message).toContain('List-Unsubscribe: <https://duet.example/settings>\r\n');
    expect(message).toContain('Auto-Submitted: auto-generated\r\n');
    expect(message).toContain('Content-Type: multipart/alternative; boundary="duet_42"');
    const parts = message.split('--duet_42').slice(1, 3).map(part =>
      Buffer.from(part.split('\r\n\r\n')[1], 'base64').toString());
    expect(parts[0]).toContain('Turn off email alerts: https://duet.example/settings');
    expect(parts[1]).toContain('<p>Hello</p>');
  });

  it('keeps a display-name From and honours a separate Reply-To', async () => {
    const { fetcher, sendMail } = fixture({
      from: 'Team Duet <team.duetmusic@gmail.com>', replyTo: 'help@example.test',
    });
    await sendMail('listener@example.test', 'Welcome to Duet', body, 'test-1', { date });
    const message = rawMessage(fetcher);
    expect(message).toContain('From: Team Duet <team.duetmusic@gmail.com>');
    expect(message).toContain('Reply-To: Team Duet <help@example.test>');
    expect(message).toContain('Message-ID: <duet-test-1@gmail.com>');
    expect(message).not.toContain('List-Unsubscribe');
  });

  it('encodes a non-ASCII subject instead of emitting raw header bytes', async () => {
    const { fetcher, sendMail } = fixture();
    await sendMail('listener@example.test', 'Duet 🎵 update', body, 7, { date });
    const subjectLine = rawMessage(fetcher).split('\r\n').find(line => line.startsWith('Subject:'));
    expect(subjectLine).toMatch(/^Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    expect(Buffer.from(subjectLine.match(/B\?([A-Za-z0-9+/=]+)\?=/)[1], 'base64').toString()).toBe('Duet 🎵 update');
  });

  it('reuses the access token across a batch, then refreshes after expiry', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(date);
      const { fetcher, sendMail } = fixture();
      await sendMail('a@example.test', 'One', body, 1);
      await sendMail('b@example.test', 'Two', body, 2);
      expect(fetcher.mock.calls.filter(([url]) => url.includes('oauth2'))).toHaveLength(1);
      vi.setSystemTime(new Date(+date + 3600_000));
      await sendMail('c@example.test', 'Three', body, 3);
      expect(fetcher.mock.calls.filter(([url]) => url.includes('oauth2'))).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refreshes once and resends when Gmail rejects a stale access token', async () => {
    let sends = 0;
    const fetcher = vi.fn(async url => {
      if (url.includes('oauth2')) return Response.json({ access_token: 'access-' + sends, expires_in: 3600 });
      sends += 1;
      return sends === 1
        ? Response.json({ error: { status: 'UNAUTHENTICATED' } }, { status: 401 })
        : Response.json({ id: 'gmail-id' });
    });
    const sendMail = gmailSender({
      DUET_EMAIL_FROM: 'team.duetmusic@gmail.com',
      GMAIL_CLIENT_ID: 'client', GMAIL_CLIENT_SECRET: 'secret', GMAIL_REFRESH_TOKEN: 'refresh',
    }, fetcher);
    await expect(sendMail('listener@example.test', 'Welcome to Duet', body, 9, { date }))
      .resolves.toEqual({ id: 'gmail-id' });
    expect(sends).toBe(2);
    expect(fetcher.mock.calls.filter(([url]) => url.includes('oauth2'))).toHaveLength(2);
  });

  it('explains an expired refresh token without leaking it', async () => {
    const { sendMail } = fixture({
      token: Response.json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, { status: 400 }),
    });
    await expect(sendMail('listener@example.test', 'Welcome to Duet', body, 9, { date }))
      .rejects.toThrow(/invalid_grant.*publish the OAuth consent screen.*regenerate GMAIL_REFRESH_TOKEN/);
  });

  it('surfaces the Gmail error code for quota or permission failures', async () => {
    const { sendMail } = fixture({
      send: Response.json({ error: { errors: [{ reason: 'dailyLimitExceeded' }] } }, { status: 403 }),
    });
    await expect(sendMail('listener@example.test', 'Welcome to Duet', body, 9, { date }))
      .rejects.toThrow('Gmail rejected delivery (HTTP 403, dailyLimitExceeded)');
  });

  it.each([
    [{ from: 'not-an-address' }, 'listener@example.test', 'Welcome to Duet'],
    [{}, 'not-an-address', 'Welcome to Duet'],
    [{}, 'listener@example.test', 'Injected\r\nBcc: victim@example.test'],
  ])('rejects invalid headers %o before any request', async (options, to, subject) => {
    const { fetcher, sendMail } = fixture(options);
    await expect(sendMail(to, subject, body, 9, { date })).rejects.toThrow('Invalid email headers');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
