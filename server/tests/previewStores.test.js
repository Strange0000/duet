import { it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/index.js';
import { createAccounts } from '../src/services/accounts.js';
import { hashHistoryKey } from '../src/services/listeningHistory.js';
import { createPreviewHistory, createPreviewParties } from '../src/services/previewStores.js';

const a = 'a'.repeat(64), b = 'b'.repeat(64);
it('keeps history and clears isolated by device, without returning device keys', async () => {
  const history = createPreviewHistory();
  const deviceKeys = [a,b].map(hashHistoryKey);
  const row = { id: 'session', deviceKeys, memberNames: ['A','B'] };
  for (let i = 0; i < 5; i++) await history.record(row, { id: i, playedAt: new Date(100), secondsListened: 10 });
  expect(JSON.stringify(await history.list(a))).not.toContain(deviceKeys[0]);
  expect((await history.recap(a, new Date(0), new Date(200))).sharedPlayCount).toBe(5);
  await history.clear(a);
  expect(await history.list(a)).toEqual([]);
  expect(await history.list(b)).toHaveLength(1);
});
it('creates a scheduled room, returns a host session and isolates reminders', async () => {
  const parties = createPreviewParties();
  const { store, cleanupInterval } = createApp({ parties });
  try {
    const {party,sessionToken} = await parties.create(store,a,{title:'Test', note:'',startsAt:new Date(Date.now()+600000)});
    expect(store.rooms.has(party.roomId)).toBe(true);
    expect(sessionToken).toBeTruthy();
    expect(await parties.list(b)).toEqual([]);
    await parties.remind(party.roomId,b);
    expect((await parties.list(b))[0].reminded).toBe(true);
    expect((await parties.list(a))[0].reminded).toBe(false);
  } finally { clearInterval(cleanupInterval); }
});
it.each(['verify','paused','unconfigured','configured'])('reports %s separately from saved email preference',async delivery=>{
  const db = {accountProfile:{findUnique:async()=>({emailAlerts:false})},
    siteFeature:{findUnique:async()=>({enabled:delivery!=='paused'})}};
  const accounts = createAccounts(db, {SUPABASE_URL:'https://example.test',SUPABASE_ANON_KEY:'stub',
    SUPABASE_SERVICE_ROLE_KEY:'stub', DUET_EMAIL_FROM:'sender@example.test',
    RESEND_API_KEY:delivery==='unconfigured'?'':'stub'},
    async()=>Response.json({id:'815cb6b9-7c61-4f27-b22a-5751c5313323',email:'a@example.test',
      email_confirmed_at:delivery==='verify'?null:'2025-01-01'}));
  const { app,cleanupInterval }=createApp({accounts});
  try {
    await request(app).get('/api/account/email-alerts').expect(401);
    await request(app).get('/api/account/email-alerts').set('Authorization','Bearer verified-session')
      .expect(200,{enabled:false,delivery});
  } finally {clearInterval(cleanupInterval);}
});
