// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePublicOrigin } from '../src/desktop/desktop.js';
import { shareCommunityPath } from '../src/services/communityClient';
import { canUseSpotify, spotifyAuthProblem } from '../src/utils/spotifyAuth';
import { resolveAuthIntent } from '../src/components/AccountPage';
import ListeningHistory from '../src/components/ListeningHistory';
import LiveRooms from '../src/components/LiveRooms';
import CommunityProfile from '../src/components/CommunityProfile';
import CommunityInbox from '../src/components/CommunityInbox';
import ScheduledParties from '../src/components/ScheduledParties';
import PlaylistImport from '../src/components/PlaylistImport';
import { SongNoteComposer, SongNoteList, noteRequest } from '../src/components/SongNotes';
import { StudioActivity } from '../src/services/studioActivity';
import { getLiveRooms } from '../src/services/apiClient';
import { requestParties } from '../src/services/partyClient';

const authState = vi.hoisted(() => ({ session: null }));
vi.mock('../src/services/accountClient', () => ({
  accountsAvailable: true,
  mayHaveSession: () => Boolean(authState.session),
  accountClient: async () => ({ auth: { onAuthStateChange(callback) {
    callback('INITIAL_SESSION', authState.session);
    return { data: { subscription: { unsubscribe() {} } } };
  } } }),
  requestAccount: vi.fn(async () => ({})),
  saveAccountProfile: vi.fn(async () => ({})),
  onAccountProfileSaved: () => () => {},
}));
vi.mock('../src/components/AccountProfile', () => ({ default: () => <div>Account block</div> }));
vi.mock('../src/components/OfflineEmailSetting', () => ({ default: () => <div>Email notifications toggle</div> }));
vi.mock('../src/services/historyClient', () => ({
  groupHistory: () => ({}),
  requestHistory: vi.fn(async () => []),
}));
vi.mock('../src/services/apiClient', () => ({
  API_URL: '',
  SOCKET_URL: '',
  getLiveRooms: vi.fn(),
  searchMusicBackend: vi.fn(async () => ({ items: [] })),
}));
vi.mock('../src/services/partyClient', () => ({
  requestParties: vi.fn(),
  partyLocalTime: (value) => value,
  partyPushSubscription: vi.fn(async () => null),
}));

let node, root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  authState.session = null;
  localStorage.clear();
  sessionStorage.clear();
  node = document.createElement('div');
  document.body.append(node);
  root = createRoot(node);
});
afterEach(() => {
  window.history.replaceState({}, '', '/');
  act(() => root.unmount());
  node.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete window.Capacitor;
});
const buttons = (label) => [...node.querySelectorAll('button')].filter((b) => b.textContent.includes(label));
function setValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('bug 3: share links use the public origin on Android/desktop', () => {
  it('resolves origins', () => {
    expect(resolvePublicOrigin({ native: true, origin: 'https://localhost' }))
      .toBe('https://duet-music-app.pages.dev');
    expect(resolvePublicOrigin({ desktop: true, origin: 'tauri://localhost' }))
      .toBe('https://duet-music-app.pages.dev');
    expect(resolvePublicOrigin({ origin: 'https://example.com' })).toBe('https://example.com');
  });
  it('copies a public link inside the Android WebView', async () => {
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    delete navigator.share;
    await shareCommunityPath('/profile/sumit');
    expect(writeText).toHaveBeenCalledWith('https://duet-music-app.pages.dev/profile/sumit');
  });
});

describe('bug 21: expired / non-Premium Spotify is unusable', () => {
  it('checks expiry and product', () => {
    const now = 1_000_000;
    expect(canUseSpotify({ accessToken: 't', expiresAt: now - 1, user: { product: 'premium' } }, now)).toBe(false);
    expect(canUseSpotify({ accessToken: 't', expiresAt: now + 3_600_000, user: { product: 'free' } }, now)).toBe(false);
    expect(canUseSpotify({ accessToken: 't', expiresAt: now + 3_600_000, user: { product: 'premium' } }, now)).toBe(true);
    expect(spotifyAuthProblem({ accessToken: 't', expiresAt: now - 1 }, now)).toBe('expired');
  });
});

describe('bug 15: auth intent is preserved and validated', () => {
  it('resolves create/join and rejects off-site values', () => {
    expect(resolveAuthIntent('?next=/studio/create')).toBe('/studio/create');
    expect(resolveAuthIntent('?intent=join')).toBe('/studio/join');
    expect(resolveAuthIntent('?next=https://evil.example')).toBe('/studio');
    expect(resolveAuthIntent('')).toBe('/studio');
  });
});

