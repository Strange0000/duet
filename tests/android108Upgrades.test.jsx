// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canShareImageNatively,
  handleNativeBackButton,
  resetNativeBackExitTimer,
  shareImageWithNativeSheet,
} from '../src/services/nativePlatform';
import { AndroidFirstScreen } from '../src/components/AndroidFirstScreen';

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
  },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }),
    getLaunchUrl: vi.fn().mockResolvedValue(null),
    exitApp: vi.fn(),
  },
}));

let container;
let root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  resetNativeBackExitTimer();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => { root.unmount(); });
  }
  container?.remove();
  delete window.DuetNative;
});

describe('Android 1.0.8 back button & native image share', () => {
  it('closes IG bottom sheet, voice sheet, notifications, and sidebar before history back', () => {
    const sheetClick = vi.fn();
    const docSheet = {
      querySelector: (sel) => (sel === '.ig-sheet-backdrop' ? { click: sheetClick } : null),
    };
    expect(handleNativeBackButton({ canGoBack: true }, { document: docSheet })).toBe('closed-sheet');
    expect(sheetClick).toHaveBeenCalledTimes(1);

    const voiceClick = vi.fn();
    const docVoice = {
      querySelector: (sel) => {
        if (sel === '.room-voice-popover:not([hidden])') return {};
        if (sel.includes('.room-voice-popover .room-panel-close')) return { click: voiceClick };
        return null;
      },
    };
    expect(handleNativeBackButton({ canGoBack: true }, { document: docVoice })).toBe('closed-voice');
    expect(voiceClick).toHaveBeenCalledTimes(1);

    const notifClick = vi.fn();
    const docNotif = {
      querySelector: (sel) => (sel === '.room-notifications' ? { querySelector: () => ({ click: notifClick }) } : null),
    };
    expect(handleNativeBackButton({ canGoBack: true }, { document: docNotif })).toBe('closed-notifications');
    expect(notifClick).toHaveBeenCalledTimes(1);

    const sidebarClick = vi.fn();
    const docSidebar = {
      querySelector: (sel) => (sel.includes('data-sidebar-open="true"') ? { click: sidebarClick } : null),
    };
    expect(handleNativeBackButton({ canGoBack: true }, { document: docSidebar })).toBe('closed-sidebar');
    expect(sidebarClick).toHaveBeenCalledTimes(1);
  });

  it('returns to Listen tab from secondary Android room tabs', () => {
    const listenClick = vi.fn();
    const doc = {
      querySelector: (sel) => {
        if (sel === '.duet-android-room[data-android-tab]') {
          return {
            getAttribute: () => 'queue',
            querySelector: () => ({ click: listenClick }),
          };
        }
        return null;
      },
    };
    expect(handleNativeBackButton({ canGoBack: true }, { document: doc })).toBe('room-listen-tab');
    expect(listenClick).toHaveBeenCalledTimes(1);
  });

  it('requires a double-back within 2s before exiting at root', () => {
    const exitApp = vi.fn();
    const dispatchEvent = vi.fn();
    const deps = {
      document: { querySelector: () => null },
      window: { history: { length: 1 }, dispatchEvent },
      exitApp,
      now: vi.fn().mockReturnValueOnce(1000).mockReturnValueOnce(2200),
    };
    expect(handleNativeBackButton({ canGoBack: false }, deps)).toBe('exit-confirm');
    expect(exitApp).not.toHaveBeenCalled();
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    expect(handleNativeBackButton({ canGoBack: false }, deps)).toBe('exit');
    expect(exitApp).toHaveBeenCalledTimes(1);
  });

  it('bridges native FileProvider QR image share cleanly', () => {
    expect(canShareImageNatively()).toBe(false);
    const shareImageDataUrl = vi.fn().mockReturnValue(true);
    window.DuetNative = { shareImageDataUrl };
    expect(canShareImageNatively()).toBe(true);
    const ok = shareImageWithNativeSheet({
      dataUrl: 'data:image/png;base64,AAA=',
      filename: 'duet-room-ABC234-qr.png',
      title: 'Join room',
      text: 'https://duet-music-app.pages.dev/room/ABC234',
    });
    expect(ok).toBe(true);
    expect(shareImageDataUrl).toHaveBeenCalledWith(
      'data:image/png;base64,AAA=',
      'duet-room-ABC234-qr.png',
      'Join room',
      'https://duet-music-app.pages.dev/room/ABC234',
    );
  });
});

