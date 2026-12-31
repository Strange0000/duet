// @vitest-environment jsdom
// Android APK room redesign: bell in front, mini-player on tabs, and the
// website/Windows room untouched when the Android gate is off.
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { RoomContext } from '../src/context/RoomContext.jsx';
import RoomView from '../src/components/RoomView.jsx';
import KaraokeStage from '../src/components/KaraokeStage.jsx';
import { INITIAL_TRACKS } from '../src/data/mockTracks.js';
import { isAndroidApp } from '../src/utils/androidApp.js';

vi.mock('../src/components/AudioVisualizerCanvas.jsx', () => ({ default: () => null }));
vi.mock('../src/utils/androidApp.js', () => ({ isAndroidApp: vi.fn(() => false) }));

function makeCtx() {
  const participants = [
    { id: 'host-1', name: 'sumit', role: 'host', source: 'youtube', connected: true, ready: true, reportedPositionMs: 0 },
    { id: 'guest-1', name: 'Guest', role: 'guest', source: 'youtube', connected: true, ready: true, reportedPositionMs: 0 },
  ];
  const roomState = {
    roomCode: '6853YW',
    lifecycleState: 'active',
    settings: { allowGuestControl: true, allowGuestQueue: true, requireApproval: false, theme: 'midnight' },
    participants,
    queue: INITIAL_TRACKS.slice(0, 3).map((t, i) => ({ queueItemId: `q-${i}`, track: t, addedByName: 'sumit' })),
    currentQueueItemId: 'q-0',
    playback: { playbackState: 'playing', positionMs: 20000, durationMs: 243000, trackVersion: 1 },
    chat: [{ id: 'm1', senderId: 'guest-1', senderName: 'Guest', text: 'hi', createdAtMs: Date.now() }],
    pendingJoins: [],
    skipVote: { voterIds: [], required: 2 },
    stats: { tracksPlayed: 0, durationMs: 0 },
  };
  return {
    roomState,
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
    volume: 0.8,
    muted: false,
    setVolume: vi.fn(),
    toggleMute: vi.fn(),
    getCurrentPositionMs: vi.fn().mockResolvedValue(20000),
    getSyncedPositionMs: vi.fn(() => 20000),
    clearRoomError: vi.fn(),
    reactions: [],
    unreadChatCount: 3,
    setUnreadChatCount: vi.fn(),
    partnerTyping: false,
    playerContainerRef: { current: null },
    initPlayerForSource: vi.fn(),
    leaveRoom: vi.fn().mockResolvedValue(undefined),
    unlockAudio: vi.fn(),
    runClockSync: vi.fn(),
    sendCommand: vi.fn().mockResolvedValue({ ok: true }),
    setPlayerError: vi.fn(),
    setRoomError: vi.fn(),
  };
}

async function renderRoom(mutate) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const ctx = makeCtx();
  mutate?.(ctx);
  await act(async () => root.render(
    <RoomContext.Provider value={ctx}><RoomView onLeave={() => {}} /></RoomContext.Provider>,
  ));
  return { container, root, ctx };
}