describe('settings 1.0.33: home groups -> group pages -> tabs, logout last', () => {
  it('groups only, one Log out last, delete + email + privacy in their tabs', async () => {
    localStorage.setItem('duet_listener_profile', JSON.stringify({ name: 'Guest', color: 'purple' }));
    localStorage.setItem('duet-android-guest', '1');
    await act(async () => root.render(
      <ListeningHistory view="settings" onBack={() => {}} onReplay={async () => {}} />));
    for (const group of ['Account', 'Appearance', 'Notifications', 'Playback',
      'Privacy & Storage', 'App', 'Help']) {
      expect(buttons(group).length).toBeGreaterThan(0);
    }
    expect(buttons('Log out')).toHaveLength(1);
    // Account -> Security: delete needs confirmation; profile survives first tap.
    await act(async () => buttons('Account')[0].click());
    await act(async () => buttons('Security')[0].click());
    expect(node.textContent).toContain('Email notifications toggle');
    expect(node.textContent).toContain('Account block');
    await act(async () => buttons('Delete guest profile on this device')[0].click());
    expect(localStorage.getItem('duet_listener_profile')).toBeTruthy();
    expect(node.textContent).toContain('cannot be undone');
    await act(async () => buttons('Cancel')[0].click());
    // Back home; search "email" keeps Account visible.
    await act(async () => buttons('Settings')[0].click());
    const search = node.querySelector('input[type="search"]');
    await act(async () => setValue(search, 'email'));
    expect(buttons('Account').length).toBeGreaterThan(0);
    await act(async () => setValue(search, ''));
    // Privacy & Storage -> Privacy expands real info.
    await act(async () => buttons('Privacy & Storage')[0].click());
    await act(async () => buttons('View')[0].click());
    expect(node.textContent).toContain('On this device: guest profile');
  });
});

describe('bugs 18/19/24: guest profile on web', () => {
  it('plain layout, Share + sign-in, confirmed post delete', async () => {
    localStorage.setItem('duet_listener_profile', JSON.stringify({ name: 'Guest', color: 'purple' }));
    localStorage.setItem('duet_local_posts', JSON.stringify([
      { id: 'p1', text: 'hello', track: '', createdAt: new Date().toISOString() }]));
    await act(async () => root.render(<CommunityProfile />));
    expect(node.querySelector('main').className).not.toContain('ig-profile-page');
    expect(buttons('Share Duet')).toHaveLength(1);
    expect([...node.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/sign-in')).toBe(true);
    const del = node.querySelector('button[aria-label="Delete item"]');
    await act(async () => del.click());
    expect(node.textContent).toContain('hello');
    await act(async () => buttons('Confirm delete')[0].click());
    expect(node.textContent).not.toContain('hello');
  });
});

describe('bugs 19/20: notifications tap-to-read and clear confirm', () => {
  it('marks read on tap and confirms clear', async () => {
    authState.session = { user: { id: 'u1' }, access_token: 'token' };
    const entry = {
      id: 'like-1', type: 'like', postId: 'post1', unread: true,
      actor: { handle: 'fan', name: 'Fan' }, createdAt: new Date().toISOString(),
    };
    let read = false;
    const fetcher = vi.fn(async (url, options = {}) => {
      if (options.method === 'PUT') { read = true; return { ok: true, status: 204, json: async () => ({}) }; }
      if (options.method === 'DELETE') return { ok: true, status: 204, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ entries: [{ ...entry, unread: !read }] }) };
    });
    vi.stubGlobal('fetch', fetcher);
    await act(async () => root.render(
      <StudioActivity><CommunityInbox activity /></StudioActivity>));
    expect(node.textContent).toContain('liked your post');
    const row = [...node.querySelectorAll('a')].find((a) => a.textContent.includes('liked your post'));
    await act(async () => row.click());
    expect(fetcher.mock.calls.some(([url, options]) => String(url).includes('/activity/read') && options?.method === 'PUT')).toBe(true);
    expect(node.textContent).not.toContain('Mark all as read');
    await act(async () => buttons('Clear notifications')[0].click());
    expect(fetcher.mock.calls.some(([, options]) => options?.method === 'DELETE')).toBe(false);
    await act(async () => buttons('Confirm clear')[0].click());
    expect(fetcher.mock.calls.some(([, options]) => options?.method === 'DELETE')).toBe(true);
  });
});

