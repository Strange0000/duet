// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import App from '../src/App.jsx';
import { useRoom } from '../src/context/RoomContext.jsx';
import { emitAck } from '../src/services/socketClient.js';
import { trackSchema } from '../server/src/validators/events.js';

const socketListeners = vi.hoisted(() => new Map());
vi.mock('../src/services/socketClient.js', () => ({
  getSocket: () => ({
    connected: true,
    on: (event, handler) => socketListeners.set(event, handler),
    off: (event) => socketListeners.delete(event),
    emit() {},
  }),
  generateCommandId: () => 'test-command',
  emitAck: vi.fn(),
}));

it.each(['back', 'decline', 'approve'])('shows the join popup and handles %s', async (action) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('YT', { Player: vi.fn() });
  window.history.replaceState(null, '', '/room/TEST22');
  const pending = { roomCode: 'TEST22', requestId: 'pending-1' };
  emitAck.mockImplementation(async (event) => {
    if (event === 'room:join') return { ok: true, ...pending, roomName: 'Evening mix', pendingApproval: true };
    if (event === 'room:join-cancel') return { ok: true };
    return { ok: false };
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<App />));
    await act(async () => vi.dynamicImportSettled());
    const dialog = container.querySelector('dialog[open]');
    expect(dialog.textContent).toContain('Request sent');
    expect(dialog.textContent).toContain('Waiting for the host to let you into Evening mix.');
    const back = [...dialog.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Back');
    expect(back).toBeTruthy();

    if (action === 'approve') {
      await act(async () => {
        socketListeners.get('room:joined')({
          ok: true, roomCode: pending.roomCode, participantId: 'guest', sessionToken: 'test-session', role: 'guest',
          state: {
            roomCode: pending.roomCode, roomVersion: 1, queue: [],
            participants: [{ id: 'guest', role: 'guest', connected: true, source: 'youtube' }],
          },
        });
      });
      await act(async () => vi.dynamicImportSettled());
      expect(container.querySelector('.duet-home')).toBeNull();
      expect(container.querySelector('h1')).not.toBeNull();
    } else {
      if (action === 'decline') {
        act(() => socketListeners.get('room:join-declined')(pending));
        expect(dialog.textContent).toContain('The host declined your request.');
      }
      await act(async () => back.click());
      await act(async () => vi.dynamicImportSettled());
      expect(window.location.pathname).toBe('/');
      expect(container.querySelector('.duet-home')).not.toBeNull();
      if (action === 'back') expect(emitAck).toHaveBeenCalledWith('room:join-cancel', pending, 3000);
    }
    expect(container.querySelector('dialog[open]')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
    window.history.replaceState(null, '', '/');
    localStorage.clear();
    sessionStorage.clear();
    emitAck.mockClear();
    vi.unstubAllGlobals();
  }
});

vi.mock('../src/utils/artworkApi.js', async (original) => ({
  ...await original(),
  fetchSongArtwork: async () => null,
}));

vi.mock('../src/components/RoomView.jsx', () => ({
  default: function RoomPreview({ isDemo }) {
    const { currentTrack } = useRoom();
    return <h1>{isDemo ? 'Demo' : currentTrack?.title}</h1>;
  },
}));

it.each(['/profile', '/studio'])('handles a cancelled auth callback on %s with a retry message', async (path) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState(null, '', path + '#error=access_denied&error_code=access_denied');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<App />));
    await act(async () => vi.dynamicImportSettled());
    expect(location.pathname + location.hash).toBe('/sign-in');
    expect(container.querySelector('h1').textContent).toBe('Sign in to Duet');
    expect(container.textContent).toContain('Sign-in was cancelled. You can try again.');
  } finally {
    act(() => root.unmount());
    container.remove();
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
  }
});

