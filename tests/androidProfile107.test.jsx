// @vitest-environment jsdom
// Duet-native Android profile (replaces the old Instagram-clone layout).
// Verifies own, other, and guest profiles are music-first, minimal, and
// free of Instagram clutter (no story ring, highlights, + badge, camera
// empty state, icon-only tabs, duplicate About tab, or IG white/black clone).
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CommunityProfile from '../src/components/CommunityProfile';

const authState = vi.hoisted(() => ({ session: null }));
vi.mock('../src/utils/androidApp', () => ({ isAndroidApp: () => true }));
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

const own = {
  handle: 'yamsum', username: 'yamsum', name: 'YamSum Gaming', bio: 'Late-night synth listener',
  genres: ['Synthwave', 'Indie'], counts: { posts: 2, followers: 10, following: 5 },
};
const other = {
  handle: 'friend', username: 'friend', name: 'Friend', bio: 'hi',
  genres: ['Pop'], counts: { posts: 2, followers: 3, following: 4 }, following: false,
};

let node, root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  authState.session = null;
  localStorage.clear();
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const path = String(url);
    const data = path.includes('/me') ? { profile: own }
      : path.includes('/rooms') ? { rooms: [], hasMore: false }
      : path.includes('/profiles/friend') ? { profile: other }
      : path.includes('/posts') ? { posts: [], hasMore: false }
      : {};
    return { ok: true, status: 200, json: async () => data };
  }));
  node = document.createElement('div');
  document.body.append(node);
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  node.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete window.Capacitor;
});

async function render(element) {
  await act(async () => root.render(element));
  await act(async () => {});
}

describe('Duet-native Android profile redesign', () => {
  it('own signed-in profile: music-first hero, labelled Rooms/Moments/Saved tabs, zero IG clutter', async () => {
    authState.session = { user: { id: 'u1' }, access_token: 'token' };
    await render(<CommunityProfile />);
    const main = node.querySelector('main');
    expect(main.className).toContain('duet-profile');
    expect(main.className).toContain('duet-android-profile');
    expect(main.dataset.profileKind).toBe('own');

    // No Instagram chrome
    expect(node.querySelector('.ig-profile-highlights')).toBeNull();
    expect(node.querySelector('.ig-avatar-ring')).toBeNull();
    expect(node.querySelector('.ig-avatar-plus')).toBeNull();
    expect(node.querySelector('.ig-profile-topbar')).toBeNull();
    expect(node.querySelector('.ig-person-add')).toBeNull();

    // Clean top bar with direct Settings link
    expect(node.querySelector('header.duet-profile-bar a[href="/settings"]')).toBeTruthy();

    // Editorial listener hero
    expect(node.querySelector('.duet-profile-name').textContent).toBe('YamSum Gaming');
    expect(node.querySelector('.duet-profile-handle').textContent).toBe('@yamsum');
    expect(node.querySelector('.duet-profile-bio').textContent).toContain('Late-night synth listener');
    expect([...node.querySelectorAll('.duet-profile-genres li')].map((el) => el.textContent)).toEqual(['Synthwave', 'Indie']);
    expect([...node.querySelectorAll('.duet-profile-stats button')].map((b) => b.textContent)).toEqual([
      '10Followers', '5Following', '2Moments',
    ]);

    // 2 calm actions
    const actions = node.querySelector('.duet-profile-actions');
    expect(actions.textContent).toContain('Edit profile');
    expect(actions.textContent).toContain('Share');

    // Compact Duet listening shortcuts (no fake highlight circles)
    const shortcuts = [...node.querySelectorAll('.duet-profile-shortcuts a')].map((a) => a.textContent);
    expect(shortcuts).toEqual(['History', 'Recap', 'Scheduled']);

    // Labelled pill tabs, Rooms active by default, no duplicate About tab
    const tabButtons = [...node.querySelectorAll('nav.duet-profile-tabs button')];
    expect(tabButtons.map((b) => b.textContent)).toEqual(['Rooms', 'Moments', 'Saved']);
    expect(tabButtons[0].getAttribute('aria-pressed')).toBe('true');

    // Music-first empty state for Rooms
    expect(node.querySelector('.duet-profile-empty').textContent).toContain('No rooms hosted yet');
    expect(node.querySelector('.duet-profile-empty a[href="/studio/create"]')).toBeTruthy();
  });

  it('other listener profile: clean header with Share + Compare, Follow + Message, Rooms/Moments tabs', async () => {
    authState.session = { user: { id: 'u1' }, access_token: 'token' };
    await render(<CommunityProfile handle="friend" />);
    const main = node.querySelector('main');
    expect(main.dataset.profileKind).toBe('other');
    expect(node.querySelector('.duet-profile-handle').textContent).toBe('@friend');
    expect(node.querySelector('.duet-profile-bar button[aria-label="Share profile"]')).toBeTruthy();
    expect(node.querySelector('.duet-profile-bar a[href="/friends?with=friend"]')).toBeTruthy();
    expect(node.querySelector('.duet-profile-shortcuts')).toBeNull();

    const actions = node.querySelector('.duet-profile-actions');
    expect(actions.textContent).toContain('Follow');
    expect(actions.textContent).toContain('Message');

    const tabButtons = [...node.querySelectorAll('nav.duet-profile-tabs button')];
    expect(tabButtons.map((b) => b.textContent)).toEqual(['Rooms', 'Moments']);
  });

  it('guest profile: minimal hero with Create account/Log in up front, Song notes & Saved tabs, no Drafts or duplicate footer card', async () => {
    localStorage.setItem('duet_listener_profile', JSON.stringify({ name: 'Guest', username: 'guest1', color: 'purple' }));
    await render(<CommunityProfile />);
    const main = node.querySelector('main');
    expect(main.className).toContain('duet-profile');
    expect(main.dataset.profileKind).toBe('guest');
    expect(node.querySelector('.ig-profile-highlights')).toBeNull();
    expect(node.querySelector('.ig-avatar-ring')).toBeNull();
    expect(node.querySelector('.ig-guest-signin')).toBeNull();
    expect(node.querySelector('.duet-profile-stats')).toBeNull();

    expect(node.querySelector('.duet-profile-actions a[href="/sign-up"]')).toBeTruthy();
    expect(node.querySelector('.duet-profile-actions a[href="/sign-in"]')).toBeTruthy();
    expect(node.querySelector('a[href="/settings/profile"]').textContent).toContain('Edit guest profile');

    const tabButtons = [...node.querySelectorAll('nav.duet-profile-tabs button')];
    expect(tabButtons.map((b) => b.textContent)).toEqual(['Song notes', 'Saved']);
    expect(node.querySelector('.duet-profile-empty').textContent).toContain('No song notes yet');
  });

  it('DuetProfile.css uses Duet Atlantic/paper palette and no Instagram #000/#fff clone', () => {
    const css = readFileSync('src/components/DuetProfile.css', 'utf8');
    expect(css).toContain('--dp-bg: #f3f2ea');
    expect(css).toContain('--dp-bg: #0d1b2a');
    expect(css).toContain('--dp-accent: #274fca');
    expect(css).not.toContain('conic-gradient(from 210deg');
    const glass = readFileSync('src/glass-themes.css', 'utf8');
    expect(glass).not.toContain('--ig-bg: #ffffff');
    expect(glass).not.toContain('--ig-bg: #000000');
  });

  it('version is 1.0.10 / 409', () => {
    const gradle = readFileSync('android/app/build.gradle', 'utf8');
    expect(gradle).toContain("appVersionName = '1.0.10'");
    expect(gradle).toContain('appVersionCode = 409');
  });
});

