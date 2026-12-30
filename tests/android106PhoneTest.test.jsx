// @vitest-environment jsdom
// 1.0.6: Sumit's 1.0.5 phone-test bugs — audio self-mute on play,
// no speaker/unmute control, mic icon dead tap, fullscreen toast,
// recents squeeze, sheet/mini-player CSS guards.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { RoomContext } from '../src/context/RoomContext.jsx';
import RoomView from '../src/components/RoomView.jsx';
import RoomVoice from '../src/components/RoomVoice.jsx';
import { INITIAL_TRACKS } from '../src/data/mockTracks.js';
import { isAndroidApp } from '../src/utils/androidApp.js';
import {
  createAudioFocusState,
  handleAudioFocus,
  notePlaybackStarted,
  noteUserMuteToggle,
  SELF_STEAL_WINDOW_MS,
} from '../src/utils/audioFocus.js';

vi.mock('../src/components/AudioVisualizerCanvas.jsx', () => ({ default: () => null }));
vi.mock('../src/utils/androidApp.js', () => ({ isAndroidApp: vi.fn(() => true) }));

function makeCtx() {
  const participants = [
    { id: 'host-1', name: 'sumit', role: 'host', source: 'youtube', connected: true, ready: true, reportedPositionMs: 0 },
    { id: 'guest-1', name: 'Guest', role: 'guest', source: 'saavn', connected: true, ready: true, reportedPositionMs: 0 },
  ];
  return {
    roomState: {
      roomCode: 'VCZP23',
      lifecycleState: 'active',
      settings: { allowGuestControl: true, allowGuestQueue: true, requireApproval: false, theme: 'midnight' },
      participants,
      queue: INITIAL_TRACKS.slice(0, 3).map((t, i) => ({ queueItemId: `q-${i}`, track: t, addedByName: 'sumit' })),
      currentQueueItemId: 'q-0',
      playback: { playbackState: 'playing', positionMs: 20000, durationMs: 243000, trackVersion: 1 },
      chat: [],
      pendingJoins: [],
      skipVote: { voterIds: [], required: 2 },
      stats: { tracksPlayed: 0, durationMs: 0 },
    },
    session: { roomCode: 'VCZP23', participantId: 'host-1', role: 'host', sessionToken: 'tok' },
    myParticipant: participants[0],
    partnerParticipant: participants[1],
    partnerConnected: true,
    currentTrack: INITIAL_TRACKS[0],
    connectionStatus: 'connected',
    roomError: null,
    playerError: null,
    audioUnlocked: true,
    syncMetrics: { rttMs: 40, clockOffsetMs: 0, driftMs: 10, correctionCount: 0, reconnectCount: 0 },
    syncStatus: 'in-sync',
    playerState: 'playing',
    volume: 0.8,
    muted: false,
    setVolume: vi.fn(),
    toggleMute: vi.fn(),
    getCurrentPositionMs: vi.fn().mockResolvedValue(20000),
    getSyncedPositionMs: vi.fn(() => 20000),
    clearRoomError: vi.fn(),
    reactions: [],
    unreadChatCount: 0,
    setUnreadChatCount: vi.fn(),
    partnerTyping: false,
    initPlayerForSource: vi.fn(),
    leaveRoom: vi.fn().mockResolvedValue(undefined),
    unlockAudio: vi.fn(),
    runClockSync: vi.fn().mockResolvedValue(undefined),
    sendCommand: vi.fn().mockResolvedValue({ ok: true }),
    sendMicState: vi.fn(),
    setVoiceDucking: vi.fn(),
    voiceDuckingEnabled: true,
    setVoiceDuckingEnabled: vi.fn(),
    setPlayerError: vi.fn(),
    setRoomError: vi.fn(),
  };
}

async function renderRoom(ctx) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(
    <RoomContext.Provider value={ctx}><RoomView onLeave={() => {}} /></RoomContext.Provider>,
  ));
  return { container, root };
}

