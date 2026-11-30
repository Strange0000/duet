// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import ListeningHistory from '../src/components/ListeningHistory';
import { groupHistory, requestHistory } from '../src/services/historyClient';

vi.mock('../src/services/historyClient', { spy: true });

it('groups newest history first and replays the session’s songs in their recorded order', async () => {
  const first = { id: 'second-id', title: 'First heard', artist: 'Artist' };
  const second = { id: 'first-id', title: 'Second heard', artist: 'Artist' };
  const sessions = [
    { id: 'old', startedAt: '2026-11-19T15:00:00', memberNames: ['Guest'], roomName: 'Earlier room', plays: [] },
    { id: 'week', startedAt: '2026-11-25T15:00:00', memberNames: ['Guest'], roomName: 'Recent room', plays: [] },
    { id: 'today', startedAt: '2026-11-29T11:00:00', memberNames: ['Guest'], roomName: 'Guest room',
      plays: [first, second].map((track) => ({ id: track.id, title: track.title, artist: track.artist, track })) },
  ];
  const groups = groupHistory(sessions, new Date(2026, 10, 29, 18));
  expect(Object.values(groups).flat().map(({ id }) => id)).toEqual(['today', 'week', 'old']);
  vi.mocked(requestHistory).mockResolvedValue(sessions);
  const replay = vi.fn().mockResolvedValue(undefined);
  const container = document.createElement('div');
  const root = createRoot(container);
  document.body.append(container);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(<ListeningHistory onBack={() => {}} onReplay={replay} />));
    const session = [...container.querySelectorAll('article')].find((article) => article.querySelector('h3').textContent === 'Guest room');
    const button = [...session.querySelectorAll('button')].find((node) => /Replay — \d+ songs?, \d+ min/.test(node.textContent));
    await act(async () => button.click());
    expect(replay).toHaveBeenCalledWith([first, second], 'today');
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it('replays the first 50 songs from a 73-song session with one labelled tap', async () => {
  const tracks = Array.from({ length: 73 }, (_, index) => ({
    id: String(index),
    title: `Song ${index + 1}`,
    artist: 'Artist',
  }));
  vi.mocked(requestHistory).mockResolvedValue([{
    id: 'long-session',
    roomName: 'Guest room',
    startedAt: '2026-11-29T11:00:00',
    memberNames: ['Guest'],
    plays: tracks.map((track) => ({ ...track, track })),
  }]);
  const replay = vi.fn().mockResolvedValue(undefined);
  const container = document.createElement('div');
  const root = createRoot(container);
  document.body.append(container);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(<ListeningHistory onBack={() => {}} onReplay={replay} />));
    const button = [...container.querySelectorAll('button')]
      .find((node) => node.textContent.trim() === 'Replay first 50 of 73 songs');
    expect(button).toBeDefined();
    await act(async () => button.click());
    expect(replay).toHaveBeenCalledExactlyOnceWith(tracks.slice(0, 50), 'long-session');
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
