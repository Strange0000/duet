// @vitest-environment jsdom
import React, { act, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { StudioActivity } from './services/studioActivity';
import { CommunityInbox } from './services/studioPages';
import { warmRead, cancelWarm } from './services/nextScreen';

const auth = vi.hoisted(() => ({ current:null, events:{} }));
vi.mock('./services/accountClient', () => ({
  accountsAvailable:true, mayHaveSession: () => true, onAccountProfileSaved: () => () => {},
  accountClient: async () => ({ auth: { onAuthStateChange(cb) {
    auth.change = cb;
    cb('INITIAL_SESSION',auth.current);
    return { data:{ subscription:{unsubscribe(){}} } };
  } } }),
}));
vi.mock('socket.io-client', () => ({io: () => ({
  on(name, fn) { auth.events[name] = fn; },
  removeAllListeners() { auth.events = {}; }, disconnect(){}, active:true,
})}));
const user = id => ({ access_token:id, user:{ id } });
const inbox = text => Response.json({ threads:[{ peer:{handle:'amy',name:'Amy'},last:{text},unread:true }] });
let root, parent, read, calls;
async function go(url) {
  history.replaceState({},'',url);
  const page = location.pathname;
  await act(async () => root.render(<StudioActivity page={page}>
    {page === '/messages' ? <Suspense fallback="chunk pending"><CommunityInbox /></Suspense> :
      <section><StudioActivity>Lobby</StudioActivity></section>}
  </StudioActivity>));
}
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  auth.current = user('a');
  calls = [];
  read = id => inbox('private '+id);
  vi.stubGlobal('fetch',vi.fn(async (url, options) => {
    const path = String(url).split('/api/community')[1];
    calls.push({ path, options });
    if (path === '/inbox') return read(options.headers.Authorization);
    if (path === '/inbox/amy') return Response.json({peer:{handle:'amy',name:'Amy'},messages:[],canSend:true});
    return Response.json({entries:[],posts:[]});
  }));
  parent = document.createElement('div');
  document.body.appendChild(parent);
  root = createRoot(parent);
  await CommunityInbox.preload();
  vi.useFakeTimers();
});
afterEach(async () => {
  await act(async () => root.unmount());
  parent.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete navigator.connection;
});
const requests = () => calls.filter(item => item.path === '/inbox');

