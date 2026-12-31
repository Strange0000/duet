// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { notifyAndroidUpdate, UPDATE_NOTIFIED_KEY } from '../src/services/nativePlatform.js';
import { buildNotificationPayload } from '../src/services/androidNotifications.js';
import { mergeKnownPage } from '../src/components/CommunityInbox.jsx';

const read = (p) => readFileSync(`${process.cwd()}/${p}`, 'utf8');
const update = { latestVersion: '1.0.27', downloadUrl: 'https://duet-music-app.pages.dev/downloads/Duet.apk' };

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

describe('batch C2/C3 update notification marking', () => {
  it('does not mark notified when permission is denied, then shows after grant', () => {
    const storage = fakeStorage();
    const bridge = {
      notificationPermissionState: vi.fn(() => 'denied'),
      requestNotificationPermission: vi.fn(),
      showUpdateNotification: vi.fn(),
    };
    expect(notifyAndroidUpdate(update, { storage, bridge, prefs: { all: true } })).toBe(false);
    expect(bridge.showUpdateNotification).not.toHaveBeenCalled();
    expect(storage.map.has(UPDATE_NOTIFIED_KEY)).toBe(false);

    bridge.notificationPermissionState.mockReturnValue('granted');
    expect(notifyAndroidUpdate(update, { storage, bridge, prefs: { all: true } })).toBe(true);
    expect(bridge.showUpdateNotification).toHaveBeenCalledWith(update.latestVersion, update.downloadUrl);
    expect(storage.map.get(UPDATE_NOTIFIED_KEY)).toBe('1.0.27');
    // Once per version after it actually showed.
    expect(notifyAndroidUpdate(update, { storage, bridge, prefs: { all: true } })).toBe(false);
    expect(bridge.showUpdateNotification).toHaveBeenCalledTimes(1);
  });

  it('master switch off stops update notification without marking', () => {
    const storage = fakeStorage();
    const bridge = {
      notificationPermissionState: vi.fn(() => 'granted'),
      requestNotificationPermission: vi.fn(),
      showUpdateNotification: vi.fn(),
    };
    expect(notifyAndroidUpdate(update, { storage, bridge, prefs: { all: false } })).toBe(false);
    expect(bridge.showUpdateNotification).not.toHaveBeenCalled();
    expect(storage.map.has(UPDATE_NOTIFIED_KEY)).toBe(false);
    expect(notifyAndroidUpdate(update, { storage, bridge, prefs: { all: true } })).toBe(true);
  });

  it('native side guards permission, master switch, disabled app/channel before marking', () => {
    const java = read('android/app/src/main/java/in/sumitjaiswal/duet/DuetNotifications.java');
    const showUpdate = java.slice(java.indexOf('public static void showUpdate'));
    const markAt = showUpdate.indexOf('putString("notifiedVersion"');
    for (const guard of ['POST_NOTIFICATIONS', 'toggleEnabled(appContext, "all")',
      'areNotificationsEnabled()', 'IMPORTANCE_NONE']) {
      expect(showUpdate.indexOf(guard)).toBeGreaterThan(-1);
      expect(showUpdate.indexOf(guard)).toBeLessThan(markAt);
    }
    expect(java).toContain('cancel(UPDATE_NOTIFICATION_ID)');
    const main = read('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java');
    expect(main).toContain('onRequestPermissionsResult');
    expect(main).toContain('DuetUpdateWorker.checkNow(this)');
    expect(main).toContain('REQ_NOTIFICATION_PERMISSION');
  });
});

describe('batch C1 reset form routing', () => {
  it('App turns /?reset=1 into a recovery account return', () => {
    const app = read('src/App.jsx');
    expect(app).toContain("query.get('reset') === '1'");
    expect(app).toContain('recovery: true');
    const first = read('src/components/AndroidFirstScreen.jsx');
    expect(first).toContain('markPasswordRecoveryPending()');
    const account = read('src/components/AccountProfile.jsx');
    expect(account).toContain("mode === 'recovery'");
    expect(account).toContain('updateUser({ password })');
  });
});

