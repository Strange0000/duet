// @vitest-environment jsdom
// 1.0.7: signed-in Android profile still looked like the old card.
// Root causes pinned here: header kept social-card (glass card rules
// outranked the transparent header), guest !important actions grid
// leaked into signed-in actions, and proof only rendered guest.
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
  handle: 'yamsum', username: 'yamsum', name: 'YamSum Gaming', bio: '',
  genres: [], counts: { posts: 0, followers: 0, following: 1 },
};
const other = {
  handle: 'friend', username: 'friend', name: 'Friend', bio: 'hi',
  genres: [], counts: { posts: 2, followers: 3, following: 4 }, following: false,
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

describe('Android profile layout (1.0.7)', () => {
  it('signed-in own profile: IG layout, no card, no bell/gear, stats one row', async () => {
    authState.session = { user: { id: 'u1' }, access_token: 'token' };
    await render(<CommunityProfile />);
    const main = node.querySelector('main');
    expect(main.className).toContain('duet-android-profile');
    expect(main.dataset.profileKind).toBe('own');
    const header = node.querySelector('.ig-profile-header');
    expect(header).toBeTruthy();
    expect(header.className).not.toContain('social-card');
    // Approved IG design: handle without @, create + menu, no bell/gear.
    expect(header.querySelector('.ig-profile-handle-btn').textContent).toContain('yamsum');
    expect(header.textContent).not.toContain('@yamsum');
    expect(header.textContent).toContain('YamSum Gaming');
    expect(header.querySelector('button[aria-label="Create"]')).toBeTruthy();
    expect(header.querySelector('button[aria-label="Menu"]')).toBeTruthy();
    expect(header.querySelector('a[href="/notifications"], a[href="/settings"]')).toBeNull();
    expect(header.querySelector('.ig-avatar-plus')).toBeTruthy();
    const stats = [...node.querySelectorAll('.ig-profile-stats button')];
    expect(stats.map((b) => b.textContent)).toEqual(['0posts', '0followers', '1following']);
    const actions = node.querySelector('.ig-profile-actions');
    expect(actions.textContent).toContain('Edit profile');
    expect(actions.textContent).toContain('Share profile');
    expect(actions.querySelector('a.ig-person-add[href="/friends"]')).toBeTruthy();
    const highlights = node.querySelector('.ig-profile-highlights');
    expect(highlights.textContent).toContain('History');
    expect(highlights.textContent).toContain('Recap');
    expect(highlights.textContent).toContain('Scheduled');
    expect(highlights.textContent).toContain('New');
    const tabButtons = [...node.querySelectorAll('nav.ig-profile-tabs button')];
    expect(tabButtons.map((b) => b.getAttribute('aria-label'))).toEqual(['Posts', 'Rooms', 'Saved', 'About']);
    expect(tabButtons.every((b) => b.textContent === '')).toBe(true);
    // IG empty state: camera circle copy + create link, no mock bio/link.
    expect(node.querySelector('.ig-empty-state').textContent).toContain('No posts yet');
    expect(node.querySelector('.ig-empty-cta').getAttribute('href')).toBe('/community');
    expect(node.textContent).not.toContain('Music rooms');
    expect(node.textContent).not.toContain('duet-music-app.pages.dev');
  });

  it('menu and create sheets open real destinations', async () => {
    authState.session = { user: { id: 'u1' }, access_token: 'token' };
    await render(<CommunityProfile />);
    await act(async () => node.querySelector('button[aria-label="Menu"]').click());
    const sheet = node.querySelector('.ig-sheet');
    expect(sheet.textContent).toContain('Settings');
    expect(sheet.querySelector('a[href="/settings"]')).toBeTruthy();
    expect(sheet.querySelector('a[href="/notifications"]')).toBeTruthy();
    expect(sheet.querySelector('a[href="/settings/notifications"]')).toBeTruthy();
    await act(async () => node.querySelector('.ig-sheet-backdrop').click());
    expect(node.querySelector('.ig-sheet')).toBeNull();
    await act(async () => node.querySelector('button[aria-label="Create"]').click());
    expect(node.querySelector('.ig-sheet a[href="/community"]').textContent).toContain('New post');
    expect(node.querySelector('.ig-sheet a[href="/studio/create"]')).toBeTruthy();
  });

  it('other user profile: same Android IG layout', async () => {
    authState.session = { user: { id: 'u1' }, access_token: 'token' };
    await render(<CommunityProfile handle="friend" />);
    const main = node.querySelector('main');
    expect(main.className).toContain('duet-android-profile');
    expect(main.dataset.profileKind).toBe('other');
    expect(node.querySelector('.ig-profile-header').className).not.toContain('social-card');
    expect(node.querySelector('.ig-profile-handle-label').textContent).toBe('friend');
    expect(node.querySelector('button[aria-label="More options"]')).toBeTruthy();
    expect(node.querySelector('.ig-avatar-plus')).toBeNull();
    expect([...node.querySelectorAll('.ig-profile-stats button')]).toHaveLength(3);
    const actions = node.querySelector('.ig-profile-actions');
    expect(actions.textContent).toContain('Follow');
    expect(actions.textContent).toContain('Message');
    expect(actions.querySelector('a.ig-person-add[href="/friends"]')).toBeTruthy();
    expect(node.querySelector('.ig-profile-highlights')).toBeNull();
  });

  it('guest profile: Android IG layout, guest actions scoped', async () => {
    localStorage.setItem('duet_listener_profile', JSON.stringify({ name: 'Guest', username: 'guest1', color: 'purple' }));
    await render(<CommunityProfile />);
    const main = node.querySelector('main');
    expect(main.className).toContain('duet-android-profile');
    expect(main.className).toContain('guest-profile-page');
    expect(main.dataset.profileKind).toBe('guest');
    expect(node.querySelector('.ig-profile-header').className).not.toContain('social-card');
    expect(node.querySelector('.ig-profile-handle-btn').textContent).toContain('guest1');
    expect(node.querySelector('button[aria-label="Create"]')).toBeTruthy();
    expect(node.querySelector('button[aria-label="Menu"]')).toBeTruthy();
    expect(node.querySelector('.ig-avatar-plus')).toBeTruthy();
    expect(node.querySelector('.ig-guest-signin').textContent).toContain('Keep this profile everywhere');
    expect(node.querySelector('.ig-guest-signin a[href="/sign-up"]')).toBeTruthy();
    expect(node.querySelector('.ig-guest-signin a[href="/sign-in"]')).toBeTruthy();
  });

  it('CSS: guest !important actions grid cannot leak into signed-in profile', () => {
    const css = readFileSync('src/glass-themes.css', 'utf8');
    expect(css).toContain('#root .guest-profile-page .ig-profile-actions');
    expect(css).not.toMatch(/#root \.ig-profile-actions \{\s*display: grid !important/);
    expect(css).toContain('#root .studio-application .duet-android-profile .ig-profile-header');
    expect(css).toContain('grid-template-columns: 1fr 1fr');
  });

  it('version is 1.0.7+ / 406+', () => {
    const gradle = readFileSync('android/app/build.gradle', 'utf8');
    const nameMatch = gradle.match(/appVersionName = '(\d+\.\d+\.\d+)'/);
    const codeMatch = gradle.match(/appVersionCode = (\d+)/);
    expect(nameMatch).toBeTruthy();
    expect(Number(codeMatch?.[1])).toBeGreaterThanOrEqual(406);
  });
});

describe('Listen light contrast + auto-PiP (1.0.7)', () => {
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
  it('profile tabs icon-only, flat IG CSS scoped to Android profile', () => {
    const css = readFileSync('src/glass-themes.css', 'utf8');
    expect(css).toContain('[data-android-profile="true"]');
    expect(css).toContain('--ig-bg: #ffffff');
    expect(css).toContain('--ig-bg: #000000');
    expect(css).toContain('conic-gradient(from 210deg, #7c3aed, #db2777, #f59e0b, #7c3aed)');
    expect(css).toContain('.studio-application[data-android-profile="true"] .studio-app-toolbar');
    const profile = readFileSync('src/components/CommunityProfile.jsx', 'utf8');
    expect(profile).toContain("['rooms', 'Rooms', Radio]");
    expect(profile).not.toContain('social-card ig-profile-header');
    const shell = readFileSync('src/components/StudioShell.jsx', 'utf8');
    expect(shell).toContain('data-android-profile={androidProfile || undefined}');
    expect(shell).toContain('studio-dock-avatar');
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