test('prepared inbox paints while revalidation is blocked and never opens a thread', async () => {
  await go('/studio');
  await tick(300);
  expect(requests()).toHaveLength(1);
  read = () => new Promise(() => {});
  await go('/messages');
  expect(parent.textContent).toContain('private Bearer a');
  expect(parent.querySelector('[aria-busy]')).toBeNull();
  expect(calls.every(c => c.options.method === 'GET' && !c.path.startsWith('/inbox/'))).toBe(true);
});
test('early tap adopts one unfinished inbox request', async () => {
  const deferred = Promise.withResolvers();
  read = () => deferred.promise;
  await go('/studio');
  await tick(300);
  await go('/messages');
  expect(requests()).toHaveLength(1);
  await act(async () => deferred.resolve(inbox('arrived')));
  expect(parent.textContent).toContain('arrived');
});
test('new session cancels old speculative request and ignores late data', async () => {
  const late = Promise.withResolvers();
  read = () => late.promise;
  await go('/studio');
  await tick(300);
  await act(async () => auth.change('SIGNED_IN', user('b')));
  expect(requests()[0].options.signal.aborted).toBe(true);
  read = () => inbox('new user');
  await go('/messages');
  await act(async () => late.resolve(inbox('secret')));
  expect(parent.textContent).toContain('new user');
  expect(parent.textContent).not.toContain('secret');
  await act(async () => auth.change('SIGNED_OUT', null));
  expect(parent.textContent).not.toContain('new user');
});
test('background message event refreshes preview without read receipts', async () => {
  await go('/studio');
  await tick(300);
  read = () => inbox('newest');
  auth.events.changed();
  auth.events.changed();
  await tick(160);
  expect(requests()).toHaveLength(2);
  read = () => new Promise(() => {});
  await go('/messages');
  expect(parent.textContent).toContain('newest');
});
test('permission denial removes prepared rows', async () => {
  await go('/studio');
  await tick(300);
  read = () => Response.json({error:'Access denied'}, {status:403});
  await go('/messages');
  expect(parent.textContent).toContain('Access denied');
  expect(parent.textContent).not.toContain('private');
});
test('data saver disables speculative requests but keeps direct reads', async () => {
  Object.defineProperty(navigator,'connection',{configurable:true,value:{saveData:true}});
  await go('/studio');
  await tick(3000);
  expect(requests()).toHaveLength(0);
  await go('/messages');
  expect(requests()).toHaveLength(1);
});
test('no session means no private requests', async () => {
  auth.current = null;
  await go('/studio');
  await tick(3000);
  expect(calls).toHaveLength(0);
});
test('joining a room cancels pending prefetch and does not start another', async () => {
  read = () => new Promise(() => {});
  await go('/studio');
  await tick(300);
  await go('/studio/join');
  await tick(3000);
  expect(requests()[0].options.signal.aborted).toBe(true);
  expect(requests()).toHaveLength(1);
});
test('cancelled result cannot overwrite a newer response', async () => {
  const cache = new Map();
  const old = Promise.withResolvers();
  const pending = warmRead(cache, '/inbox', () => old.promise);
  cancelWarm(cache);
  await warmRead(cache,'/inbox',async () => ({threads:[]}));
  old.resolve({threads:['old']});
  await pending;
  expect(cache.get('/inbox').data.threads).toEqual([]);
});
test('keeps an unsent draft for its thread only and clears it on account switch', async () => {
  await go('/messages?to=amy');
  const field = parent.querySelector('textarea');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'unsent');
    field.dispatchEvent(new Event('input',{ bubbles:true }));
  });
  await go('/studio');
  await go('/messages?to=amy');
  expect(parent.querySelector('textarea').value).toBe('unsent');
  await act(async () => auth.change('SIGNED_IN',user('b')));
  expect(parent.querySelector('textarea').value).toBe('');
});
test('failed warm read retries once on demand', async () => {
  const deferred = Promise.withResolvers();
  read = () => deferred.promise;
  await go('/studio');
  await tick(300);
  await go('/messages');
  read = () => inbox('retry worked');
  await act(async () => deferred.reject(new Error('offline')));
  expect(requests()).toHaveLength(2);
  expect(parent.textContent).toContain('retry worked');
});
test('the foreground inbox stays in flight beyond the background fallback', async () => {
  const deferred = Promise.withResolvers();
  read = () => deferred.promise;
  await go('/studio');
  await tick(300);
  await go('/messages');
  await tick(2600);
  expect(requests()).toHaveLength(1);
  expect(requests()[0].options.signal.aborted).toBe(false);
  await act(async () => deferred.resolve(inbox('slow success')));
  expect(parent.textContent).toContain('slow success');
});

test('a stalled lobby inbox does not block the feed or duplicate reads', async () => {
  const deferred = Promise.withResolvers();
  read = () => deferred.promise;
  await go('/studio');
  await tick(550);
  expect(requests()).toHaveLength(1);
  expect(calls.filter(c => c.path === '/posts?feed=for-you&pageSize=10&includeViewer=1')).toHaveLength(1);
  expect(requests()[0].options.signal.aborted).toBe(false);
  await go('/messages');
  await act(async () => deferred.resolve(inbox('caught up')));
  expect(requests()).toHaveLength(1);
  expect(parent.textContent).toContain('caught up');
});

test('friend search filters locally and links to a new chat without sending', async () => {
  const friend = {name:'Mary Jones',handle:'mary-id',username:'mary'};
  const original = globalThis.fetch;
  let lookups = 0;
  vi.stubGlobal('fetch', async (url, options) => {
    if (!String(url).endsWith('/friends/picker')) return original(url,options);
    expect(options.headers.Authorization).toBe('Bearer a');
    lookups++;
    return Response.json({ friends:[friend,{name:'Alice',handle:'alice'}], more:false });
  });
  await go('/messages');
  const dialog = parent.querySelector('dialog');
  dialog.showModal = () => dialog.setAttribute('open', '');
  await act(async () => parent.querySelector('[aria-haspopup="dialog"]').click());
  const field = dialog.querySelector('input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'@mar');
    field.dispatchEvent(new Event('input',{ bubbles:true }));
  });
  await tick(300);
  expect(dialog.querySelectorAll('a')).toHaveLength(1);
  expect(dialog.querySelector('a').getAttribute('href')).toBe('/messages?to=mary-id');
  expect(lookups).toBe(1);
  expect(calls.every(c => c.options.method === 'GET')).toBe(true);
  await act(async () => auth.change('SIGNED_OUT',null));
  expect(parent.querySelector('dialog')).toBeNull();
});