describe('Listen light contrast + auto-PiP + shell invariants', () => {
  it('header/bottom nav paired with Android surface/ink, video no wash', () => {
    const css = readFileSync('src/components/RoomAndroid.css', 'utf8');
    expect(css).toContain('.room-mobile-nav {\n  background: var(--android-surface) !important;');
    expect(css).toContain('color: var(--android-muted) !important;');
    expect(css).toContain('.room-video:has(iframe) .studio-video-poster');
    expect(css).toContain('opacity: 1 !important;');
  });
  it('auto-PiP: manifest, auto-enter, sharing guard, room-state eligibility', () => {
    const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
    expect(manifest).toContain('android:supportsPictureInPicture="true"');
    const main = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java', 'utf8');
    expect(main).toContain('setAutoEnterEnabled(pipEligible && pipPlaying && !screenShareActive)');
    expect(main).toContain('onUserLeaveHint');
    expect(main).toContain('screenShareActive = true');
    const room = readFileSync('src/components/RoomView.jsx', 'utf8');
    expect(room).toContain('isPlaying: Boolean(currentTrack && (isPlaying || serverPlaying))');
  });
  it('sidebar drawer full-height opaque, appearance switch + theme row clear', () => {
    const css = readFileSync('src/glass-themes.css', 'utf8');
    expect(css).toContain('inset: 3.75rem 0 0');
    expect(css).toContain('.studio-application[data-sidebar-open="true"] .studio-mobile-dock');
    const shell = readFileSync('src/components/StudioShell.jsx', 'utf8');
    expect(shell).toContain('role="switch"');
    expect(shell).toContain('aria-checked={appearance === \'dark\'}');
    expect(shell).toContain('Off — light mode');
    expect(shell).toContain('studio-sidebar-theme-swatch');
    expect(shell).toContain('backdropConfig.name');
    expect(shell).toContain('data-android-profile={androidProfile || undefined}');
  });
  it('bell Mark all read covers activity + DMs, hidden when all read', () => {
    const activity = readFileSync('src/services/studioActivity.jsx', 'utf8');
    expect(activity).toContain('async function markAllRead()');
    expect(activity).toContain("'/activity/read'");
    expect(activity).toContain("'/read'");
    expect(activity).toContain('unread: false');
    const inbox = readFileSync('src/components/CommunityInbox.jsx', 'utf8');
    expect(inbox).toContain('>Mark all read</button>');
    expect(inbox).toContain('unreadCount > 0');
    expect(inbox).toContain('(dmUnread || 0)');
  });
});
