// @vitest-environment jsdom
// Regression test: RoomView must render a real room without throwing.
// (PR #4 preview crashed on every room load because useCallback was used
// in RoomView.jsx without being imported — the ErrorBoundary caught it.)
// Renders RoomView with a hand-built RoomContext value that mimics a real
// room (host only, queue with INITIAL_TRACKS) and reports the actual error.
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { RoomContext } from '../src/context/RoomContext.jsx';
import RoomView from '../src/components/RoomView.jsx';
import { INITIAL_TRACKS } from '../src/data/mockTracks.js';

vi.mock('../src/components/AudioVisualizerCanvas.jsx', () => ({ default: () => null }));

function makeRoomState() {
  return {
    roomCode: 'TEST01',
    lifecycleState: 'active',
    settings: { allowGuestControl: true, requireApproval: false, theme: 'midnight' },
    participants: [
      {
        id: 'host-1',
        name: 'Host',
        role: 'host',
        source: 'youtube',
        connected: true,
        ready: true,
        buffering: false,
        reportedPositionMs: 0,
      },
    ],
    queue: INITIAL_TRACKS.map((t, i) => ({
      queueItemId: `q-${i}`,
      track: t,
      addedByName: 'Host',
    })),
    currentQueueItemId: 'q-0',
    playback: {
      playbackState: 'paused',
      positionMs: 0,
      durationMs: 243000,
      trackVersion: 1,
    },
    chat: [],
    pendingJoins: [],
    stats: { tracksPlayed: 0, durationMs: 0 },
  };
}

function makeCtx(overrides = {}) {
  const rs = makeRoomState();
  return {
    roomState: rs,
    session: { roomCode: 'TEST01', participantId: 'host-1', role: 'host', sessionToken: 'tok' },
    myParticipant: rs.participants[0],
    partnerParticipant: null,
    currentTrack: INITIAL_TRACKS[0],
    connectionStatus: 'connected',
    pendingApproval: false,
    roomError: null,
    playerError: null,
    audioUnlocked: false,
    syncMetrics: {
      rttMs: 100,
      clockOffsetMs: 0,
      driftMs: 50,
      reportedPositionMs: 0,
      expectedPositionMs: 0,
      correctionCount: 0,
      reconnectCount: 0,
      lastSyncedAtMs: null,
    },
    syncStatus: 'waiting',
    volume: 0.85,
    muted: false,
    setVolume: vi.fn(),
    toggleMute: vi.fn(),
    getCurrentPositionMs: vi.fn().mockResolvedValue(0),
    clearRoomError: vi.fn(),
    reactions: [],
    unreadChatCount: 0,
    setUnreadChatCount: vi.fn(),
    partnerTyping: false,
    playerContainerRef: { current: null },
    initPlayerForSource: vi.fn(),
    createRoom: vi.fn(),
    joinRoom: vi.fn(),
    leaveRoom: vi.fn().mockResolvedValue(undefined),
    unlockAudio: vi.fn(),
    runClockSync: vi.fn(),
    sendCommand: vi.fn(),
    setPlayerError: vi.fn(),
    setRoomError: vi.fn(),
    ...overrides,
  };
}

