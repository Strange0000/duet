// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import AppHome from '../src/components/AppHome';
import { getLiveRooms } from '../src/services/apiClient';
import { useCommunitySession } from '../src/services/communityClient';

vi.mock('../src/services/apiClient', () => ({ getLiveRooms: vi.fn() }));
vi.mock('../src/services/communityClient', () => ({
  useCommunitySession: vi.fn(),
  useCommunityData: () => ({ data: null }),
}));
vi.mock('../src/services/trendingApi', () => ({
  curatedTrendingFallback: () => [
    { id: 'song-1', title: 'Midnight City', artist: 'Test Artist', coverImage: '', rank: 1 },
  ],
  fetchLiveTrendingSongs: vi.fn(() => Promise.reject(new Error('offline'))),
}));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  getLiveRooms.mockReset();
  useCommunitySession.mockReset();
});

async function render(props = {}) {
  const element = document.createElement('div');
  const root = createRoot(element);
  const handlers = {
    onCreateRoom: vi.fn(),
    onJoinRoom: vi.fn(),
    onNavigate: vi.fn(),
    ...props,
  };
  await act(async () => root.render(<AppHome {...handlers} />));
  return { element, root, handlers };
}

it('guest home: live-room stories join, code join validates, bottom nav navigates in-app', async () => {
  useCommunitySession.mockReturnValue(null);
  getLiveRooms.mockResolvedValue([
    { roomCode: 'ROOM22', roomName: 'Weeknight listening', track: { title: 'Tonight', artist: 'Studio' }, listenerCount: 2 },
  ]);
  const { element, root, handlers } = await render();
  try {
    expect(element.textContent).toContain('Listening as a guest.');
    expect(element.textContent).toContain('Weeknight listening');
    expect(element.textContent).toContain('Curated picks');

    const story = [...element.querySelectorAll('button')]
      .find((b) => b.getAttribute('aria-label')?.startsWith('Join Weeknight listening'));
    act(() => story.click());
    expect(handlers.onJoinRoom).toHaveBeenCalledWith('ROOM22', 'youtube');

    const input = element.querySelector('#app-home-room-code');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'bad!');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      element.querySelector('.app-home-join')
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(element.textContent).toContain('Enter the six-character room code.');

    const nav = [...element.querySelectorAll('.app-home-nav a')];
    expect(nav.map((a) => a.textContent)).toEqual(['Home', 'Live', 'Create', 'Messages', 'Sign in']);
    act(() => nav[1].click());
    expect(handlers.onNavigate).toHaveBeenCalledWith('/live');

    const track = [...element.querySelectorAll('button')]
      .find((b) => b.getAttribute('aria-label')?.startsWith('Start a room with Midnight City'));
    act(() => track.click());
    expect(handlers.onCreateRoom).toHaveBeenCalledWith('youtube', expect.objectContaining({ id: 'song-1' }));
  } finally {
    act(() => root.unmount());
  }
});

it('signed-in home: honest empty live state, profile in bottom nav, no guest note', async () => {
  useCommunitySession.mockReturnValue({
    access_token: 'token',
    user: { user_metadata: { display_name: 'Sumit' } },
  });
  getLiveRooms.mockResolvedValue([]);
  const { element, root } = await render();
  try {
    expect(element.textContent).toContain('No live rooms yet — be the first to start one.');
    expect(element.textContent).toContain('Sumit');
    expect(element.textContent).not.toContain('Listening as a guest.');
    const nav = [...element.querySelectorAll('.app-home-nav a')];
    expect(nav.at(-1).textContent).toBe('Profile');
    expect(element.querySelector('[aria-label="Notifications"]')).toBeTruthy();
  } finally {
    act(() => root.unmount());
  }
});
