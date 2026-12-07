// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import StudioShell from '../src/components/StudioShell';
import { NotificationList } from '../src/components/CommunityInbox';

vi.mock('../src/services/communityClient', async importOriginal => ({
  ...await importOriginal(),
  useCommunitySession: () => ({ access_token: 'test', user: { id: 'listener' } }),
}));
vi.mock('../src/services/features', () => ({
  useDestinationEnabled: () => () => true,
  useFeature: key => key !== 'community',
}));

it('counts visible unread notifications while closed and updates after read and clear', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div');
  const root = createRoot(el);
  const invite = { id: 'a', actor: { name: 'A' }, type: 'roomInvite', roomCode: 'ABCDEF', createdAt: new Date().toISOString(), unread: true };
  let entries = [invite, { ...invite, id: 'b', type: 'like', postId: 'hidden' }, { ...invite, id: 'c', unread: false }];
  vi.stubGlobal('fetch', vi.fn(async (_, opts) => {
    if (opts.method === 'PUT') entries = entries.map(entry => ({ ...entry, unread: false }));
    if (opts.method === 'DELETE') entries = [];
    return Response.json({ entries });
  }));
  const badge = () => el.querySelector('.studio-unread-count')?.textContent;
  const click = async label => act(async () => [...el.querySelectorAll('button')].find(b => b.textContent === label).click());
  try {
    await act(async () => root.render(<StudioShell path="/studio"><NotificationList /></StudioShell>));
    expect(badge()).toBe('1');
    entries.unshift({ ...invite, id: 'd' });
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(badge()).toBe('2');
    await click('Mark all as read');
    expect(badge()).toBeUndefined();
    entries.unshift({ ...invite, id: 'e' });
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(badge()).toBe('1');
    await click('Clear notifications');
    expect(badge()).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
