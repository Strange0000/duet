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
  const fetcher = vi.fn()
    .mockResolvedValueOnce(response({ entries: [entry] }))
    .mockResolvedValueOnce({ ok: true, status: 204 })
    .mockResolvedValueOnce(response({ entries: [{ ...entry, unread: false }] }));
  vi.stubGlobal('fetch', fetcher);
  await act(async () => root.render(
    <StudioActivity><CommunityInbox activity /></StudioActivity>));
  expect(node.textContent).not.toContain('Loading…');
  expect(node.textContent).toContain('Test');
  expect(node.textContent).toContain('invited you to a listening room');
  expect(button('Clear notifications')).toBeTruthy();
  await act(async () => button('Mark all as read').click());
  expect(fetcher.mock.calls[1][0]).toContain('/activity/read');
  expect(fetcher.mock.calls[1][1].method).toBe('PUT');
  expect(button('Mark all as read')).toBeUndefined();
});

it('renders the empty state when there are no entries', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ entries: [] })));
  await act(async () => root.render(
    <StudioActivity><CommunityInbox activity /></StudioActivity>));
  expect(node.textContent).not.toContain('Loading…');
  expect(node.textContent).toContain('You’re all caught up.');
  expect(button('Clear notifications').disabled).toBe(true);
});
