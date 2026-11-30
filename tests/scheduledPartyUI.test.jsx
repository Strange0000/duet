// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import ScheduledParties from '../src/components/ScheduledParties';
import { requestParties } from '../src/services/partyClient';

vi.mock('../src/services/partyClient', () => ({
  requestParties: vi.fn(), partyLocalTime: () => 'Friday at 6 PM', partyPushSubscription: vi.fn(),
}));

it('enables the invite at the scheduled time, before the next poll', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  const root = createRoot(element);
  requestParties.mockResolvedValue({ party: {
    title: 'Listening night', startsAt: new Date(Date.now() + 1000).toISOString(), joinOpen: false,
  } });
  try {
    await act(async () => root.render(<ScheduledParties roomId="ROOM22" />));
    const join = [...element.querySelectorAll('button')].find((button) => button.textContent === 'Join room');
    expect(join.disabled).toBe(true);
    await act(async () => vi.advanceTimersByTimeAsync(1020));
    expect(requestParties).toHaveBeenCalledTimes(1);
    expect(join.disabled).toBe(false);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('labels upcoming, live, and missed rooms and prefills the planner', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  const now = Date.now();
  requestParties.mockResolvedValue({ parties: [
    { roomId: 'ROOM22', title: 'Future room', startsAt: new Date(now + 60000).toISOString() },
    { roomId: 'ROOM33', title: 'Open room', startsAt: new Date(now - 60000).toISOString() },
    { roomId: 'ROOM44', title: 'Missed room', startsAt: new Date(now - 1800000).toISOString(), everJoined: false },
  ] });
  try {
    await act(async () => root.render(<ScheduledParties />));
    expect([...element.querySelectorAll('.party-list-row small')].map((item) => item.textContent)).toEqual(['Upcoming', 'Live now — Join', 'Missed']);
    act(() => [...element.querySelectorAll('button')].find((item) => item.textContent === 'Plan again').click());
    expect(element.querySelector('input[name="title"]').value).toBe('Missed room');
  } finally {
    act(() => root.unmount());
    element.remove();
    vi.unstubAllGlobals();
  }
});
