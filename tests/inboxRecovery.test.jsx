// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OfflineEmailSetting from '../src/components/OfflineEmailSetting';
import CommunityInbox from '../src/components/CommunityInbox';

const auth = vi.hoisted(() => ({ request: vi.fn(), change: null }));
vi.mock('../src/services/accountClient', () => ({
  accountsAvailable: true,
  mayHaveSession: () => true,
  accountClient: async () => ({ auth: { onAuthStateChange(callback) {
    auth.change = session => callback('SIGNED_IN', session);
    auth.change({ user: { id: 'first' }, access_token: 'first-token' });
    return { data: { subscription: { unsubscribe() {} } } };
  } } }),
  requestAccount: auth.request,
  onAccountProfileSaved: () => () => {},
}));
vi.mock('../src/components/CommunityPage', () => ({ CommunityAvatar: () => null, profilePath: () => '/profile' }));

let node, root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  node = document.createElement('div');
  root = createRoot(node);
  auth.request.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('retries a failed email setting and drops it on account switch or logout', async () => {
  auth.request.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({ enabled: true })
    .mockResolvedValueOnce({ enabled: false }).mockResolvedValueOnce({ enabled: true });
  await act(async () => root.render(<OfflineEmailSetting />));
  expect(node.textContent).toContain('Retry email settings');
  await act(async () => node.querySelector('button').click());
  expect(node.querySelector('button').getAttribute('aria-checked')).toBe('true');
  await act(async () => auth.change({ user: { id: 'second' }, access_token: 'second-token' }));
  expect(node.querySelector('button').getAttribute('aria-checked')).toBe('false');
  await act(async () => node.querySelector('button').click());
  expect(auth.request).toHaveBeenLastCalledWith('second-token', 'email-alerts', { method: 'PUT', body: { enabled: true } });
  act(() => auth.change(null));
  expect(node.textContent).toBe('');
});

const peer = { handle: 'test', name: 'Test' };
const message = { id: 'new', text: 'New message', mine: true, createdAt: new Date().toISOString() };
const response = data => ({ ok: true, json: async () => data });
const conversation = messages => response({ messages, canSend: true, peer });

it('does not mark messages as read if a response arrives in a background tab', async () => {
  history.replaceState(null, '', '/messages?to=test');
  let hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  let finish;
  const fetcher = vi.fn().mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(conversation([{ ...message, mine: false }])).mockResolvedValue({ status: 204 });
  vi.stubGlobal('fetch', fetcher);
  await act(async () => root.render(<CommunityInbox />));
  hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await act(async () => finish(conversation([{ ...message, mine: false }])));
  expect(fetcher).toHaveBeenCalledTimes(1);
  hidden = false;
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/read'))).toHaveLength(1);
});

it('shows an outgoing message immediately and restores the draft on failure', async () => {
  history.replaceState(null, '', '/messages?to=test');
  let fail;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(conversation([]))
    .mockReturnValueOnce(new Promise((_, reject) => { fail = reject; })));
  await act(async () => root.render(<CommunityInbox />));
  const input = node.querySelector('textarea');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, message.text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => node.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(node.querySelector('li[aria-busy]').textContent).toContain(message.text);
  await act(async () => fail(Error('Network disconnected')));
  expect(input.value).toBe(message.text);
  expect(node.querySelector('li[aria-busy]')).toBeNull();
});

it.each([false, true])('keeps one copy when a poll races a send, poll first %s', async pollFirst => {
  vi.useFakeTimers();
  history.replaceState(null, '', '/messages?to=test');
  let poll, send;
  let initial = true;
  const fetcher = vi.fn((url, options) => {
    if (url.includes('/friends/picker')) return Promise.resolve(response({ friends: [] }));
    if (options.method === 'POST') return new Promise(resolve => { send = resolve; });
    if (initial) { initial = false; return Promise.resolve(conversation([])); }
    return new Promise(resolve => { poll = resolve; });
  });
  vi.stubGlobal('fetch', fetcher);
  await act(async () => root.render(<CommunityInbox />));
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  const input = node.querySelector('textarea');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, message.text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => node.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  if (pollFirst) await act(async () => poll(conversation([message])));
  await act(async () => send(response({ message })));
  if (!pollFirst) await act(async () => poll(conversation([])));
  expect(node.querySelectorAll('li')).toHaveLength(1);
  expect(node.textContent).toContain(message.text);
});

it('shares unread activity between the bell and popover and resets it when cleared', async () => {
  const { StudioActivity } = await import('../src/services/studioActivity');
  const { NotificationBell } = await import('../src/components/StudioShell');
  const entry = { type: 'roomInvite', actor: peer, roomCode: 'TEST22', createdAt: message.createdAt };
  const fetcher = vi.fn().mockResolvedValueOnce(response({ entries: [
    { ...entry, id: 'a', unread: true }, { ...entry, id: 'b', unread: false },
  ] })).mockResolvedValueOnce({ status: 204 }).mockResolvedValueOnce(response({ entries: [] }));
  vi.stubGlobal('fetch', fetcher);
  await act(async () => root.render(<StudioActivity><NotificationBell /></StudioActivity>));
  const bell = node.querySelector('button');
  expect(bell.getAttribute('aria-label')).toBe('Notifications, 1 unread');
  await act(async () => bell.click());
  await act(async () => vi.dynamicImportSettled());
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => [...node.querySelectorAll('button')].find(b => b.textContent === 'Clear notifications').click());
  // Destructive: clearing now asks for confirmation first.
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => [...node.querySelectorAll('button')].find(b => b.textContent === 'Confirm clear').click());
  expect(fetcher.mock.calls[1][1].method).toBe('DELETE');
  expect(bell.getAttribute('aria-label')).toBe('Notifications');
  expect(node.querySelector('.studio-alert-count')).toBeNull();
});
