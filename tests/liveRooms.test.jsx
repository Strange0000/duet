// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import LiveRooms from '../src/components/LiveRooms';
import { getLiveRooms } from '../src/services/apiClient';

vi.mock('../src/services/apiClient', () => ({ getLiveRooms: vi.fn() }));

it('refreshes live rooms and sends open rooms through the normal join action', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  const root = createRoot(element);
  const onJoin = vi.fn();
  getLiveRooms.mockResolvedValueOnce([]).mockResolvedValue([
    { roomCode: 'ROOM22', roomName: 'Weeknight listening', track: { title: 'Tonight', artist: 'Studio' }, listenerCount: 2 },
    { roomCode: 'ROOM33', roomName: 'Full room', listenerCount: 6, full: true },
  ]);
  try {
    await act(async () => root.render(<LiveRooms onJoin={onJoin} />));
    expect(element.textContent).toContain('No rooms are live right now.');
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(element.textContent).toContain('Tonight · Studio');
    expect(element.textContent).toContain('2 listening');
    const [join, full] = [...element.querySelectorAll('button')];
    expect(full.disabled).toBe(true);
    act(() => join.click());
    expect(onJoin).toHaveBeenCalledWith('ROOM22');
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
