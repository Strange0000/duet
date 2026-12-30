import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createAdmin } from '../src/services/admin.js';

function fixture({ role = 'Owner', verified = true, mfa = true, enabled = true, configured = true,
  provider = 'gmail', fail = false } = {}) {
  const audit = { create: vi.fn(async () => ({ id: 'unique' })), update: vi.fn() };
  const emailFetch = vi.fn(async url => {
    if (url.includes('oauth2')) return Response.json({ access_token: 'stub' });
    return new Response(null, { status: fail ? 503 : 200 });
  });
  const app = express();
  app.use(express.json());
  app.use('/api/admin', createAdmin({
    accounts: { authenticate: async () => ({ id: 'owner', verified, secondFactor: mfa, email: 'owner@example.test' }) },
    db: { adminAudit: audit, adminRole: { findUnique: async () => ({ role }) } },
    flags: { enabled: async () => enabled }, adminIds: role === 'Owner' ? 'owner' : '',
    emailConfig: { CLIENT_ORIGIN: 'https://duet.example.test', DUET_EMAIL_PROVIDER: provider,
      GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'secret', GMAIL_REFRESH_TOKEN: 'stub',
      RESEND_API_KEY: 'stub', SUPABASE_SERVICE_ROLE_KEY: 'stub', DUET_EMAIL_FROM: configured ? 'sender@example.test' : '' },
    emailFetch,
  }));
  const send = () => request(app).post('/api/admin/emails/test').set('Authorization', 'Bearer session');
  return { send, emailFetch, audit, app };
}

it.each(['gmail', 'resend'])('sends one fixed test through %s with a private audit record', async provider => {
  const { send, emailFetch, audit } = fixture({ provider });
  await send().expect(200, { accepted: true });
  const [url, options] = emailFetch.mock.calls.at(-1);
  const body = JSON.parse(options.body);
  if (provider === 'gmail') {
    expect(url).toContain('gmail.googleapis.com');
    const mail = Buffer.from(body.raw, 'base64url').toString();
    expect(mail).toContain('From: Duet <sender@example.test>');
    expect(mail).toContain('Reply-To: Duet <sender@example.test>');
    expect(mail).toContain('To: owner@example.test');
    expect(mail).toContain('Subject: Duet test notification');
    expect(mail).toContain('Message-ID: <duet-test-unique@example.test>');
    expect(mail).toContain('List-Unsubscribe: <https://duet.example.test/settings>');
  } else {
    expect(url).toBe('https://api.resend.com/emails');
    expect(body.from).toBe('Duet <sender@example.test>');
    expect(body.reply_to).toBe('sender@example.test');
    expect(body.to).toEqual(['owner@example.test']);
    expect(body.html).toContain('https://duet.example.test/admin/emails');
  }
  expect(audit.update).toHaveBeenCalledOnce();
  expect(JSON.stringify(audit.create.mock.calls)).not.toContain('@');
  await send().expect(429);
  expect(emailFetch).toHaveBeenCalledTimes(provider === 'gmail' ? 2 : 1);
});
it.each([[{role:'Admin'},403],[{verified:false},403],[{mfa:false},403],[{enabled:false},409],[{configured:false},503]])(
  'blocks unsafe or unavailable requests %j', async (settings, status) => {
    const { send, emailFetch } = fixture(settings);
    await send().expect(status);
    expect(emailFetch).not.toHaveBeenCalled();
  });
it('rejects unauthenticated and custom-recipient requests', async () => {
  const { app, send, emailFetch } = fixture();
  await request(app).post('/api/admin/emails/test').expect(401);
  await send().send({ to: 'other@example.test' }).expect(400);
  await send().query({ to: 'other@example.test' }).expect(400);
  expect(emailFetch).not.toHaveBeenCalled();
});
it('does not retry or claim success after a provider failure', async () => {
  const { send, emailFetch, audit } = fixture({ fail: true });
  await send().expect(502);
  expect(emailFetch).toHaveBeenCalledTimes(2);
  expect(audit.update.mock.calls[0][0].data.action).toContain('unconfirmed');
});