describe('bug 27: song notes need a track; delete confirms', () => {
  it('hides composer without version and never POSTs undefined', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await act(async () => root.render(
      <SongNoteComposer session={{ roomCode: 'ABC234', sessionToken: 't' }} version={undefined} getSecond={() => 0} />));
    expect(node.textContent).toContain('Play a song to add a note');
    await expect(noteRequest({ roomCode: 'ABC234', sessionToken: 't' }, undefined, '', { method: 'POST', data: {} }))
      .rejects.toThrow(/Play a song first/);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('confirms note deletion', async () => {
    const fetcher = vi.fn(async () => ({ ok: true, status: 204, json: async () => ({}) }));
    vi.stubGlobal('fetch', fetcher);
    const notes = [{ id: 'n1', second: 3, text: 'hi', authorName: 'Guest', authorColor: 'purple', authorId: 'me' }];
    await act(async () => root.render(
      <SongNoteList notes={notes} session={{ roomCode: 'ABC234', sessionToken: 't', participantId: 'me' }} version={2} />));
    await act(async () => buttons('Delete note')[0].click());
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => buttons('Confirm delete')[0].click());
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('bug 31: scheduled form resets and cannot double-submit', () => {
  it('one POST, cleared form, share invite for the created party', async () => {
    let resolveCreate;
    requestParties.mockImplementation((path, options) => {
      if (options?.method === 'POST') return new Promise((resolve) => { resolveCreate = resolve; });
      return Promise.resolve({ parties: [] });
    });
    await act(async () => root.render(<ScheduledParties />));
    const title = node.querySelector('input[name="title"]');
    const date = node.querySelector('input[name="date"]');
    const time = node.querySelector('input[name="time"]');
    await act(async () => { setValue(title, 'Friday room'); date.value = '2027-01-08'; time.value = '20:00'; });
    const submit = buttons('Plan party')[0];
    await act(async () => { submit.click(); submit.click(); });
    expect(requestParties.mock.calls.filter(([, o]) => o?.method === 'POST')).toHaveLength(1);
    await act(async () => resolveCreate({
      party: { roomId: 'ABC234', title: 'Friday room', startsAt: '2027-01-08T20:00:00.000Z' },
      sessionToken: 'host-token',
    }));
    expect(title.value).toBe('');
    expect(date.value).toBe('');
    expect(buttons('Share invite')).toHaveLength(1);
    // Editing the form again clears the stale share invite.
    await act(async () => setValue(title, 'Another room'));
    expect(buttons('Share invite')).toHaveLength(0);
  });
});

describe('bug 28: playlist import keeps failed tracks selected', () => {
  it('partial failure keeps only failures checked', async () => {
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
    const entries = [
      { track: { id: '1', title: 'Added song', artist: 'A' } },
      { track: { id: '2', title: 'Failed song', artist: 'B' } },
    ];
    const payload = `${JSON.stringify({ result: { entries } })}\n`;
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      body: new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode(payload));
        controller.close();
      } }),
    })));
    const onAdd = vi.fn(async () => ({
      ok: true, added: 1, failures: [{ title: 'Failed song', reason: 'Already in the queue.' }],
    }));
    await act(async () => root.render(<PlaylistImport onAdd={onAdd} onDone={() => {}} />));
    await act(async () => node.querySelector('button[aria-label="Import playlist"]').click());
    const link = node.querySelector('input[type="url"]');
    await act(async () => setValue(link, 'https://www.youtube.com/playlist?list=PL1234567890'));
    await act(async () => buttons('Import')[0].click());
    await act(async () => buttons('Add 2 Songs')[0].click());
    const boxes = [...node.querySelectorAll('input[type="checkbox"]')];
    expect(boxes.map((box) => box.checked)).toEqual([false, true]);
    expect(node.textContent).toContain('stay selected');
    expect(node.innerHTML).not.toContain('border-green');
  });
});

describe('bug 33: live rooms keep last good list on a failed poll', () => {
  it('shows stale note instead of hiding rooms', async () => {
    vi.useFakeTimers();
    try {
      getLiveRooms
        .mockResolvedValueOnce([{ roomCode: 'ROOM22', roomName: 'Weeknight', listenerCount: 2, track: { title: 'Tonight', artist: 'Studio' } }])
        .mockRejectedValue(new Error('offline'));
      await act(async () => root.render(<LiveRooms onJoin={() => {}} />));
      expect(node.textContent).toContain('Weeknight');
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(node.textContent).toContain('Weeknight');
      expect(node.textContent).toContain('last loaded list');
    } finally {
      vi.useRealTimers();
    }
  });
});
