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
    { roomCode: 'ROOM44', roomName: 'Private party', listenerCount: 1, requireApproval: true },
    { roomCode: 'ROOM33', roomName: 'Full room', listenerCount: 6, full: true },
  ]);
  try {
    await act(async () => root.render(<LiveRooms onJoin={onJoin} />));
    expect(element.textContent).toContain('No rooms are live right now.');
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(element.textContent).toContain('Tonight · Studio');
    expect(element.textContent).toContain('2 listening');
    const [join, locked, full] = [...element.querySelectorAll('button')];
    expect(locked.textContent).toContain('Request to join');
    expect(element.textContent).toContain('Host approval');
    expect(full.disabled).toBe(true);
    act(() => join.click());
    expect(onJoin).toHaveBeenCalledWith('ROOM22');
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('preserves a slow first load, stops background polling and refreshes on return', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let hidden = false;
  const visibility = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  const node = document.createElement('div');
  const root = createRoot(node);
  let resolve;
  getLiveRooms.mockReset().mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue([]);
  try {
    await act(async () => root.render(<LiveRooms />));
    await act(async () => vi.advanceTimersByTimeAsync(45000));
    expect(getLiveRooms).toHaveBeenCalledTimes(1);
    expect(getLiveRooms.mock.calls[0][0].aborted).toBe(false);
    await act(async () => resolve([]));
    expect(node.textContent).toContain('No rooms are live');
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => vi.advanceTimersByTimeAsync(60000));
    expect(getLiveRooms).toHaveBeenCalledTimes(1);
    hidden = false;
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(getLiveRooms).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    visibility.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