it('starts a shareable room on the exact track selected on the Tracks page', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('YT', { Player: vi.fn() });
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/tracks');

  emitAck.mockImplementation(async (event, payload) => {
    if (event === 'room:create') {
      expect(payload.initialTracks).toHaveLength(1);
      const track = trackSchema.parse(payload.initialTracks[0]);
      return {
        ok: true,
        roomCode: 'TRACK2',
        participantId: 'host',
        sessionToken: 'token',
        role: 'host',
        state: {
          roomCode: 'TRACK2',
          roomVersion: 1,
          participants: [{ id: 'host', role: 'host', connected: true, source: 'youtube' }],
          currentQueueItemId: 'queue-entry',
          queue: [{ queueItemId: 'queue-entry', track }],
          playback: { playbackState: 'paused', trackVersion: 1, durationMs: track.durationSec * 1000 },
        },
      };
    }
    if (event === 'player:play') return { ok: true };
    return { ok: false };
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => vi.dynamicImportSettled());

    const cards = [...container.querySelectorAll('.home-shelf-track')];
    expect(cards).toHaveLength(10);
    const selected = cards.find((button) => button.getAttribute('aria-label').startsWith('Play Boston'));
    await act(async () => selected.click());
    await act(async () => vi.dynamicImportSettled());

    expect(emitAck).toHaveBeenCalledWith('room:create', {
      name: 'Host', isPublic: true, appearance: 'dark',
      source: 'youtube',
      initialTracks: [expect.objectContaining({ title: 'Boston', youtubeId: 'Xh0GyxWgKPs' })],
    }, 60000);
    expect(emitAck).toHaveBeenCalledWith('player:play', expect.objectContaining({ positionMs: 0 }));
    expect(window.location.pathname).toBe('/room/TRACK2');
    expect(container.querySelector('h1')?.textContent).toBe('Boston');
  } finally {
    act(() => root.unmount());
    container.remove();
    window.history.replaceState(null, '', '/');
    localStorage.clear();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  }
});

it('keeps a failed invitation visible and retries the same code through host approval', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('YT', { Player: vi.fn() });
  window.history.replaceState(null, '', '/room/TEST22');
  let attempts = 0;
  emitAck.mockImplementation(async (event, payload) => {
    if (event !== 'room:join') return { ok: false };
    if (++attempts === 1) throw Error('Request timed out (room:join)');
    return { ok: true, pendingApproval: true, roomCode: payload.roomCode, requestId: 'retry' };
  });
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  try {
    await act(async () => root.render(<App />));
    expect(node.querySelector('[role=alert]').textContent).toContain('connection');
    expect(node.querySelector('h1').textContent).toContain('TEST22');
    await act(async () => node.querySelector('button').click());
    await act(async () => vi.dynamicImportSettled());
    expect(attempts).toBe(2);
    expect(node.querySelector('dialog[open]').textContent).toContain('TEST22');
  } finally {
    act(() => root.unmount());
    node.remove();
    window.history.replaceState(null, '', '/');
    emitAck.mockReset();
    vi.unstubAllGlobals();
  }
});

it('resends after disconnect and ignores late close notices for the previous request', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('YT', { Player: vi.fn() });
  history.replaceState(null, '', '/room/TEST22');
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  let attempts = 0;
  emitAck.mockImplementation(async event => event === 'room:join'
    ? { ok: true, roomCode: 'TEST22', pendingApproval: true, requestId: String(++attempts) }
    : { ok: false });
  try {
    await act(async () => root.render(<App />));
    await act(async () => vi.dynamicImportSettled());
    act(() => socketListeners.get('disconnect')());
    expect(node.textContent).toContain('Connection lost');
    await act(async () => [...node.querySelectorAll('button')].find(b => b.textContent === 'Send again').click());
    expect(attempts).toBe(2);
    act(() => socketListeners.get('room:join-ended')({ roomCode: 'TEST22', requestId: '1' }));
    expect(node.textContent).toContain('Request sent');
    act(() => socketListeners.get('room:join-ended')({ roomCode: 'TEST22', requestId: '2' }));
    expect(node.textContent).toContain('Room closed');
    await act(async () => node.querySelector('dialog button').click());
    expect(node.querySelector('dialog')).toBeNull();
  } finally {
    act(() => root.unmount());
    node.remove();
    history.replaceState(null, '', '/');
    emitAck.mockReset();
    vi.unstubAllGlobals();
  }
});
