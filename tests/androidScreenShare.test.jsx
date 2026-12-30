// @vitest-environment jsdom
// 1.0.6 real Android screen share: native MediaProjection capture ->
// bridge JPEG frames -> canvas track -> LiveKit screen_share publish.
// Sumit, 2026-12-30: "Screen share fix" (banner-only was not enough).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import RoomScreen from '../src/components/RoomScreen.jsx';
import {
  createScreenCanvasTrack,
  isDataSaverOn,
  nativeScreenShareBridge,
} from '../src/utils/androidScreenShare.js';

describe('androidScreenShare util', () => {
  it('detects the native bridge only when start/stop exist', () => {
    expect(nativeScreenShareBridge({})).toBeNull();
    expect(nativeScreenShareBridge({ DuetNative: { startScreenShare: () => {} } })).toBeNull();
    const bridge = { startScreenShare: () => {}, stopScreenShare: () => {} };
    expect(nativeScreenShareBridge({ DuetNative: bridge })).toBe(bridge);
    expect(nativeScreenShareBridge({
      DuetNative: { ...bridge, isScreenShareSupported: () => false },
    })).toBeNull();
  });

  it('reads the existing data-saver toggle', () => {
    const storage = { getItem: (k) => (k === 'duet-data-saver' ? '1' : null) };
    expect(isDataSaverOn(storage)).toBe(true);
    expect(isDataSaverOn({ getItem: () => '0' })).toBe(false);
    expect(isDataSaverOn(null)).toBe(false);
  });

  it('canvas track draws frames, coalesces while decoding, stops cleanly', () => {
    const drawn = [];
    const ctx = {
      fillStyle: '', font: '', textAlign: '',
      fillRect: vi.fn(), fillText: vi.fn(),
      drawImage: vi.fn((img, x, y, w, h) => drawn.push([img.src, w, h])),
    };
    const mst = new EventTarget();
    mst.kind = 'video';
    mst.stop = vi.fn();
    mst.requestFrame = vi.fn();
    const canvas = {
      width: 0, height: 0,
      getContext: () => ctx,
      captureStream: vi.fn(() => ({ getVideoTracks: () => [mst] })),
    };
    const images = [];
    class FakeImage {
      constructor() { images.push(this); }
      set src(value) { this._src = value; }
      get src() { return this._src; }
    }
    const track = createScreenCanvasTrack({
      width: 540, height: 1170,
      doc: { createElement: () => canvas },
      ImageCtor: FakeImage,
    });
    expect(canvas.width).toBe(540);
    expect(canvas.captureStream).toHaveBeenCalledWith(0);
    expect(track.mediaStreamTrack).toBe(mst);

    track.drawFrame('AAA');
    track.drawFrame('BBB'); // decoding: coalesced
    track.drawFrame('CCC'); // latest wins
    expect(images).toHaveLength(1);
    images[0].onload();
    expect(drawn).toEqual([['data:image/jpeg;base64,AAA', 540, 1170]]);
    expect(images).toHaveLength(2);
    expect(images[1].src).toBe('data:image/jpeg;base64,CCC');
    images[1].onload();
    expect(mst.requestFrame).toHaveBeenCalled();

    track.stop();
    expect(mst.stop).toHaveBeenCalledOnce();
    track.drawFrame('DDD');
    expect(images).toHaveLength(2);
  });
});