describe('RoomView', () => {
  it('scopes song changes to the active stage and surfaces playback failures', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const ctx = makeCtx({ roomError: 'Rejoin the room to continue.' });
    ctx.roomState.karaoke = { sessionId: 8, order: ['host-1'] };
    try {
      await act(async () => root.render(<RoomContext.Provider value={ctx}>
        <RoomView isDemo={false} onLeave={() => {}} />
      </RoomContext.Provider>));
      const bar = container.querySelector('.karaoke-room-controls');
      expect(bar.querySelector('[role="status"]').textContent).toContain('Rejoin');
      const select = bar.querySelector('select');
      select.value = 'q-1';
      await act(async () => select.dispatchEvent(new Event('change', { bubbles: true })));
      expect(ctx.sendCommand).toHaveBeenCalledWith('karaoke:update', { action: 'select', sessionId: 8, queueItemId: 'q-1' });
      await act(async () => bar.querySelector('[aria-label="Next song"]').click());
      expect(ctx.sendCommand).toHaveBeenCalledWith('karaoke:update', { action: 'next', sessionId: 8 });
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('opens for guests, follows the selected song, and remembers minimize only for that session', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const guest = { id: 'guest', name: 'Listener', role: 'guest', connected: true, source: 'youtube' };
    const ctx = makeCtx({ session: { participantId: guest.id, role: 'guest' }, myParticipant: guest });
    ctx.roomState.participants.push(guest);
    const render = async (sessionId, index = 0) => {
      const karaoke = sessionId ? { sessionId, order: ['host-1', 'guest'] } : null;
      const roomState = { ...ctx.roomState, karaoke, currentQueueItemId: `q-${index}` };
      const value = { ...ctx, roomState, currentTrack: roomState.queue[index].track };
      await act(async () => root.render(<RoomContext.Provider value={value}>
        <RoomView isDemo={false} onLeave={() => {}} />
      </RoomContext.Provider>));
    };
    const stage = () => container.querySelector('.karaoke-stage');
    try {
      await render(null);
      expect(stage()).toBeNull();
      await render(2);
      expect(stage().textContent).toContain('Following the host');
      expect(stage().querySelector('select[aria-label="Choose karaoke song"]')).toBeNull();
      await render(2, 1);
      expect(stage().querySelector('h2').textContent).toBe(INITIAL_TRACKS[1].title);
      await act(async () => stage().querySelector('[aria-label="Minimize karaoke"]').click());
      await render(2);
      expect(stage()).toBeNull();
      await render(4);
      expect(stage()).not.toBeNull();
      await render(null);
      expect(stage()).toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('closes settings and notifications with their visible close buttons', () => {
    const ctx = makeCtx();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      act(() => root.render(<RoomContext.Provider value={ctx}><RoomView /></RoomContext.Provider>));
      for (const [triggerLabel, closeLabel] of [['Room settings', 'Close settings'], ['Notifications', 'Close notifications']]) {
        const trigger = container.querySelector(`button[aria-label="${triggerLabel}"]`);
        act(() => trigger.click());
        const close = container.querySelector(`button[aria-label="${closeLabel}"]`);
        expect(close).not.toBeNull();
        act(() => close.click());
        expect(container.contains(close)).toBe(false);
        expect(trigger.getAttribute('aria-expanded')).toBe('false');
      }
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('opens the demo with no room session or song notes', () => {
    const ctx = makeCtx({ roomState: null, session: null, myParticipant: null, currentTrack: null });
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <RoomContext.Provider value={ctx}>
            <RoomView isDemo onLeave={() => {}} />
          </RoomContext.Provider>
        );
      });
      expect(container.querySelector('.duet-room')).not.toBeNull();
      expect(container.textContent).toContain('Midnight City');
      expect(container.querySelector('.room-lyrics-panel')).not.toBeNull();
      const queueRows = [...container.querySelectorAll('.room-queue-row')];
      const instantCrush = queueRows.find((row) => row.querySelector('.room-queue-title')?.title === 'Instant Crush');
      expect(instantCrush.querySelector('.room-queue-artist').title).toContain('Daft Punk ft. Julian Casablancas');
    } finally {
      act(() => root.unmount());
    }
  });

  it('makes lyrics available from the mobile navigation in the demo room', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const ctx = makeCtx({ roomState: null, session: null, myParticipant: null, currentTrack: null });
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      act(() => root.render(
        <RoomContext.Provider value={ctx}>
          <RoomView isDemo onLeave={() => {}} />
        </RoomContext.Provider>
      ));
      const lyricsButton = [...container.querySelectorAll('.room-mobile-nav button')]
        .find((button) => button.textContent.includes('Lyrics'));
      expect(lyricsButton).toBeTruthy();
      act(() => lyricsButton.click());
      expect(container.querySelector('.room-activity-content .room-lyrics-panel')).not.toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
      if (originalMatchMedia) window.matchMedia = originalMatchMedia;
      else delete window.matchMedia;
    }
  });

  it('renders a real room (host only) without throwing', () => {
    const ctx = makeCtx();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    let caught = null;
    try {
      act(() => {
        root.render(
          <RoomContext.Provider value={ctx}>
            <RoomView isDemo={false} onLeave={() => {}} />
          </RoomContext.Provider>
        );
      });
    } catch (e) {
      caught = e;
    }
    if (caught) {
      console.log('ROOM CRASH ERROR:', caught.message);
      console.log(caught.stack);
    }
    expect(caught).toBeNull();
    expect(container.textContent).toContain('Midnight City');
    act(() => root.unmount());
    container.remove();
  });

  it('shows four labelled reaction buttons and confines floats to the video', () => {
    const sendReaction = vi.fn();
    const ctx = makeCtx({
      sendReaction,
      reactions: [
        { id: 'current', roomCode: 'TEST01', emoji: '🔥' },
        { id: 'other', roomCode: 'TEST02', emoji: '👏' },
      ],
    });
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);

    try {
      act(() => root.render(<RoomContext.Provider value={ctx}><RoomView /></RoomContext.Provider>));
      const group = container.querySelector('[aria-label="Reactions"]');
      const toolbar = container.querySelector('.room-transport .room-icon-toolbar');
      expect(toolbar.classList.contains('room-icon-toolbar')).toBe(true);
      expect(toolbar.contains(group)).toBe(true);
      const buttons = [...group.querySelectorAll('button')];
      expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['Heart', 'Fire', 'Wow', 'Clap']);
      buttons.forEach((button) => act(() => button.click()));
      expect(sendReaction.mock.calls.flat()).toEqual(['❤️', '🔥', '😮', '👏']);
      const layers = container.querySelectorAll('.room-reaction-layer');
      expect(layers).toHaveLength(1);
      expect(layers[0].closest('.room-video')).toBeTruthy();
      expect(layers[0].textContent).toBe('🔥');
      expect(layers[0].getAttribute('aria-hidden')).toBe('true');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('shows the latest received reaction and sender beside the controls', () => {
    const ctx = makeCtx({
      reactions: [
        { id: 'older', roomCode: 'TEST01', senderId: 'guest-1', senderName: 'Sam', emoji: '❤️', durationMs: 4000 },
        { id: 'latest', roomCode: 'TEST01', senderId: 'guest-2', senderName: 'Asha', emoji: '👏', durationMs: 4000 },
        { id: 'own', roomCode: 'TEST01', emoji: '🔥', durationMs: 2000 },
      ],
    });
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    const render = (reactions) => act(() => root.render(
      <RoomContext.Provider value={{ ...ctx, reactions }}><RoomView /></RoomContext.Provider>
    ));

    try {
      render(ctx.reactions);
      const status = container.querySelector('.room-reaction-status');
      expect(status.textContent).toBe('👏 Asha');
      expect(status.closest('.room-player')).toBeTruthy();
      expect(status.firstElementChild.style.getPropertyValue('--reaction-duration')).toBe('4000ms');
      expect([...container.querySelectorAll('.room-reaction-float')].map((node) =>
        node.style.getPropertyValue('--reaction-duration')
      )).toEqual(['4000ms', '4000ms', '2000ms']);

      render([ctx.reactions[2]]);
      expect(status.textContent).toBe('');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('shows the duplicate note when the server says the song is already queued', async () => {
    const sendCommand = vi.fn().mockResolvedValue({ ok: true, alreadyInQueue: true });
    const ctx = makeCtx({ sendCommand });
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);

    try {
      act(() => root.render(<RoomContext.Provider value={ctx}><RoomView /></RoomContext.Provider>));
      const tabs = container.querySelector('[aria-label="Room activity"]');
      const add = [...tabs.querySelectorAll('button')].find((button) => button.textContent === 'Add');
      act(() => add.click());
      await act(async () => container.querySelector('[aria-label="Add Instant Crush to queue"]').click());

      expect(sendCommand).toHaveBeenCalledWith('queue:add', expect.objectContaining({
        track: expect.objectContaining({ title: 'Instant Crush' }),
      }));
      expect(container.querySelector('.room-toast')?.textContent).toBe('Already in the queue');
      expect(container.querySelectorAll('[aria-label="Remove track"]')).toHaveLength(ctx.roomState.queue.length);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('shows available results when one music provider fails and keeps the query when filtering', async () => {
    vi.useFakeTimers();
    const container = document.createElement('div');
    const root = createRoot(container);
    const ctx = makeCtx();
    ctx.roomState.saavnAvailable = true;
    const requests = [];
    vi.stubGlobal('fetch', vi.fn(async url => {
      requests.push(String(url));
      if (String(url).includes('api.audius.co')) return Response.json({ data: [
        { id: 'AbC', title: 'Open recording', is_streamable: true, user: { name: 'Artist' } },
      ] });
      if (String(url).includes('/api/search?')) return Response.json({ items: [
        { id: 'video', title: 'Video recording', artist: 'Artist', youtubeId: 'abcdefghijk' },
      ] });
      return Response.json({}, { status: 429 });
    }));
    try {
      act(() => root.render(<RoomContext.Provider value={ctx}><RoomView /></RoomContext.Provider>));
      act(() => container.querySelector('[aria-label="Add song"]').click());
      const input = container.querySelector('[placeholder="Song, artist or YouTube link"]');
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Artist');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => vi.advanceTimersByTimeAsync(600));
      expect(container.querySelector('.room-search-results').textContent).toContain('Audius · Background audio');
      expect(container.querySelector('.room-search-results').textContent).toContain('YouTube · Video');
      expect(container.textContent).toContain('Search unavailable on JioSaavn');
      requests.length = 0;
      act(() => [...container.querySelectorAll('.room-catalog-tabs button')].find(b => b.textContent === 'Audius').click());
      await act(async () => vi.advanceTimersByTimeAsync(600));
      expect(input.value).toBe('Artist');
      expect(requests.some(url => url.includes('saavn') || url.includes('/api/search?'))).toBe(false);
      expect(container.querySelectorAll('.room-search-result')).toHaveLength(1);
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('lets a host choose JioSaavn from Add without a trial link and respects the server switch', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const ctx = makeCtx();
    const render = available => act(() => root.render(
      <RoomContext.Provider value={{ ...ctx, roomState: { ...ctx.roomState, saavnAvailable: available } }}>
        <RoomView />
      </RoomContext.Provider>
    ));
    try {
      render(true);
      act(() => container.querySelector('[aria-label="Add song"]').click());
      const group = container.querySelector('[aria-label="Search source"]');
      expect(group.querySelector('[aria-pressed="true"]').textContent).toBe('All');
      expect(group.textContent).toContain('Audius');
      act(() => [...group.querySelectorAll('button')].find(b => b.textContent === 'JioSaavn').click());
      expect(container.querySelector('[aria-label="Search JioSaavn"]')).toBeTruthy();
      render(false);
      expect(container.querySelector('[aria-label="Search source"]').textContent).not.toContain('JioSaavn');
      expect(container.querySelector('[aria-label="Search songs or paste a YouTube link"]')).toBeTruthy();
    } finally { act(() => root.unmount()); }
  });

  it('puts desktop lyrics in the room sidebar and player tools below playback controls', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);

    try {
      act(() => root.render(<RoomContext.Provider value={makeCtx({ changeSleepTimer: vi.fn() })}><RoomView /></RoomContext.Provider>));
      const layout = container.querySelector('.room-layout');
      expect(layout).toBeTruthy();
      expect([...layout.children].map((panel) => panel.classList[0]))
        .toEqual(['room-listening', 'room-console-listeners', 'room-activity']);
      expect(layout.querySelector('.room-console-listeners > .room-lyrics-panel')).toBeTruthy();
      expect(layout.querySelector('.room-console-listeners .studio-profile-panel')).toBeNull();
      const queueHeading = layout.querySelector('.room-queue-heading');
      expect(queueHeading.querySelector('h2')?.textContent).toBe('Queue');
      expect([...queueHeading.querySelectorAll('.room-queue-tool')].map((button) => ({
        label: button.getAttribute('aria-label'), icon: Boolean(button.querySelector('svg')), text: button.textContent,
      }))).toEqual([
        { label: 'Add song', icon: true, text: '' },
        { label: 'Import playlist', icon: true, text: '' },
        { label: 'Save queue as playlist', icon: true, text: '' },
        { label: 'Clear All', icon: true, text: '' },
      ]);
      const transport = layout.querySelector('.room-transport');
      const tools = transport.querySelector('[aria-label="Player tools"]');
      expect(tools.querySelector('button[aria-label="Sleep Timer"] svg')).toBeTruthy();
      expect(container.querySelector('dialog[open][aria-label="Add Note"]')).toBeNull();
      expect(transport.querySelector('.room-transport-support').nextElementSibling).toBe(tools);
      const trackControls = transport.querySelector('[aria-label="Track controls"]');
      expect([...trackControls.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')))
        .toEqual(['Previous', 'Play', 'Next']); // symbols only, labelled
      expect(transport.querySelector('.room-transport-support button').getAttribute('aria-label')).toBe('Resync');
      expect(layout.querySelector('[aria-label="Playback controls"]').contains(transport)).toBe(true);
      expect(layout.querySelector('.room-video-details').compareDocumentPosition(layout.querySelector('.room-video')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(transport.compareDocumentPosition(layout.querySelector('.room-playback-options')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('shows transport controls when a listener becomes the DJ', () => {
    const ctx = makeCtx();
    ctx.roomState.settings.allowGuestControl = false;
    ctx.session = { ...ctx.session, role: 'guest', participantId: 'listener' };
    ctx.myParticipant = { id: 'listener', role: 'guest', name: 'Listener', connected: true };
    ctx.roomState.participants.push(ctx.myParticipant);
    const container = document.createElement('div');
    const root = createRoot(container);
    const render = () => act(() => root.render(<RoomContext.Provider value={{ ...ctx }}><RoomView /></RoomContext.Provider>));
    try {
      render();
      expect(container.querySelector('.room-player-heading .room-track-title')?.textContent).toBe(ctx.currentTrack.title);
      for (const label of ['Previous', 'Play', 'Next']) expect(container.querySelector(`[aria-label="${label}"]`)).toBeNull();
      ctx.roomState = { ...ctx.roomState, currentDjId: 'listener' };
      render();
      for (const label of ['Previous', 'Play', 'Next']) expect(container.querySelector(`[aria-label="${label}"]`)).toBeTruthy();
    } finally { act(() => root.unmount()); }
  });

  it('shows skip voters and an addressed DJ offer; the former controller cannot skip during DJ (bug 6)', async () => {
    const ctx = makeCtx();
    ctx.roomState.participants.push({ id: 'guest', name: 'Asha', connected: true, role: 'guest' });
    ctx.roomState.currentDjId = 'guest';
    ctx.roomState.skipVote = { voterIds: ['guest'], required: 2 };
    ctx.roomState.djOffer = { id: 'offer-1', fromId: 'guest', targetId: ctx.session.participantId };
    ctx.sendCommand.mockResolvedValue({ ok: true });
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);

    try {
      act(() => root.render(<RoomContext.Provider value={ctx}><RoomView /></RoomContext.Provider>));
      expect(container.querySelector('[aria-label="Play"]').disabled).toBe(true);
      expect(container.querySelector('[aria-label="Next"]').disabled).toBe(true);
      expect(container.textContent).toContain('Voted: Asha');
      const vote = container.querySelector('button[aria-label="Vote to Skip 1/2"]');
      expect(container.querySelector('.room-icon-toolbar').contains(vote)).toBe(false);
      expect(container.querySelector('.room-people-status').textContent).toContain('2 online');
      act(() => vote.click());
      expect(ctx.sendCommand).toHaveBeenCalledWith('room:vote-skip', { trackVersion: 1 });
      const dialog = container.querySelector('[aria-labelledby="room-dj-offer-title"]');
      expect(dialog.open).toBe(true);
      const accept = [...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Accept');
      await act(async () => accept.click());
      expect(ctx.sendCommand).toHaveBeenCalledWith('room:transfer-dj', { action: 'accept', offerId: 'offer-1' });
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('shows the server’s next song and sends a queue upvote from a guest', () => {
    const ctx = makeCtx();
    ctx.session = { ...ctx.session, participantId: 'guest', role: 'guest' };
    ctx.myParticipant = { id: 'guest', role: 'guest', source: 'youtube' };
    ctx.roomState.queue[1].votes = ['guest'];
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);

    try {
      act(() => root.render(<RoomContext.Provider value={ctx}><RoomView /></RoomContext.Provider>));
      const next = container.querySelector('[aria-label="Upvote Instant Crush"]');
      expect(next.getAttribute('aria-pressed')).toBe('true');
      expect(next.textContent).toBe('1');
      expect(next.closest('.room-queue-row').querySelector('.room-queue-title-line [aria-label="Next up"]')).toBeTruthy();
      expect(next.closest('.room-queue-row').textContent).toContain('by Host');
      expect(container.querySelector('[aria-label="Upvote Midnight City"]')).toBeNull();
      act(() => next.click());
      expect(ctx.sendCommand).toHaveBeenCalledWith('queue:upvote', { queueItemId: ctx.roomState.queue[1].queueItemId });
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('shows room stats and only leaves the room after confirmation', async () => {
    const ctx = makeCtx();
    ctx.roomState.stats.tracksPlayed = 4;
    ctx.syncMetrics.correctionCount = 2;
    const onLeave = vi.fn();
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);

    try {
      act(() => root.render(
        <RoomContext.Provider value={ctx}>
          <RoomView onLeave={onLeave} />
        </RoomContext.Provider>
      ));

      const openSummary = () => act(() => container.querySelector('[aria-label="Leave room"]').click());
      const summary = () => container.querySelector('dialog[aria-labelledby="room-session-title"]');
      openSummary();
      expect(summary().open).toBe(true);
      expect(summary().textContent).toContain('Room TEST01');
      expect([...summary().querySelectorAll('.room-session-stats dd')].slice(1).map((stat) => stat.textContent))
        .toEqual(['4', String(INITIAL_TRACKS.length), '2']);

      act(() => summary().querySelector('button').click());
      expect(summary()).toBeNull();
      expect(ctx.leaveRoom).not.toHaveBeenCalled();

      openSummary();
      await act(async () => summary().querySelector('[data-tone="danger"]').click());
      expect(summary()).toBeNull();
      expect(ctx.leaveRoom).toHaveBeenCalledTimes(1);
      expect(onLeave).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('directs an iPhone guest to the native YouTube Play control', () => {
    const ctx = makeCtx({ audioUnlocked: false, session: { participantId: 'guest-1', role: 'guest' } });
    ctx.roomState.playback.playbackState = 'playing';
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    const original = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone) AppleWebKit Safari' });

    try {
      act(() => root.render(
        <RoomContext.Provider value={ctx}>
          <RoomView onLeave={() => {}} />
        </RoomContext.Provider>
      ));
      expect(container.querySelector('.room-stage').textContent).toContain('Tap Play inside the YouTube video');
      expect(container.textContent).not.toContain('Tap to Join Audio');
    } finally {
      act(() => root.unmount());
      container.remove();
      if (original) Object.defineProperty(navigator, 'userAgent', original);
      else delete navigator.userAgent;
    }
  });

  it('starts YouTube in the mobile Play tap and rolls back if the room rejects it', async () => {
    const cancelLocalStart = vi.fn();
    const startYouTubeFromGesture = vi.fn(() => cancelLocalStart);
    const sendCommand = vi.fn().mockResolvedValue({ ok: false });
    const ctx = makeCtx({ startYouTubeFromGesture, sendCommand });
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));

    try {
      act(() => root.render(
        <RoomContext.Provider value={ctx}>
          <RoomView onLeave={() => {}} />
        </RoomContext.Provider>
      ));
      await act(async () => {
        container.querySelector('.room-play').click();
        expect(startYouTubeFromGesture).toHaveBeenCalledWith(0);
        expect(startYouTubeFromGesture.mock.invocationCallOrder[0]).toBeLessThan(sendCommand.mock.invocationCallOrder[0]);
      });
      expect(cancelLocalStart).toHaveBeenCalledOnce();
      expect(ctx.getCurrentPositionMs).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      container.remove();
      window.matchMedia = originalMatchMedia;
    }
  });

  it('lists the first received chat message and opens chat from the notification', () => {
    const ctx = makeCtx();
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    const render = (roomState) => act(() => root.render(
      <RoomContext.Provider value={{ ...ctx, roomState }}>
        <RoomView onLeave={() => {}} />
      </RoomContext.Provider>
    ));

    try {
      render(ctx.roomState);
      act(() => container.querySelector('[aria-label="Notifications"]').click());
      expect(container.querySelector('.room-notifications').textContent).toContain('No new room updates');

      const message = { id: 'first-chat', senderId: 'guest-1', senderName: 'Guest', text: 'First message' };
      render({ ...ctx.roomState, chat: [message] });
      render({ ...ctx.roomState, chat: [message] });
      const notification = container.querySelector('.room-notifications .max-h-64 button');
      expect(notification.textContent).toContain('First message');
      expect(container.querySelectorAll('.room-notifications .max-h-64 button')).toHaveLength(1);
      act(() => notification.click());
      expect(container.querySelector('[aria-label="Chat message"]')).not.toBeNull();
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      try {
        act(() => document.dispatchEvent(new Event('visibilitychange')));
        ctx.setUnreadChatCount.mockClear();
        ctx.unreadChatCount = 1;
        render({ ...ctx.roomState, chat: [message, { ...message, id: 'background' }] });
        expect(ctx.setUnreadChatCount).not.toHaveBeenCalled();
        hidden.mockReturnValue(false);
        act(() => document.dispatchEvent(new Event('visibilitychange')));
        expect(ctx.setUnreadChatCount).toHaveBeenCalledWith(0);
      } finally {
        hidden.mockRestore();
      }
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('lets a guest choose and persist their room color mode independently of the theme', () => {
    const ctx = makeCtx({ session: { participantId: 'guest-1', role: 'guest' } });
    ctx.roomState.settings.theme = 'ocean';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const room = (key) => (
      <RoomContext.Provider value={ctx}>
        <RoomView key={key} appearance="dark" onLeave={() => {}} />
      </RoomContext.Provider>
    );
    localStorage.removeItem('duet_room_appearance');

    try {
      act(() => root.render(room('first')));
      const roomSwitch = container.querySelector('[aria-label="Switch room to light mode"]');
      act(() => roomSwitch.click());
      expect(container.querySelector('.duet-room').dataset.appearance).toBe('light');
      act(() => roomSwitch.click());
      expect(container.querySelector('.duet-room').dataset.appearance).toBe('dark');
      act(() => container.querySelector('[aria-label="Room settings"]').click());
      const mode = container.querySelector('[aria-label="Room color mode"]');
      const [light, dark] = mode.querySelectorAll('button');
      expect(dark.getAttribute('aria-pressed')).toBe('true');
      act(() => light.click());
      expect(light.getAttribute('aria-pressed')).toBe('true');
      expect(container.querySelector('.duet-room').dataset.appearance).toBe('light');
      expect(container.querySelector('.room-ambient').dataset.theme).toBe('ocean');
      expect(localStorage.getItem('duet_room_appearance')).toBe('light');
      expect(ctx.sendCommand).not.toHaveBeenCalled();

      act(() => root.render(room('second')));
      expect(container.querySelector('.duet-room').dataset.appearance).toBe('light');
    } finally {
      act(() => root.unmount());
      container.remove();
      localStorage.removeItem('duet_room_appearance');
    }
  });

  it('adjusts the glass intensity slider independently of room settings and persists it', () => {
    const ctx = makeCtx();
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    localStorage.removeItem('duet_room_glass');
    localStorage.removeItem('duet_glass_intensity');

    try {
      act(() => root.render(
        <RoomContext.Provider value={ctx}>
          <RoomView onLeave={() => {}} />
        </RoomContext.Provider>
      ));
      act(() => container.querySelector('[aria-label="Room settings"]').click());
      const slider = container.querySelector('.room-glass-slider-row input[type="range"]');
      expect(slider).toBeTruthy();
      expect(container.querySelector('.duet-room').dataset.glass).toBe('on');
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '0');
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(container.querySelector('.duet-room').dataset.glass).toBe('off');
      expect(localStorage.getItem('duet_room_glass')).toBe('off');
      expect(localStorage.getItem('duet_glass_intensity')).toBe('0');
      expect(ctx.sendCommand).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      container.remove();
      localStorage.removeItem('duet_room_glass');
    }
  });

  it('keeps queue additions separate from guest playback and connection permissions', () => {
    const ctx = makeCtx({ session: { participantId: 'guest-1', role: 'guest' } });
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    const render = (canAdd, connectionStatus = 'connected') => act(() => root.render(
      <RoomContext.Provider value={{
        ...ctx,
        connectionStatus,
        roomState: {
          ...ctx.roomState,
          settings: { ...ctx.roomState.settings, allowGuestControl: false, allowGuestQueue: canAdd },
        },
      }}>
        <RoomView onLeave={() => {}} />
      </RoomContext.Provider>
    ));

    try {
      render(false);
      const addTab = [...container.querySelectorAll('.room-desktop-tabs button')].find((button) => button.textContent === 'Add');
      act(() => addTab.click());
      expect(container.querySelector('.room-search-result button').disabled).toBe(true);
      expect(container.querySelector('.room-play')).toBeNull();

      render(true);
      expect(container.querySelector('.room-search-result button').disabled).toBe(false);
      expect(container.querySelector('.room-play')).toBeNull();

      render(true, 'reconnecting');
      expect(container.querySelector('.room-search-result button').disabled).toBe(true);
      expect(container.querySelector('.room-permission-note').textContent).toContain('reconnects');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('transfers hosting to the avatar selected in the lobby', async () => {
    const ctx = makeCtx();
    const host = ctx.roomState.participants[0];
    const guests = [
      { ...host, id: 'guest-1', name: 'First guest', role: 'guest' },
      { ...host, id: 'guest-2', name: 'Second guest', role: 'guest' },
      { ...host, id: 'guest-3', name: 'Offline guest', role: 'guest', connected: false },
    ];
    ctx.roomState.participants.push(...guests);
    ctx.partnerParticipant = guests[0];
    ctx.sendCommand.mockResolvedValue({ ok: true, state: { participants: [{ ...guests[1], role: 'host' }] } });
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    const render = (value) => act(() => root.render(
      <RoomContext.Provider value={value}>
        <RoomView onLeave={() => {}} />
      </RoomContext.Provider>
    ));

    try {
      render(ctx);
      const lobby = [...container.querySelectorAll('.room-desktop-tabs button')].find((button) => button.textContent === 'Lobby');
      act(() => lobby.click());
      expect(container.querySelector('[aria-label="Make Offline guest host"]')).toBeNull();
      act(() => container.querySelector('[aria-label="Make Second guest host"]').click());
      expect(container.querySelector('dialog[open]').textContent).toContain('Make Second guest host?');
      expect(ctx.sendCommand).not.toHaveBeenCalled();

      await act(async () => container.querySelector('dialog [data-tone="primary"]').click());
      expect(ctx.sendCommand).toHaveBeenCalledWith('room:transfer-host', { targetParticipantId: 'guest-2' });
      expect(container.querySelector('dialog[open]')).toBeNull();

      render({ ...ctx, session: { ...ctx.session, role: 'guest' } });
      expect(container.querySelectorAll('button.room-lobby-avatar')).toHaveLength(0);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('shows every participant in a six-person lobby', () => {
    const ctx = makeCtx();
    const guest = ctx.roomState.participants[0];
    ctx.roomState.participants = [guest, ...Array.from({ length: 5 }, (_, index) => ({
      ...guest,
      id: `guest-${index + 1}`,
      name: `Guest ${index + 1}`,
      role: 'guest',
    }))];
    ctx.partnerParticipant = ctx.roomState.participants[1];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => root.render(
        <RoomContext.Provider value={ctx}>
          <RoomView onLeave={() => {}} />
        </RoomContext.Provider>
      ));
      const lobbyButton = [...container.querySelectorAll('.room-desktop-tabs button')]
        .find((button) => button.textContent === 'Lobby');
      act(() => lobbyButton.click());
      expect(container.querySelectorAll('.room-lobby-person')).toHaveLength(6);
      expect(container.querySelector('.room-lobby').textContent).toContain('Guest 5');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('inherits light mode and exposes the appearance controls in the room navbar', () => {
    const ctx = makeCtx();
    ctx.roomState.settings.theme = 'ocean';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    localStorage.setItem('duet_home_theme', 'light');

    try {
      act(() => root.render(
        <RoomContext.Provider value={ctx}>
          <RoomView onLeave={() => {}} />
        </RoomContext.Provider>
      ));
      expect(container.querySelector('.duet-room').dataset.appearance).toBe('light');
      expect(container.querySelector('.room-ambient').dataset.theme).toBe('ocean');
      const header = container.querySelector('.room-header');
      const toggle = header.querySelector('button[aria-label="Switch room to dark mode"]');
      expect(toggle).toBeTruthy();
      act(() => toggle.click());
      expect(container.querySelector('.duet-room').dataset.appearance).toBe('dark');
      expect(toggle.getAttribute('aria-label')).toBe('Switch room to light mode');
      const picker = header.querySelector('.room-theme-trigger');
      const options = header.querySelector('#room-theme-options');
      expect(container.querySelector('.room-player-heading .room-theme-trigger')).toBeNull();
      expect(options.hidden).toBe(true);
      act(() => picker.click());
      expect(options.hidden).toBe(false);
      expect(options.querySelectorAll('.room-theme-swatch')).toHaveLength(12);
      expect(options.querySelector('[aria-pressed="true"]').textContent).toContain('Deep Ocean');
      act(() => picker.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      expect(options.hidden).toBe(true);
      expect(document.activeElement).toBe(picker);
    } finally {
      act(() => root.unmount());
      container.remove();
      localStorage.removeItem('duet_home_theme');
      localStorage.removeItem('duet_room_appearance');
    }
  });

  it.each(['audio', 'local'])('omits the video mount for %s and restores it for YouTube', (source) => {
    const ctx = makeCtx();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const renderSource = (nextSource, playerState = 'paused') => {
      act(() => root.render(
        <RoomContext.Provider value={{
          ...ctx,
          playerState,
          myParticipant: { ...ctx.myParticipant, source: nextSource },
        }}>
          <RoomView onLeave={() => {}} />
        </RoomContext.Provider>
      ));
    };

    try {
      renderSource(source);
      expect(container.querySelector('.room-video')).toBeNull();
      expect(ctx.initPlayerForSource).toHaveBeenLastCalledWith(source, null);
      expect(container.textContent).not.toContain('Audio Only plays synced test tones.');

      renderSource('youtube');
      expect(container.querySelector('.room-video').dataset.keepPoster).toBe('true');
      expect(ctx.initPlayerForSource).toHaveBeenLastCalledWith('youtube', expect.any(HTMLElement));

      renderSource('youtube', 'playing');
      expect(container.querySelector('.room-video').dataset.keepPoster).toBe('false');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});

describe('invite share', () => {
  const origShare = Object.getOwnPropertyDescriptor(navigator, 'share');
  const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

  function renderRoom() {
    const ctx = makeCtx();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <RoomContext.Provider value={ctx}>
          <RoomView isDemo={false} onLeave={() => {}} />
        </RoomContext.Provider>
      );
    });
    return { container, root };
  }

  function shareButton(container) {
    return container.querySelector('button[aria-label="Share invite link"], button[aria-label="Invite link copied"]');
  }

  afterEach(() => {
    if (origShare) Object.defineProperty(navigator, 'share', origShare);
    else delete navigator.share;
    if (origClipboard) Object.defineProperty(navigator, 'clipboard', origClipboard);
    else delete navigator.clipboard;
  });

  it('opens the native share sheet with the invite link when navigator.share exists', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { container, root } = renderRoom();
    try {
      await act(async () => { shareButton(container).click(); });
      await act(async () => [...container.querySelectorAll('dialog button')].find(b => b.textContent === 'More sharing options').click());
      expect(share).toHaveBeenCalledTimes(1);
      expect(share).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Duet — listen together',
        url: expect.stringContaining('/room/TEST01'),
      }));
      expect(share.mock.calls[0][0].text).toContain('TEST01');
      expect(share.mock.calls[0][0].text).toContain('Midnight City');
      expect(writeText).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('offers share targets when navigator.share is missing', async () => {
    delete navigator.share;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { container, root } = renderRoom();
    try {
      await act(async () => { shareButton(container).click(); });
      expect(writeText).not.toHaveBeenCalled();
      const dialog = container.querySelector('dialog[open]');
      expect(dialog.querySelector('a[href^="https://wa.me/"]')).not.toBeNull();
      expect(dialog.querySelector('a[href^="mailto:"]')).not.toBeNull();
      expect(dialog.querySelector('input').value).toContain('/room/TEST01');
      expect(container.querySelector('dialog[open]')).not.toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('does nothing when the user dismisses the share sheet', async () => {
    const abort = new Error('Share cancelled');
    abort.name = 'AbortError';
    const share = vi.fn().mockRejectedValue(abort);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { container, root } = renderRoom();
    try {
      await act(async () => { shareButton(container).click(); });
      await act(async () => [...container.querySelectorAll('dialog button')].find(b => b.textContent === 'More sharing options').click());
      expect(share).toHaveBeenCalledOnce();
      expect(writeText).not.toHaveBeenCalled();
      expect(container.querySelector('dialog[open]')).not.toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('offers share targets when native sharing fails', async () => {
    const share = vi.fn().mockRejectedValue(new Error('Share failed'));
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { container, root } = renderRoom();
    try {
      await act(async () => { shareButton(container).click(); });
      await act(async () => [...container.querySelectorAll('dialog button')].find(b => b.textContent === 'More sharing options').click());
      expect(share).toHaveBeenCalledOnce();
      expect(writeText).not.toHaveBeenCalled();
      const dialog = container.querySelector('dialog[open]');
      expect(dialog.querySelector('a[href^="https://wa.me/"]')).not.toBeNull();
      expect(dialog.querySelector('a[href^="mailto:"]')).not.toBeNull();
      expect(dialog.querySelector('input').value).toContain('/room/TEST01');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('bug 19: Clear All needs a confirming second tap and offers Undo', async () => {
    const sendCommand = vi.fn(async (event, payload) => {
      if (event === 'queue:add') return { ok: true, addedItem: { queueItemId: `restored-${payload.track.id}` } };
      return { ok: true };
    });
    const ctx = makeCtx({ sendCommand });
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    try {
      act(() => root.render(<RoomContext.Provider value={ctx}><RoomView /></RoomContext.Provider>));
      const clear = container.querySelector('[aria-label="Clear All"]');
      await act(async () => clear.click());
      expect(sendCommand).not.toHaveBeenCalledWith('queue:clear', {});
      expect(container.querySelector('.room-toast')?.textContent).toContain('Tap Clear All again');
      await act(async () => clear.click());
      expect(sendCommand).toHaveBeenCalledWith('queue:clear', {});
      const undo = [...container.querySelectorAll('.room-toast button')].find((b) => b.textContent === 'Undo');
      expect(undo).toBeTruthy();
      await act(async () => undo.click());
      expect(sendCommand.mock.calls.filter(([event]) => event === 'queue:add')).toHaveLength(ctx.roomState.queue.length);
      expect(sendCommand).toHaveBeenCalledWith('queue:select', expect.objectContaining({ autoplay: false }));
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('bug 19: removing the playing song needs a confirming second tap', async () => {
    const sendCommand = vi.fn().mockResolvedValue({ ok: true });
    const ctx = makeCtx({ sendCommand });
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    try {
      act(() => root.render(<RoomContext.Provider value={ctx}><RoomView /></RoomContext.Provider>));
      const removeCurrent = container.querySelectorAll('[aria-label="Remove track"]')[0];
      await act(async () => removeCurrent.click());
      expect(sendCommand).not.toHaveBeenCalledWith('queue:remove', expect.anything());
      expect(container.querySelector('.room-toast')?.textContent).toContain('Tap remove again');
      await act(async () => removeCurrent.click());
      expect(sendCommand).toHaveBeenCalledWith('queue:remove', { queueItemId: ctx.roomState.currentQueueItemId });
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});

describe('Group E join toast and dock badge', () => {
  it('keeps pending join request toast visible when incoming chat arrives and shows dock badge', () => {
    const req = { id: 'req-1', name: 'Priya', source: 'youtube', requestedAtMs: Date.now() };
    const ctx = makeCtx();
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    const render = (roomState) => act(() => root.render(
      <RoomContext.Provider value={{ ...ctx, roomState }}>
        <RoomView onLeave={() => {}} docked />
      </RoomContext.Provider>
    ));
    try {
      render(ctx.roomState);
      render({
        ...ctx.roomState,
        pendingJoins: [req],
        chat: [{ id: 'm-1', senderId: 'guest-1', senderName: 'Sam', text: 'hello there', sentAtMs: Date.now() }],
      });
      expect(container.querySelector('.room-incoming-has-join')?.textContent).toContain('Priya wants to join');
      expect(container.querySelector('.room-incoming-has-join')?.textContent).toContain('hello there');
      const badge = container.querySelector('.room-dock-bar .dock-badge');
      expect(badge?.textContent).toContain('1 waiting');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});

describe('Auto-DJ capability', () => {
  it('disables the Auto-DJ toggle with an honest message only when the server reports it unavailable', async () => {
    const ctx = makeCtx();
    ctx.roomState = { ...ctx.roomState, autoDjAvailable: false, settings: { ...ctx.roomState.settings, autoDj: false } };
    const container = document.createElement('div');
    const root = createRoot(container);
    document.body.appendChild(container);
    try {
      await act(async () => root.render(
        <RoomContext.Provider value={ctx}><RoomView onLeave={() => {}} /></RoomContext.Provider>
      ));
      const queueTab = [...container.querySelectorAll('button')]
        .find((button) => button.textContent.trim() === 'Queue');
      expect(queueTab).toBeTruthy();
      await act(async () => queueTab.click());
      expect(container.textContent).toContain('Auto-DJ is unavailable.');
      const toggle = [...container.querySelectorAll('button[role="switch"]')]
        .find((el) => el.textContent.includes('Auto-DJ'));
      expect(toggle).toBeTruthy();
      expect(toggle.disabled || toggle.getAttribute('aria-disabled') === 'true').toBe(true);
      // No fake Auto-DJ picks are invented while unavailable.
      expect(container.textContent).not.toContain('Next Auto-DJ picks');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});