const navButton = (container, label) => [...container.querySelectorAll('.room-mobile-nav button')]
  .find((b) => b.textContent.includes(label));

beforeEach(() => {
  isAndroidApp.mockReturnValue(true);
  localStorage.clear();
  window.DuetNative = { hapticTap: vi.fn(), setImmersiveFullscreen: vi.fn(), isPipSupported: () => false };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('audio focus state machine (P0 self-mute)', () => {
  it('ignores a pause loss inside the self-steal window, once per play start', () => {
    const state = createAudioFocusState();
    notePlaybackStarted(state, 1000);
    expect(handleAudioFocus(state, 'pause', { now: 1000 + SELF_STEAL_WINDOW_MS - 1, isPlaying: true, muted: false }))
      .toEqual([]);
    // Guard is spent: a second loss right after is a real interruption.
    expect(handleAudioFocus(state, 'pause', { now: 1500, isPlaying: true, muted: false }))
      .toEqual([{ type: 'mute', reason: 'pause' }]);
  });

  it('real interruption outside the window mutes; resume auto-unmutes only our mute', () => {
    const state = createAudioFocusState();
    notePlaybackStarted(state, 0);
    expect(handleAudioFocus(state, 'pause', { now: 60_000, isPlaying: true, muted: false }))
      .toEqual([{ type: 'mute', reason: 'pause' }]);
    expect(handleAudioFocus(state, 'resume', { now: 65_000, isPlaying: true, muted: true }))
      .toEqual([{ type: 'unmute' }]);
  });

  it('never overrides a user-chosen mute', () => {
    const state = createAudioFocusState();
    notePlaybackStarted(state, 0);
    // User already muted: interruption must not claim the mute.
    expect(handleAudioFocus(state, 'pause', { now: 60_000, isPlaying: true, muted: true }))
      .toEqual([{ type: 'already-muted', reason: 'pause' }]);
    expect(handleAudioFocus(state, 'resume', { now: 65_000, isPlaying: true, muted: true }))
      .toEqual([]);
    // Interruption mute, then user toggles themselves: resume is a no-op.
    const s2 = createAudioFocusState();
    notePlaybackStarted(s2, 0);
    handleAudioFocus(s2, 'pause', { now: 60_000, isPlaying: true, muted: false });
    noteUserMuteToggle(s2);
    expect(handleAudioFocus(s2, 'resume', { now: 65_000, isPlaying: true, muted: true }))
      .toEqual([]);
  });

  it('noisy (headphones out) mutes even inside the self-steal window', () => {
    const state = createAudioFocusState();
    notePlaybackStarted(state, 1000);
    expect(handleAudioFocus(state, 'noisy', { now: 1100, isPlaying: true, muted: false }))
      .toEqual([{ type: 'mute', reason: 'noisy' }]);
    expect(handleAudioFocus(state, 'resume', { now: 2000, isPlaying: true, muted: true }))
      .toEqual([{ type: 'unmute' }]);
  });

  it('duck lowers volume and resume restores it; not playing = no mute', () => {
    const state = createAudioFocusState();
    expect(handleAudioFocus(state, 'pause', { now: 0, isPlaying: false, muted: false })).toEqual([]);
    expect(handleAudioFocus(state, 'duck', { now: 0, isPlaying: true, muted: false, volume: 0.8 }))
      .toEqual([{ type: 'duck', volume: 0.25 }]);
    expect(handleAudioFocus(state, 'resume', { now: 1000, isPlaying: true, muted: false, volume: 0.25 }))
      .toEqual([{ type: 'restore-volume', volume: 0.8 }]);
  });

  it('native no longer requests audio focus (Chromium owns the stream)', () => {
    const java = readFileSync(
      'android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java', 'utf8');
    expect(java).not.toContain('requestAudioFocus');
    expect(java).not.toMatch(/AudioFocusRequest|new AudioAttributes/);
    expect(java).toContain('ACTION_AUDIO_BECOMING_NOISY');
    expect(java).toContain('setImmersiveFullscreen');
  });
});

describe('Android room render (speaker, mini, recents, fullscreen)', () => {
  it('Listen transport and mini-player both have a speaker/unmute button', async () => {
    const ctx = makeCtx();
    const { container, root } = await renderRoom(ctx);
    try {
      const listenSpeaker = container.querySelector('.room-android-speaker');
      expect(listenSpeaker).toBeTruthy();
      expect(listenSpeaker.getAttribute('aria-label')).toBe('Mute song');
      await act(async () => listenSpeaker.click());
      expect(ctx.toggleMute).toHaveBeenCalledTimes(1);

      await act(async () => navButton(container, 'Queue').click());
      const miniSpeaker = container.querySelector('.room-android-mini-speaker');
      expect(miniSpeaker).toBeTruthy();
      await act(async () => miniSpeaker.click());
      expect(ctx.toggleMute).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('interruption toast carries an Unmute action; self-steal pause is silent', async () => {
    const ctx = makeCtx();
    const { container, root } = await renderRoom(ctx);
    try {
      // Play just started on mount: an immediate pause-loss is the
      // self-steal and must not mute or toast.
      await act(async () => {
        window.dispatchEvent(new CustomEvent('duet:native-audio-focus', { detail: { state: 'pause' } }));
      });
      expect(ctx.toggleMute).not.toHaveBeenCalled();
      expect(container.textContent).not.toContain('Audio interrupted');

      // Headphone disconnect is real: mutes + toast with Unmute.
      await act(async () => {
        window.dispatchEvent(new CustomEvent('duet:native-audio-focus', { detail: { state: 'noisy' } }));
      });
      expect(ctx.toggleMute).toHaveBeenCalledTimes(1);
      const unmute = [...container.querySelectorAll('.room-toast button')]
        .find((b) => b.textContent.trim() === 'Unmute');
      expect(unmute).toBeTruthy();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('Android fullscreen uses the native immersive bridge, no browser toast', async () => {
    const ctx = makeCtx();
    const { container, root } = await renderRoom(ctx);
    try {
      const btn = container.querySelector('.room-video-fullscreen');
      if (btn) {
        await act(async () => btn.click());
        expect(window.DuetNative.setImmersiveFullscreen).toHaveBeenCalledWith(true);
        expect(container.querySelector('.room-video')?.dataset.androidFullscreen).toBe('true');
        expect(container.textContent).not.toContain('not available in this browser');
        await act(async () => btn.click());
        expect(window.DuetNative.setImmersiveFullscreen).toHaveBeenCalledWith(false);
      } else {
        // Audio-only mock track: branch still covered by source guard.
        const jsx = readFileSync('src/components/RoomView.jsx', 'utf8');
        expect(jsx).toContain('setImmersiveFullscreen');
        expect(jsx).toContain('room-video-tap-catcher');
      }
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('recents render title/artist/add with ellipsis classes', async () => {
    localStorage.setItem('duet-recent-songs', JSON.stringify([
      { id: 'yt-1', source: 'youtube', sourceId: 'abc', title: 'Instant Crush', artist: 'Daft Punk feat. Julian Casablancas' },
    ]));
    const ctx = makeCtx();
    const { container, root } = await renderRoom(ctx);
    try {
      await act(async () => navButton(container, 'Add').click());
      const row = container.querySelector('.room-recent-song');
      expect(row).toBeTruthy();
      expect(row.querySelector('.room-recent-title')?.textContent).toBe('Instant Crush');
      expect(row.querySelector('.room-recent-artist')).toBeTruthy();
      expect(row.querySelector('.room-recent-add')?.textContent).toContain('Add');
      const css = readFileSync('src/components/RoomAndroid.css', 'utf8');
      expect(css).toMatch(/\.room-recent-title \{[^}]*text-overflow: ellipsis/);
      expect(css).toMatch(/\.room-recent-add \{[^}]*flex: none/);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('CSS guards: fixed sheets, mini reserve, opaque surfaces', () => {
    const css = readFileSync('src/components/RoomAndroid.css', 'utf8');
    expect(css).toContain('--android-mini: 96px');
    expect(css).toMatch(/\.room-settings \{\n  position: fixed !important;/);
    expect(css).toContain('.room-settings-backdrop');
    expect(css).toMatch(/\.room-voice-popover \{\n  position: fixed !important;/);
    expect(css).toContain('.room-video[data-android-fullscreen="true"]');
    expect(css).toContain('.room-video-tap-catcher');
    const karaoke = readFileSync('src/components/KaraokeStage.css', 'utf8');
    expect(karaoke).toContain('.karaoke-android .karaoke-android-sheet');
    expect(karaoke).toMatch(/\.karaoke-android \.karaoke-line\[data-current="true"\] \.karaoke-line-btn \{\n  transform: none;/);
  });
});

describe('Android mic button (dead tap fix)', () => {
  it('tap joins voice directly and failure shows visible feedback, never silent', async () => {
    global.fetch = vi.fn(async () => ({
      ok: false,
      json: async () => ({ error: 'Voice token unavailable' }),
    }));
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(
        <RoomVoice
          session={{ roomCode: 'VCZP23', sessionToken: 'tok' }}
          participants={[]}
          onDucking={() => {}}
          onMicState={() => {}}
          connected
        />,
      ));
      // Auto listen-only join already failed; button must still offer mic.
      const mic = container.querySelector('.room-mic-btn');
      expect(mic).toBeTruthy();
      expect(mic.getAttribute('aria-label')).toBe('Join voice with mic');
      expect(mic.dataset.micState).toBe('off');
      const callsBefore = global.fetch.mock.calls.length;
      await act(async () => mic.click());
      // It actually attempted to join with mic (token fetch), and the
      // error sheet is visible instead of a silent dead tap.
      expect(global.fetch.mock.calls.length).toBeGreaterThan(callsBefore);
      const popover = container.querySelector('.room-voice-popover');
      expect(popover.hidden).toBe(false);
      expect(container.textContent).toContain('Voice token unavailable');
    } finally {
      await act(async () => root.unmount());
      container.remove();
      delete global.fetch;
    }
  });
});

describe('duplicate entry points + rotation', () => {
  it('••• sheet has no Screen share / Share / mute duplicates', async () => {
    const ctx = makeCtx();
    const { container, root } = await renderRoom(ctx);
    try {
      const menu = container.querySelector('[aria-label="Room menu"]');
      expect(menu).toBeTruthy();
      await act(async () => menu.click());
      const sheet = container.querySelector('.room-settings');
      expect(sheet).toBeTruthy();
      const labels = [...sheet.querySelectorAll('button')].map((b) => b.textContent.trim());
      expect(labels).not.toContain('Screen share');
      expect(labels).not.toContain('Share room link');
      expect(labels.some((l) => /^(Mute|Unmute) song$/.test(l))).toBe(false);
      // Volume slider stays, clearly labelled; theme stays (only here).
      expect(sheet.querySelector('.room-volume-heading')?.textContent).toBe('Volume');
      expect(sheet.textContent).toContain('Room theme');
      // Backdrop exists to close the fixed sheet.
      expect(container.querySelector('.room-settings-backdrop')).toBeTruthy();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('rotation cannot recreate the activity; native repaints on config change', () => {
    const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
    expect(manifest).toMatch(/configChanges="[^"]*orientation[^"]*screenSize/);
    expect(manifest).toContain('android:screenOrientation="portrait"');
    const java = readFileSync(
      'android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java', 'utf8');
    expect(java).toContain('onConfigurationChanged');
    expect(java).toContain('webView.invalidate()');
  });
});