describe('batch C4 single notification read', () => {
  it('JS notification payload carries entryId, not a through watermark', () => {
    const payload = buildNotificationPayload('follow', {
      actorName: 'Test', handle: 'test', entryId: 'follow-test',
      createdAt: '2026-12-31T00:00:00.000Z',
    }, { all: true, followers: true });
    expect(payload.markRead).toEqual({
      kind: 'activity', entryId: 'follow-test', createdAt: '2026-12-31T00:00:00.000Z',
    });
  });

  it('inbox tap marks only the tapped entry; mark-all stays separate', () => {
    const inbox = read('src/components/CommunityInbox.jsx');
    expect(inbox).toContain('body: { entryId: entry.id, createdAt: entry.createdAt }');
    expect(inbox).toContain('item.id === entry.id && item.createdAt === entry.createdAt');
    expect(inbox).toContain('Mark all read');
    const studio = read('src/services/studioActivity.jsx');
    expect(studio).toContain('entryId: markRead.entryId');
    expect(studio).toContain('async function markAllRead()');
    const java = read('android/app/src/main/java/in/sumitjaiswal/duet/DuetNotifications.java');
    expect(java).toContain('markRead.put("entryId"');
  });
});

describe('batch C5 update banner', () => {
  it('Download does not dismiss; Later does', () => {
    const banner = read('src/components/AndroidUpdateBanner.jsx');
    expect(banner).toContain('<a className="duet-update-download" href={update.downloadUrl}>');
    expect(banner).not.toContain('href={update.downloadUrl} onClick={dismiss}');
    expect(banner).toContain('duet-update-banner-dismiss" onClick={dismiss}');
  });
});

describe('suspected pagination retention', () => {
  const row = (id, at) => ({ id, createdAt: new Date(at).toISOString() });

  it('poll shifting first page does not drop the shifted-out row', () => {
    const known = [row('a', 1000), row('b', 2000), row('c', 3000)];
    const page = [row('b', 2000), row('c', 3000), row('d', 4000)];
    expect(mergeKnownPage(known, page).map((item) => item.id).sort())
      .toEqual(['a', 'b', 'c', 'd']);
  });

  it('fresh copy wins and deletions inside the window prune', () => {
    const known = [{ ...row('a', 1000), unread: true }, row('b', 2000), row('c', 3000)];
    const page = [{ ...row('b', 2000), unread: false }, row('d', 4000)];
    const merged = mergeKnownPage(known, page, { pruneWindow: true });
    expect(merged.map((item) => item.id).sort()).toEqual(['a', 'b', 'd']);
    expect(merged.find((item) => item.id === 'b').unread).toBe(false);
  });

  it('disjoint newer page resets instead of skipping a gap', () => {
    const known = [row('a', 1000), row('b', 2000)];
    const page = [row('x', 9000), row('y', 10000)];
    expect(mergeKnownPage(known, page)).toBe(page);
  });
});

describe('suspected guest saved + own profile cache', () => {
  it('guest saved delete asks for confirmation like posts', () => {
    const profile = read('src/components/CommunityProfile.jsx');
    expect(profile).not.toContain("activeTab === 'saved') removeItem");
    expect(profile).toContain('confirmDeleteId === item.id');
  });

  it('saving own profile purges stale profile caches', () => {
    const client = read('src/services/accountClient.js');
    expect(client).toContain("localStorage.removeItem('duet-profile-cache-' + result.accountId)");
    expect(client).toContain("key?.startsWith('duet-cache-')");
  });
});

describe('batch C version', () => {
  it('ships at least 1.0.30 / 429 (batch B superseded 1.0.28 / 427)', () => {
    const gradle = read('android/app/build.gradle');
    expect(gradle).toMatch(/appVersionName = '1\.0\.(3[0-9]|[4-9][0-9])'/);
    expect(Number(gradle.match(/appVersionCode = (\d+)/)[1])).toBeGreaterThanOrEqual(429);
  });
});
