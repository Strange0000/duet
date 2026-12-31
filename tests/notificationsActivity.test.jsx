// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CommunityInbox from '../src/components/CommunityInbox';
import { StudioActivity } from '../src/services/studioActivity';

// Regression (H1): /activity returns { entries }, but Activity guarded on a
// thread's { peer, messages }, so the bell popover and /notifications were
// stuck on "Loading…" forever.
vi.mock('../src/services/accountClient', () => ({
  accountsAvailable: true,
  mayHaveSession: () => true,
  accountClient: async () => ({ auth: { onAuthStateChange(callback) {
    callback('SIGNED_IN', { user: { id: 'first' }, access_token: 'first-token' });
    return { data: { subscription: { unsubscribe() {} } } };
  } } }),
  requestAccount: vi.fn(),
  onAccountProfileSaved: () => () => {},
}));

let node, root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  node = document.createElement('div');
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const response = (data) => ({ ok: true, status: 200, json: async () => data });
const entry = {
  id: 'invite-TEST22-test', type: 'roomInvite', roomCode: 'TEST22', unread: true,
  actor: { handle: 'test', name: 'Test' }, createdAt: new Date().toISOString(),
};
const button = (label) => [...node.querySelectorAll('button')].find((b) => b.textContent === label);

it('renders activity entries with mark-all/clear instead of Loading…', async () => {
  let read = false;
  const fetcher = vi.fn(async (url, options = {}) => {
    if (String(url).includes('/activity/read')) { read = true; return { ok: true, status: 204 }; }
    if (String(url).includes('/inbox')) return response({ threads: [] });
    return response({ entries: [{ ...entry, unread: !read }] });
  });
  vi.stubGlobal('fetch', fetcher);
  await act(async () => root.render(
    <StudioActivity><CommunityInbox activity /></StudioActivity>));
  expect(node.textContent).not.toContain('Loading…');
  expect(node.textContent).toContain('Test');
  expect(node.textContent).toContain('invited you to a listening room');
  expect(button('Clear notifications')).toBeTruthy();
  await act(async () => button('Mark all read').click());
  const readCall = fetcher.mock.calls.find(([url]) => String(url).includes('/activity/read'));
  expect(readCall).toBeTruthy();
  expect(readCall[1].method).toBe('PUT');
  expect(button('Mark all read')).toBeUndefined();
});

it('renders the empty state when there are no entries', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ entries: [] })));
  await act(async () => root.render(
    <StudioActivity><CommunityInbox activity /></StudioActivity>));
  expect(node.textContent).not.toContain('Loading…');
  expect(node.textContent).toContain('You’re all caught up.');
  expect(button('Clear notifications').disabled).toBe(true);
});

it('tapping one notification marks only that entry read, not older/newer ones', async () => {
  const newer = { ...entry, id: 'follow-new', type: 'follow', roomCode: undefined,
    createdAt: '2026-12-31T10:00:00.000Z' };
  const older = { ...entry, id: 'follow-old', type: 'follow', roomCode: undefined,
    createdAt: '2026-12-30T10:00:00.000Z' };
  const readIds = new Set();
  const fetcher = vi.fn(async (url, options = {}) => {
    if (String(url).includes('/activity/read')) {
      readIds.add(JSON.parse(options.body).entryId);
      return { ok: true, status: 204 };
    }
    if (String(url).includes('/inbox')) return response({ threads: [] });
    return response({ entries: [newer, older].map((item) => (
      { ...item, unread: !readIds.has(item.id) })) });
  });
  vi.stubGlobal('fetch', fetcher);
  await act(async () => root.render(
    <StudioActivity><CommunityInbox activity /></StudioActivity>));
  const rows = [...node.querySelectorAll('a.social-inbox-row')];
  expect(rows).toHaveLength(2);
  // Tap the older entry; the newer one must stay unread.
  await act(async () => rows[1].click());
  const readCall = fetcher.mock.calls.find(([url]) => String(url).includes('/activity/read'));
  expect(readCall).toBeTruthy();
  expect(JSON.parse(readCall[1].body)).toEqual({
    entryId: 'follow-old', createdAt: '2026-12-30T10:00:00.000Z',
  });
  const after = [...node.querySelectorAll('a.social-inbox-row')];
  expect(after[0].dataset.unread).toBe('true');
  expect(after[1].dataset.unread).toBe('false');
  expect(button('Mark all read')).toBeTruthy();
});