describe('Android 1.0.8 UI, UX & version', () => {
  it('supports one-tap Paste and live counter on Join room screen', async () => {
    const readText = vi.fn().mockResolvedValue('ab-c 234');
    Object.defineProperty(navigator, 'clipboard', {
      value: { readText },
      configurable: true,
    });
    await act(async () => {
      root.render(<AndroidFirstScreen onGuest={vi.fn()} onJoinCode={vi.fn()} />);
    });
    const joinNav = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Join a room with code'));
    await act(async () => { joinNav.click(); });
    expect(container.querySelector('.afs-code-count')?.textContent).toBe('0/6');
    const pasteBtn = container.querySelector('.afs-paste-btn');
    await act(async () => { pasteBtn.click(); });
    expect(readText).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.afs-code-input')?.value).toBe('ABC234');
    expect(container.querySelector('.afs-code-count')?.textContent).toBe('6/6');

    readText.mockResolvedValueOnce('https://duet-music-app.pages.dev/room/XYZ789?ref=share');
    await act(async () => { pasteBtn.click(); });
    expect(container.querySelector('.afs-code-input')?.value).toBe('XYZ789');
  });

  it('ships version 1.0.10 / 409, FileProvider bridge, R8 keep rule, and contrast/eq fixes', () => {
    const gradle = readFileSync('android/app/build.gradle', 'utf8');
    expect(gradle).toContain("appVersionName = '1.0.10'");
    expect(gradle).toContain('appVersionCode = 409');

    const proguard = readFileSync('android/app/proguard-rules.pro', 'utf8');
    expect(proguard).toContain('in.sumitjaiswal.duet.DuetNativeBridge');

    const notifs = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/DuetNotifications.java', 'utf8');
    expect(notifs).toContain('builder.setOnlyAlertOnce(true);');
    expect(notifs).toContain('GROUP_ALERT_ALL');

    const bridge = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/DuetNativeBridge.java', 'utf8');
    expect(bridge).toContain('public boolean shareImageDataUrl(');
    expect(bridge).toContain('FileProvider.getUriForFile');

    const roomCss = readFileSync('src/components/RoomAndroid.css', 'utf8');
    expect(roomCss).toContain('#047857 !important');
    expect(roomCss).toContain('.room-android-eq[data-playing="true"] i');
    expect(roomCss).toContain('.room-android-mini-next');

    const settingsCss = readFileSync('src/components/AppSettingsSections.css', 'utf8');
    expect(settingsCss).toContain('body:has(.duet-android-room:not([data-android-tab="player"]) .room-android-mini) .duet-update-banner');
    expect(settingsCss).toContain('.duet-offline-bar');
    expect(settingsCss).toContain('.duet-exit-toast');
  });

  it('ships Duet logo status icon, notification artwork helper, MessagingStyle, and action icons', () => {
    const ic = readFileSync('android/app/src/main/res/drawable/ic_notification.xml', 'utf8');
    expect(ic).toContain('viewportWidth="64"');
    expect(ic).toContain('Duet synchronized equalizer logo mark');

    const artwork = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/DuetNotificationArtwork.java', 'utf8');
    expect(artwork).toContain('static Bitmap duetLogoTile(');
    expect(artwork).toContain('static Bitmap circlePhotoAvatar(');
    expect(artwork).toContain('static Bitmap circleInitialAvatar(');
    expect(artwork).toContain('static Bitmap roundedArtworkTile(');

    const notifs = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/DuetNotifications.java', 'utf8');
    expect(notifs).toContain('NotificationCompat.MessagingStyle');
    expect(notifs).toContain('setColor(accentColor)');
    expect(notifs).toContain('setGroup(groupKeyFor(');
    expect(notifs).toContain('payload.put("kind", type)');

    const media = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/DuetMediaService.java', 'utf8');
    expect(media).toContain('R.drawable.ic_pip_previous');
    expect(media).toContain('R.drawable.ic_pip_next');
    expect(media).toContain('DuetNotificationArtwork.roundedArtworkTile(');

    const screen = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/DuetScreenShareService.java', 'utf8');
    expect(screen).toContain('R.drawable.ic_notif_close');
    expect(screen).toContain('DuetNotificationArtwork.duetLogoTile(');

    const notifJs = readFileSync('src/services/androidNotifications.js', 'utf8');
    expect(notifJs).toContain("kind: 'chat'");
    expect(notifJs).toContain("kind: 'karaoke'");
    expect(notifJs).toContain("kind: 'message'");
  });

  it('includes 1.0.9 bugfixes: no trampoline, IME insets, FGS mic check, Release upload', () => {
    const receiver = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/DuetNotificationActionReceiver.java', 'utf8');
    expect(receiver).not.toContain('startActivity(');

    const notifs = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/DuetNotifications.java', 'utf8');
    expect(notifs).toContain('PendingIntent.getActivity(');
    expect(notifs).toContain('cancelledTokens');

    const main = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java', 'utf8');
    expect(main).toContain('handleNotificationIntent(');
    expect(main).not.toContain('return WindowInsetsCompat.CONSUMED;');
    expect(main).toContain('if (screenShareActive)');

    const media = readFileSync('android/app/src/main/java/in/sumitjaiswal/duet/DuetMediaService.java', 'utf8');
    expect(media).toContain('RECORD_AUDIO');
    expect(media).toContain('private volatile boolean stopped = false;');

    const wf = readFileSync('.github/workflows/android-apk.yml', 'utf8');
    expect(wf).toContain('Publish APK to GitHub Release');
    expect(wf).toContain('--latest=false');
  });
});
