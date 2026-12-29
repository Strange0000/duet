// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { matchesMood } from '../src/services/moodFilter';
import { mergePage } from '../src/components/LoadMore';
import { partyExpired } from '../src/components/ScheduledParties';

const account = vi.hoisted(() => ({ impl: null, mayHave: true }));
vi.mock('../src/services/accountClient', () => ({
  accountsAvailable: true,
  mayHaveSession: () => account.mayHave,
  accountClient: () => account.impl(),
  accountSessionToken: async () => undefined,
}));

it('mood chips actually filter by caption, song and genres (M7)', () => {
  const post = (text, song, genres = []) => ({ text, song, author: { genres } });
  expect(matchesMood(post('midnight drive'), 'Late night')).toBe(true);
  expect(matchesMood(post('morning run'), 'Late night')).toBe(false);
  expect(matchesMood(post('', { title: 'Blue in Green', artist: 'Miles' }, ['Vinyl']), 'Vinyl spins')).toBe(true);
  expect(matchesMood(post('new synthwave mix'), 'Synthwave')).toBe(true);
  expect(matchesMood(post('anything'), 'All vibes')).toBe(true);
});

it('mergePage appends a page without duplicating shifted rows (M8)', () => {
  const merged = mergePage([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }], (row) => row.id);
  expect(merged.map((row) => row.id)).toEqual(['a', 'b', 'c']);
});

it('party Join expires 24h after start when never joined (M11)', () => {
  const start = Date.parse('2026-12-20T18:00:00Z');
  const party = { startsAt: new Date(start).toISOString(), everJoined: false };
  expect(partyExpired(party, start + 60_000)).toBe(false);
  expect(partyExpired(party, start + 24 * 60 * 60 * 1000)).toBe(true);
  // Occupied / ever-joined rooms use the server-provided expiry instead.
  expect(partyExpired({ ...party, everJoined: true }, start + 48 * 60 * 60 * 1000)).toBe(false);
  expect(partyExpired({ ...party, expiresAt: new Date(start + 1000).toISOString() }, start + 2000)).toBe(true);
});

let container;
let root;
afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  root = null;
  account.mayHave = true;
  vi.useRealTimers();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

it('session load times out with a retry distinct from signed out (M9)', async () => {
  vi.useFakeTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // First attempt hangs forever (hung Supabase restore); retry resolves
  // signed-out, which must clear the error rather than keep posing as one.
  account.impl = () => new Promise(() => {});
  const { useCommunitySession, useCommunitySessionLoad } = await import('../src/services/communityClient');
  function Probe() {
    const session = useCommunitySession();
    const load = useCommunitySessionLoad();
    return <div>
      <span>{session === undefined ? 'loading' : session ? 'signed-in' : 'no-session'}</span>
      {load.error && <><p role="alert">{load.error}</p>
        <button type="button" onClick={() => load.retry?.()}>Retry loading account</button></>}
    </div>;
  }
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Probe />));
  expect(container.textContent).toContain('loading');
  expect(container.querySelector('[role="alert"]')).toBeNull();

  await act(async () => vi.advanceTimersByTimeAsync(12000));
  expect(container.textContent).toContain('no-session');
  expect(container.textContent).toContain('took too long');

  account.impl = async () => ({
    auth: {
      onAuthStateChange(callback) {
        queueMicrotask(() => callback('INITIAL_SESSION', null));
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
  });
  await act(async () => container.querySelector('button').click());
  expect(container.textContent).toContain('no-session');
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it('deferred guest session picks up same-tab sign-in (Inbox after Android login)', async () => {
  vi.useFakeTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // StudioActivity mounts as a guest (deferGuest): no stored session, so the
  // auth SDK is not loaded yet. Signing in on the Android first screen then
  // writes the token in this same tab — no `storage` event fires here.
  account.mayHave = false;
  account.impl = async () => ({
    auth: {
      onAuthStateChange(callback) {
        queueMicrotask(() => callback('INITIAL_SESSION', { user: { id: 'u1' }, access_token: 'tok' }));
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
  });
  const { useCommunitySession } = await import('../src/services/communityClient');
  function Probe() {
    const session = useCommunitySession({ deferGuest: true });
    return <span>{session === undefined ? 'loading' : session ? 'signed-in' : 'no-session'}</span>;
  }
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Probe />));
  expect(container.textContent).toContain('no-session');

  account.mayHave = true; // token now stored by the same-tab sign-in
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(container.textContent).toContain('signed-in');
});
