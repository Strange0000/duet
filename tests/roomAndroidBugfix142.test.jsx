// @vitest-environment jsdom
// PR #142 subset: Android room layout CSS scope, screen-share dead tap,
// reconnect-on-first-join, recents, search padding, lobby remove/DJ,
// headphone disconnect, Say hi, haptics.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { RoomContext } from '../src/context/RoomContext.jsx';
import RoomView from '../src/components/RoomView.jsx';
import RoomLobby, { sourceLabel } from '../src/components/RoomLobby.jsx';
import { INITIAL_TRACKS } from '../src/data/mockTracks.js';
import { isAndroidApp } from '../src/utils/androidApp.js';

vi.mock('../src/components/AudioVisualizerCanvas.jsx', () => ({ default: () => null }));
vi.mock('../src/utils/androidApp.js', () => ({ isAndroidApp: vi.fn(() => true) }));

function makeCtx() {
  const participants = [
    { id: 'host-1', name: 'sumit', role: 'host', source: 'youtube', connected: true, ready: true, reportedPositionMs: 0 },
    { id: 'guest-1', name: 'Guest', role: 'guest', source: 'saavn', connected: true, ready: true, reportedPositionMs: 0 },
  ];
  return {
    roomState: {
      roomCode: '6853YW',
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
    session: { roomCode: '6853YW', participantId: 'host-1', role: 'host', sessionToken: 'tok' },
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
  const rerender = async () => {
    await act(async () => root.render(
      <RoomContext.Provider value={ctx}><RoomView onLeave={() => {}} /></RoomContext.Provider>,
    ));
  };
  await rerender();
  return { container, root, rerender };
}

const navButton = (container, label) => [...container.querySelectorAll('.room-mobile-nav button')]
  .find((b) => b.textContent.includes(label));

beforeEach(() => {
  isAndroidApp.mockReturnValue(true);
  localStorage.clear();
  window.DuetNative = { hapticTap: vi.fn() };
});

describe('CSS scope (bug 1, 13)', () => {
  it('no dead #root-glued android selectors; layout rules scope to the room div', () => {
    const css = readFileSync('src/components/RoomAndroid.css', 'utf8');
    expect(css).not.toMatch(/#root\.duet-android-room/);
    for (const target of ['.room-header-row', '.room-chat .room-composer', '.room-settings',
      '.room-android-mini', '.room-reconnect-banner', '.room-recents', '.room-empty-action']) {
      expect(css).toContain(`#root .studio-room.duet-android-room ${target}`);
    }
    // 360px queue crowding guard
    expect(css).toContain('@media (max-width: 389px)');
    expect(css).toContain('.room-queue-grip { display: none; }');
  });

  it('glass search padding keeps text clear of the icon', () => {
    const css = readFileSync('src/glass-themes.css', 'utf8');
    expect(css).toMatch(/input\.room-search-input\[type="text"\]\s*\{\s*padding-left: 2\.5rem !important;/);
  });

  it('quickWins does not inject duplicate chips into the Android room', () => {
    const js = readFileSync('src/quickWins.js', 'utf8');
    expect(js).toContain("input.closest('.duet-android-room')");
  });
});

describe('RoomLobby (bugs 14, 25)', () => {
  it('humanizes sources', () => {
    expect(sourceLabel('saavn')).toBe('JioSaavn');
    expect(sourceLabel('jiosaavn')).toBe('JioSaavn');
    expect(sourceLabel('audius')).toBe('Audius');
    expect(sourceLabel('upload')).toBe('Upload');
    expect(sourceLabel('youtube')).toBe('YouTube');
  });

  it('host is not DJ when no DJ; Remove needs confirmation naming the person', async () => {
    const onKick = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const participants = [
      { id: 'h', name: 'Hosty', role: 'host', source: 'youtube', connected: true, isSelf: true },
      { id: 'g', name: 'Guesty', role: 'guest', source: 'audius', connected: true },
    ];
    try {
      await act(async () => root.render(
        <RoomLobby participants={participants} pendingJoins={[]} canManage approvalRequired={false}
          onApprovalChange={() => {}} respondingToJoin={false} onRespondToJoin={() => {}}
          djId={null} onKickParticipant={onKick} invite={null} />,
      ));
      expect(container.textContent).toContain('Host · YouTube');
      expect(container.textContent).toContain('Guest · Audius');
      expect(container.textContent).not.toContain('DJ');

      const remove = container.querySelector('[aria-label="Remove Guesty"]');
      await act(async () => remove.click());
      expect(onKick).not.toHaveBeenCalled();
      const dialog = container.querySelector('[role="alertdialog"]');
      expect(dialog.textContent).toContain('Remove Guesty?');
      expect(dialog.textContent).toContain('banned');

      const cancel = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Cancel');
      await act(async () => cancel.click());
      expect(onKick).not.toHaveBeenCalled();
      expect(container.querySelector('[role="alertdialog"]')).toBeNull();

      await act(async () => container.querySelector('[aria-label="Remove Guesty"]').click());
      const confirm = container.querySelector('[aria-label="Remove and ban Guesty"]');
      await act(async () => confirm.click());
      expect(onKick).toHaveBeenCalledWith('g');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('real DJ is labelled DJ', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(
        <RoomLobby participants={[
          { id: 'h', name: 'Hosty', role: 'host', source: 'youtube', connected: true },
          { id: 'g', name: 'Guesty', role: 'guest', source: 'upload', connected: true },
        ]} pendingJoins={[]} canManage={false} approvalRequired={false}
          onApprovalChange={() => {}} respondingToJoin={false} onRespondToJoin={() => {}}
          djId="g" invite={null} />,
      ));
      expect(container.textContent).toContain('Guest · Upload');
      expect(container.textContent).toContain('DJ');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});

describe('RoomView Android fixes', () => {
  it('reconnect banner/toast only after a real disconnect (bug 10)', async () => {
    const ctx = makeCtx();
    ctx.connectionStatus = 'connecting';
    const { container, root, rerender } = await renderRoom(ctx);
    try {
      expect(container.querySelector('.room-reconnect-banner')).toBeNull();
      ctx.connectionStatus = 'connected';
      await rerender();
      expect(container.textContent).not.toContain('Reconnected — playback resynced');
      expect(container.querySelector('.room-reconnect-banner')).toBeNull();
      ctx.connectionStatus = 'reconnecting';
      await rerender();
      expect(container.querySelector('.room-reconnect-banner')).not.toBeNull();
      ctx.connectionStatus = 'connected';
      await rerender();
      expect(container.querySelector('.room-reconnect-banner')).toBeNull();
      expect(container.textContent).toContain('Reconnected — playback resynced');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('screen share before voice joins voice first (bug 2, single top-bar entry)', async () => {
    const ctx = makeCtx();
    // Voice token fetch stays pending: share tap must show join-first.
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const { container, root } = await renderRoom(ctx);
    try {
      // 1.0.6 duplicate fix: top-bar icon only, no ••• copy. Real
      // Android screen share: tapping before voice joins joins voice
      // first, then opens the native consent dialog (no dead banner).
      const share = container.querySelector('[aria-label="Share screen"]');
      expect(share).toBeTruthy();
      await act(async () => share.click());
      expect(container.textContent).not.toContain('Screen share is not in the Android app yet');
      expect(container.textContent).toContain('Joining voice, then screen share will open');
      const menu = container.querySelector('[aria-label="Room menu"]');
      await act(async () => menu.click());
      const labels = [...container.querySelectorAll('.room-settings button')]
        .map((b) => b.textContent.trim());
      expect(labels).not.toContain('Screen share');
    } finally {
      vi.unstubAllGlobals();
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('recent searches render as chips; recent JioSaavn song re-adds with its source (bug 12)', async () => {
    localStorage.setItem('duet-recent-searches', JSON.stringify(['arijit singh']));
    localStorage.setItem('duet-recent-songs', JSON.stringify([{
      id: 'saavn-abc', source: 'jiosaavn', sourceId: 'abc', saavnId: 'abc',
      title: 'Recent Saavn Song', artist: 'Singer', coverImage: null, durationSec: 200,
    }]));
    const ctx = makeCtx();
    const { container, root } = await renderRoom(ctx);
    try {
      await act(async () => navButton(container, 'Add').click());
      expect(window.DuetNative.hapticTap).toHaveBeenCalled(); // tab switch haptic
      const chip = container.querySelector('[aria-label="Search again: arijit singh"]');
      expect(chip).not.toBeNull();
      expect(container.textContent).toContain('Recent Saavn Song');
      expect(container.textContent).toContain('JioSaavn');

      const recent = container.querySelector('[aria-label="Add recent song Recent Saavn Song to queue"]');
      await act(async () => recent.click());
      const add = ctx.sendCommand.mock.calls.find(([cmd]) => cmd === 'queue:add');
      expect(add).toBeTruthy();
      expect(add[1].track.saavnId).toBe('abc');
      expect(add[1].track.youtubeId).toBeUndefined();

      // Chip fills/runs the search.
      await act(async () => navButton(container, 'Add').click());
      const chip2 = container.querySelector('[aria-label="Search again: arijit singh"]');
      if (chip2) {
        await act(async () => chip2.click());
        expect(container.querySelector('.room-search-input').value).toBe('arijit singh');
      }
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });


  it('Say hi sends the message (bug 26) with chat haptic', async () => {
    const ctx = makeCtx();
    const { container, root } = await renderRoom(ctx);
    try {
      await act(async () => navButton(container, 'Chat').click());
      window.DuetNative.hapticTap.mockClear();
      const sayHi = [...container.querySelectorAll('button')]
        .find((b) => b.textContent.trim() === 'Say hi');
      expect(sayHi).toBeTruthy();
      await act(async () => sayHi.click());
      expect(ctx.sendCommand).toHaveBeenCalledWith('chat:send',
        expect.objectContaining({ text: 'Hi everyone 👋', clientMsgId: expect.any(String) }));
      expect(window.DuetNative.hapticTap).toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('headphone disconnect mutes only this phone, never pauses the room (bug 23)', async () => {
    const ctx = makeCtx();
    const { container, root } = await renderRoom(ctx);
    try {
      await act(async () => {
        window.dispatchEvent(new CustomEvent('duet:native-audio-focus', { detail: { state: 'noisy' } }));
      });
      expect(ctx.toggleMute).toHaveBeenCalledTimes(1);
      expect(ctx.sendCommand).not.toHaveBeenCalledWith('player:pause', expect.anything());
      expect(container.textContent).toContain('muted on this phone only');
      expect(container.textContent).toContain('The room keeps playing');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('queue upvote haptics (bug 29 partial)', async () => {
    const ctx = makeCtx();
    const { container, root } = await renderRoom(ctx);
    try {
      await act(async () => navButton(container, 'Queue').click());
      window.DuetNative.hapticTap.mockClear();
      const upvote = container.querySelector('[aria-label^="Upvote"]');
      expect(upvote).not.toBeNull();
      await act(async () => upvote.click());
      expect(window.DuetNative.hapticTap).toHaveBeenCalled();
      expect(ctx.sendCommand).toHaveBeenCalledWith('queue:upvote', expect.anything());
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
