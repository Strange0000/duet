import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { scopedRead } from '../src/services/scopedRead.js';
import { afterForeground, feedViewer, firstPresence } from '../src/services/startup.js';
import { readTiming, timed } from '../server/src/services/readTiming.js';

function environment(pathname) {
  globalThis.window = new EventTarget();
  globalThis.location = { pathname };
  globalThis.document = { readyState: 'loading' };
}
test('feed and inbox release only once after committed content', () => {
  for (const path of ['/community', '/messages/']) {
    environment(path);
    let n = 0;
    const cancel = afterForeground(() => n++);
    assert.equal(n, 0);
    window.dispatchEvent(new Event('duet:rows'));
    window.dispatchEvent(new Event('duet:navigate'));
    cancel();
    assert.equal(n, 1);
  }
});
test('stalled feed fallback and cleanup', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  environment('/community');
  let n = 0;
  afterForeground(() => n++)();
  afterForeground(() => n++);
  t.mock.timers.tick(1999);
  assert.equal(n, 0);
  t.mock.timers.tick(1);
  assert.equal(n, 1);
});
test('notifications and room routes run immediately', () => {
  for (const path of ['/notifications', '/room/example', '/studio/join']) {
    environment(path);
    let n = 0;
    afterForeground(() => n++);
    assert.equal(n, 1);
  }
});
test('presence waits for Home load and cancels cleanly', () => {
  environment('/');
  let n = 0;
  firstPresence(() => n++)();
  firstPresence(() => n++);
  assert.equal(n, 0);
  window.dispatchEvent(new Event('load'));
  assert.equal(n, 1);
});
test('viewer projection, guest, profile missing, old backend and error', () => {
  const viewer = { handle: 'test' };
  assert.deepEqual(feedViewer('a', true, { viewer }), { load:false, data:{ profile:viewer } });
  assert.equal(feedViewer(null, true, { viewer }).data, undefined);
  assert.equal(feedViewer('a', true, { viewer:null }).data.profile, null);
  assert.equal(feedViewer('a', true, {}).load, true);
  assert.equal(feedViewer('a', true, null, 'failed').load, true);
  assert.equal(feedViewer('a', true, undefined).load, false);
  assert.equal(feedViewer('a', false, null).load, true);
});
test('shared request survives one cancelled subscriber', async () => {
  const scope = {}, a = new AbortController(), b = new AbortController();
  let calls = 0, shared;
  const start = signal => { calls++; shared = signal; return Promise.resolve(42); };
  const one = scopedRead(scope, '/inbox', a.signal, start);
  const two = scopedRead(scope, '/inbox', b.signal, start);
  a.abort();
  await assert.rejects(one, {name:'AbortError'});
  assert.equal(await two, 42);
  assert.equal(calls, 1);
  assert.equal(shared.aborted, false);
});
test('last cancellation aborts the transport', async () => {
  const a = new AbortController();
  let shared;
  const one = scopedRead({}, '/me', a.signal, s => { shared = s; return Promise.resolve(1); });
  a.abort();
  await assert.rejects(one);
  assert.equal(shared.aborted, true);
});
test('different identities, paths and later refreshes never share', async () => {
  const a = {}, b = {}, signal = new AbortController().signal;
  let n = 0;
  const read = (scope, path) => scopedRead(scope, path, signal, async () => ++n);
  assert.deepEqual(await Promise.all([read(a,'/me'), read(b,'/me'), read(a,'/inbox')]), [1,2,3]);
  assert.equal(await read(a,'/me'), 4);
});
test('timing is opt-in and limited to allowed reads', () => {
  delete process.env.DUET_READ_TIMING;
  const req = { method:'GET', path:'/api/community/inbox' };
  readTiming(req, {}, () => {});
  assert.equal(req.readSpans, undefined);
  process.env.DUET_READ_TIMING = '1';
  for (const r of [{...req, method:'POST'}, {...req,path:'/api/account/profile'}]) {
    readTiming(r, {}, () => {});
    assert.equal(r.readSpans, undefined);
  }
});
test('trace excludes private path, token and response content', async t => {
  process.env.DUET_READ_TIMING = '1';
  const req = { method:'GET', path:'/api/community/inbox/secret-handle', headers:{ authorization:'secret-token' } };
  const res = new EventEmitter(), headers = {};
  res.set = (k,v) => { headers[k] = v; };
  res.send = body => body;
  const logs = [];
  t.mock.method(console, 'info', line => logs.push(line));
  readTiming(req,res,()=>{});
  assert.equal(await timed(req,'auth',async()=>23),23);
  assert.equal(res.send('secret-body'),'secret-body');
  res.emit('finish');
  assert.match(headers['Server-Timing'], /auth;dur=.*app;dur=/);
  assert.equal(JSON.parse(logs[0]).id, headers['X-Duet-Trace']);
  assert.doesNotMatch(JSON.stringify([headers,logs]),/secret/);
  delete process.env.DUET_READ_TIMING;
});