describe('Android room redesign', () => {
  it('website/Windows (gate off): no android class, no mini-player, settings icon stays', async () => {
    isAndroidApp.mockReturnValue(false);
    const { container, root } = await renderRoom();
    try {
      expect(container.querySelector('.duet-android-room')).toBeNull();
      expect(container.querySelector('.room-android-mini')).toBeNull();
      expect(container.querySelector('.room-android-people')).toBeNull();
      expect(container.querySelector('[aria-label="Room settings"]')).not.toBeNull();
      expect(container.querySelector('[aria-label="Room menu"]')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('Android: bell with badge in front, people line, vote-skip pill, mini-player on Queue', async () => {
    isAndroidApp.mockReturnValue(true);
    const { container, root, ctx } = await renderRoom();
    try {
      const room = container.querySelector('.duet-android-room');
      expect(room).not.toBeNull();
      expect(room.dataset.androidTab).toBe('player');

      const bell = container.querySelector('.room-bell-btn[aria-label="Notifications"]');
      expect(bell).not.toBeNull();
      expect(bell.querySelector('.room-bell-badge').textContent).toBe('3');
      expect(container.querySelector('[aria-label="Room menu"]')).not.toBeNull();
      expect(container.querySelector('.room-android-people').textContent).toContain('2 listening');

      const vote = container.querySelector('.room-vote-skip');
      expect(vote).not.toBeNull();
      await act(async () => vote.click());
      expect(ctx.sendCommand).toHaveBeenCalledWith('room:vote-skip', { trackVersion: 1 });

      // No mini-player on Listen; it appears above the bottom bar on Queue.
      expect(container.querySelector('.room-android-mini')).toBeNull();
      const queueTab = [...container.querySelectorAll('.room-mobile-nav button')]
        .find((b) => b.textContent.includes('Queue'));
      await act(async () => queueTab.click());
      expect(room.dataset.androidTab).toBe('queue');
      const mini = container.querySelector('.room-android-mini');
      expect(mini).not.toBeNull();
      expect(mini.textContent).toContain(INITIAL_TRACKS[0].title);
      expect(container.querySelector('.room-android-add-song')).toBeNull(); // 1.0.33: Add tab is the one place

      // Bell opens the notifications panel.
      await act(async () => bell.click());
      expect(container.querySelector('.room-notifications')).not.toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('empty queue / no song: no mini-player, no vote pill, tabs still switch', async () => {
    isAndroidApp.mockReturnValue(true);
    const { container, root } = await renderRoom((ctx) => {
      ctx.roomState.queue = [];
      ctx.roomState.currentQueueItemId = null;
      ctx.currentTrack = null;
      ctx.roomState.playback = { playbackState: 'paused', positionMs: 0, durationMs: 0, trackVersion: 1 };
    });
    try {
      expect(container.querySelector('.room-vote-skip')).toBeNull();
      const chatTab = [...container.querySelectorAll('.room-mobile-nav button')]
        .find((b) => b.textContent.includes('Chat'));
      await act(async () => chatTab.click());
      expect(container.querySelector('.duet-room').dataset.androidTab).toBe('chat');
      expect(container.querySelector('.room-android-mini')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('guest without control permission: mini-player play stays disabled', async () => {
    isAndroidApp.mockReturnValue(true);
    const { container, root } = await renderRoom((ctx) => {
      ctx.roomState.settings.allowGuestControl = false;
      ctx.session = { ...ctx.session, participantId: 'guest-1', role: 'guest' };
      ctx.myParticipant = ctx.roomState.participants[1];
    });
    try {
      const queueTab = [...container.querySelectorAll('.room-mobile-nav button')]
        .find((b) => b.textContent.includes('Queue'));
      await act(async () => queueTab.click());
      const play = container.querySelector('.room-android-mini-play');
      expect(play).not.toBeNull();
      expect(play.disabled).toBe(true);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});

describe('Android karaoke design', () => {
  const queue = ['first', 'second'].map((id) => ({
    queueItemId: id,
    track: { id, title: id === 'first' ? 'P.O.P ft Sentiein Kichu' : 'Second Song', artist: 'The Gluttones', uploadId: id },
  }));

  async function renderKaraoke(android, extra = {}) {
    sessionStorage.clear();
    isAndroidApp.mockReturnValue(android);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(
      <KaraokeStage shared open host canControl selectedId="first" queue={queue}
        track={queue[0].track} duration={235}
        playback={{ playbackState: 'playing', anchorPositionMs: 102000 }}
        getSyncedPositionMs={(pb) => pb.anchorPositionMs}
        participants={[{ id: 'one', name: 'sumit' }, { id: 'two', name: 'Guest' }]}
        onEnd={vi.fn()} onChoose={vi.fn()} onStep={vi.fn()} onBrowse={vi.fn()}
        musicVolume={0.85} onMusicVolume={vi.fn()} {...extra} />,
    ));
    return { container, root };
  }

  it('Android: no expand button, clean front, Paste LRC visible, controls in ••• sheet', async () => {
    const { container, root } = await renderKaraoke(true);
    try {
      expect(container.querySelector('.karaoke-android')).not.toBeNull();
      expect(container.querySelector('[aria-label="Expand karaoke"]')).toBeNull();
      expect(container.querySelector('[aria-label="Hide karaoke to mini panel"]')).toBeNull();
      expect(container.textContent).not.toContain('Expand');
      // Front: minimize, ON STAGE + Pass, empty state with Paste LRC, reactions, Aa.
      expect(container.querySelector('[aria-label="Minimize karaoke"]')).not.toBeNull();
      expect(container.querySelector('.karaoke-spotlight-pill').textContent).toContain('sumit');
      expect(container.querySelector('[aria-label="Pass the mic to next singer"]')).not.toBeNull();
      expect(container.textContent).toContain('No synced lyrics yet');
      const paste = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Paste LRC lyrics'));
      expect(paste).toBeTruthy();
      expect(container.querySelector('.karaoke-reactions-strip')).not.toBeNull();
      // Secondary controls are in the sheet, not the topbar/front.
      const sheet = container.querySelector('.karaoke-android-sheet');
      expect(sheet).not.toBeNull();
      expect(sheet.dataset.open).toBeUndefined();
      expect(container.querySelector('.karaoke-topbar [aria-label="Record a take"]')).toBeNull();
      expect(sheet.querySelector('[aria-label="Record a take"]')).not.toBeNull();
      expect(sheet.querySelector('[aria-label="Share lyric poster card"]')).not.toBeNull();
      expect(sheet.querySelector('[aria-label="Open Pass the Mic stage queue"]')).not.toBeNull();
      // 1.0.33: Sing | Sound | Room tabs; pinned Add/End.
      expect([...sheet.querySelectorAll('.karaoke-sheet-tabs button')].map((b) => b.textContent))
        .toEqual(['Sing', 'Sound', 'Room']);
      expect([...sheet.querySelectorAll('button')].some((b) => b.textContent === '+ Add song')).toBe(true);
      expect([...sheet.querySelectorAll('button')].some((b) => b.textContent === 'End karaoke')).toBe(true);
      await act(async () => [...sheet.querySelectorAll('.karaoke-sheet-tabs button')]
        .find((b) => b.textContent === 'Room').click());
      expect(sheet.querySelector('[aria-label="Choose karaoke song"]')).not.toBeNull();
      await act(async () => [...sheet.querySelectorAll('.karaoke-sheet-tabs button')]
        .find((b) => b.textContent === 'Sound').click());
      expect(sheet.querySelector('[aria-label="Backing music volume"]')).not.toBeNull();
      await act(async () => [...sheet.querySelectorAll('.karaoke-sheet-tabs button')]
        .find((b) => b.textContent === 'Sing').click());
      expect(sheet.textContent).not.toContain('Aa Lyrics size'); // Aa lives in the dock only
      // Open the sheet from •••.
      await act(async () => container.querySelector('[aria-label="Karaoke controls"]').click());
      expect(container.querySelector('.karaoke-android-sheet').dataset.open).toBe('true');
      // Paste LRC opens the editor and closes the sheet path.
      await act(async () => paste.click());
      expect(container.querySelector('textarea[aria-label="LRC lyrics text"]')).not.toBeNull();
      await act(async () => container.querySelector('[aria-label="Close LRC editor"]').click());
      expect(container.querySelector('textarea[aria-label="LRC lyrics text"]')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('Android guest: End for all / Add song stay host-only in the sheet', async () => {
    const { container, root } = await renderKaraoke(true, { host: false });
    try {
      const sheet = container.querySelector('.karaoke-android-sheet');
      await act(async () => [...sheet.querySelectorAll('.karaoke-sheet-tabs button')]
        .find((b) => b.textContent === 'Room').click());
      expect(sheet.textContent).toContain('Following the host');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('website/Windows (gate off): expand/mini toggle and front controls unchanged', async () => {
    const { container, root } = await renderKaraoke(false);
    try {
      expect(container.querySelector('.karaoke-android')).toBeNull();
      expect(container.querySelector('.karaoke-android-sheet')).toBeNull();
      expect(container.querySelector('[aria-label="Hide karaoke to mini panel"]')).not.toBeNull();
      expect(container.querySelector('.karaoke-topbar [aria-label="Record a take"]')).not.toBeNull();
      expect(container.querySelector('.karaoke-room-controls [aria-label="Choose karaoke song"]')).not.toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
