// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ComingUp } from '../src/components/ScheduledParties';
import { requestParties } from '../src/services/partyClient';

vi.mock('../src/services/partyClient', () => ({
  partyLocalTime: (date) => date,
  partyPushSubscription: vi.fn(),
  requestParties: vi.fn(),
}));

let container;
let root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  vi.resetAllMocks();
});

it('shows a schedule action when there are no upcoming rooms', async () => {
  requestParties.mockResolvedValue({ parties: [] });
  await act(async () => root.render(<ComingUp />));
  expect(container.textContent).toContain('No upcoming rooms yet.');
  expect(container.querySelector('.home-upcoming-empty a').getAttribute('href')).toBe('/scheduled');
});

it('keeps the room list when upcoming rooms exist', async () => {
  requestParties.mockResolvedValue({ parties: [{
    roomId: 'ROOM01',
    title: 'Friday listening room',
    startsAt: new Date(Date.now() + 60_000).toISOString(),
  }] });
  await act(async () => root.render(<ComingUp />));
  expect(container.textContent).toContain('Friday listening room');
  expect(container.querySelector('.home-upcoming-empty')).toBeNull();
});