describe('RoomScreen Android native share', () => {
  let host; let root; let room; let local; let events; let bridge; let mst;

  const nativeEvent = async (detail) => {
    await act(async () => {
      window.dispatchEvent(new CustomEvent('duet:native-screen-share', { detail }));
    });
  };

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true, value: {}, // Android WebView: no getDisplayMedia
    });
    bridge = {
      isScreenShareSupported: () => true,
      startScreenShare: vi.fn(),
      stopScreenShare: vi.fn(),
    };
    window.DuetNative = bridge;
    mst = new EventTarget();
    mst.kind = 'video';
    mst.stop = vi.fn();
    mst.requestFrame = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillStyle: '', font: '', textAlign: '',
      fillRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn(),
    });
    HTMLCanvasElement.prototype.captureStream = vi.fn(() => ({
      getVideoTracks: () => [mst],
    }));
    events = {};
    local = {
      createScreenTracks: vi.fn(),
      publishTrack: vi.fn(async () => ({})),
      unpublishTrack: vi.fn(async () => ({})),
    };
    room = {
      localParticipant: local,
      remoteParticipants: new Map(),
      on: (k, v) => { events[k] = v; },
      off: (k) => { delete events[k]; },
    };
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<RoomScreen room={room} />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    delete window.DuetNative;
    delete window.__duetScreenFrame;
    delete navigator.mediaDevices;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  async function startSharing() {
    await act(async () => host.querySelector('.screen-start').click());
    expect(bridge.startScreenShare).toHaveBeenCalledWith(false);
    await nativeEvent({ state: 'started', width: 540, height: 1170, fps: 15 });
  }

  it('tap share -> consent -> publishes canvas track as screen_share, live UI', async () => {
    await startSharing();
    expect(local.createScreenTracks).not.toHaveBeenCalled();
    expect(local.publishTrack).toHaveBeenCalledWith(mst, expect.objectContaining({
      source: 'screen_share',
      screenShareEncoding: { maxBitrate: 1500000, maxFramerate: 15 },
    }));
    expect(typeof window.__duetScreenFrame).toBe('function');
    const icon = host.querySelector('.screen-start');
    expect(icon.dataset.screenState).toBe('live');
    expect(icon.getAttribute('aria-label')).toBe('Stop sharing screen');
    expect(document.querySelector('.screen-stop').textContent)
      .toContain('Sharing your screen · Stop');
  });

  it('data saver lowers bitrate/fps and is passed to native', async () => {
    localStorage.setItem('duet-data-saver', '1');
    await act(async () => host.querySelector('.screen-start').click());
    expect(bridge.startScreenShare).toHaveBeenCalledWith(true);
    await nativeEvent({ state: 'started', width: 360, height: 780, fps: 8 });
    expect(local.publishTrack).toHaveBeenCalledWith(mst, expect.objectContaining({
      screenShareEncoding: { maxBitrate: 600000, maxFramerate: 8 },
    }));
  });

  it('consent denied shows honest error, publishes nothing', async () => {
    await act(async () => host.querySelector('.screen-start').click());
    await nativeEvent({ state: 'denied' });
    expect(local.publishTrack).not.toHaveBeenCalled();
    expect(document.querySelector('[role=alert]').textContent)
      .toContain('Screen sharing cancelled');
    expect(host.querySelector('.screen-start').dataset.screenState).toBe('idle');
  });

  it('stop from the app stops native capture and unpublishes', async () => {
    await startSharing();
    await act(async () => document.querySelector('.screen-stop').click());
    expect(bridge.stopScreenShare).toHaveBeenCalled();
    expect(local.unpublishTrack).toHaveBeenCalledWith(mst);
    expect(mst.stop).toHaveBeenCalled();
    expect(window.__duetScreenFrame).toBeUndefined();
    expect(document.querySelector('.screen-stop')).toBeNull();
  });

  it('notification stop / system revoke (native stopped) unpublishes', async () => {
    await startSharing();
    await nativeEvent({ state: 'stopped', reason: 'revoked' });
    expect(local.unpublishTrack).toHaveBeenCalledWith(mst);
    expect(document.querySelector('.screen-stop')).toBeNull();
    expect(host.querySelector('.screen-start').dataset.screenState).toBe('idle');
  });

  it('leaving the room (unmount) stops native capture', async () => {
    await startSharing();
    bridge.stopScreenShare.mockClear();
    await act(async () => root.unmount());
    expect(bridge.stopScreenShare).toHaveBeenCalled();
    // Remount a fresh root so afterEach unmount stays valid.
    root = createRoot(host);
    await act(async () => root.render(<div />));
  });

  it('late consent approval after in-app cancel does not orphan capture', async () => {
    await act(async () => host.querySelector('.screen-start').click());
    // Cancel while consent dialog is open.
    await act(async () => document.querySelector('.screen-stop').click());
    bridge.stopScreenShare.mockClear();
    await nativeEvent({ state: 'started', width: 540, height: 1170 });
    expect(bridge.stopScreenShare).toHaveBeenCalled();
    expect(local.publishTrack).not.toHaveBeenCalled();
  });
});

describe('native screen share wiring (manifest + Java guards)', () => {
  const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  const service = readFileSync(
    'android/app/src/main/java/in/sumitjaiswal/duet/DuetScreenShareService.java', 'utf8');
  const activity = readFileSync(
    'android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java', 'utf8');
  const bridge = readFileSync(
    'android/app/src/main/java/in/sumitjaiswal/duet/DuetNativeBridge.java', 'utf8');

  it('manifest declares mediaProjection FGS + permission', () => {
    expect(manifest).toContain('android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION');
    expect(manifest).toContain('android:name=".DuetScreenShareService"');
    expect(manifest).toContain('android:foregroundServiceType="mediaProjection"');
  });

  it('Android 14 order: FGS before getMediaProjection, callback before VirtualDisplay', () => {
    expect(service.indexOf('startForeground(NOTIFICATION_ID'))
      .toBeLessThan(service.indexOf('manager.getMediaProjection('));
    expect(service.indexOf('registerCallback(projectionCallback'))
      .toBeLessThan(service.indexOf('projection.createVirtualDisplay('));
    expect(service).toContain('FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION');
    expect(service).toContain('VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR');
  });

  it('consent every session, user choice on Android 14+, stop action in notification', () => {
    expect(activity).toContain('createScreenCaptureIntent');
    expect(activity).toContain('createConfigForUserChoice');
    expect(activity).toContain('REQ_SCREEN_SHARE');
    expect(service).toContain('"Stop sharing"');
    expect(service).toContain('setOngoing(true)');
  });

  it('bridge exposes start/stop to JS', () => {
    expect(bridge).toContain('public void startScreenShare(boolean dataSaver)');
    expect(bridge).toContain('public void stopScreenShare()');
    expect(bridge).toContain('public boolean isScreenShareSupported()');
  });
});
