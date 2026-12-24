// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import MusicFriends from '../src/components/MusicFriends';
import { communityRequest } from '../src/services/communityClient';

const peer = { name: 'Sam', handle: 'sam', room: { roomCode: 'XYZ234', requireApproval: true, playing: true, track: { title: 'City' } } };
const song = { title: 'City', artist: 'M83', youtubeId: 'dX3k_QDnzHE' };
vi.mock('../src/services/communityClient', () => ({
  communityRequest: vi.fn(async () => ({})),
  useCommunitySession: () => ({ access_token: 'test' }),
  useCommunitySessionLoad: () => ({ error: '', retry: null }),
  useCommunityData: path => ({ refresh: vi.fn(), data: path === '/friends' ? { friends: [peer] } :
    path.startsWith('/taste/') ? { peer, score: 80, mix: [song], genres: ['Pop'], tracks: [], artists: [] } :
      { items: [{ id: 'one', sender: peer, song, note: 'Hello', startSec: 32, deliverAt: new Date().toISOString() }] } }),
}));

it('offers approval-aware joins, shared playback and a private song picker', async () => {
  const node = document.createElement('div');
  const root = createRoot(node);
  const start = vi.fn();
  try {
    act(() => root.render(<MusicFriends onStart={start}/>));
    expect(node.querySelector('a[href="/room/XYZ234"]').textContent).toBe('Ask to join');
    expect(node.textContent).toContain('80% in common');
    await act(async () => node.querySelector('.mf-detail [data-variant="primary"]').click());
    expect(start).toHaveBeenCalledWith([song], 0, 'sam', 'test');
    act(() => node.querySelector('.mf-detail header button').click());
    expect(node.querySelector('.social-song-picker')).toBeTruthy();
  } finally { act(() => root.unmount()); }
});

it('opens a dedication at its timestamp and saves it to memories', async () => {
  history.replaceState({}, '', '/friends?view=received&id=one');
  const node = document.createElement('div');
  const root = createRoot(node);
  const start = vi.fn();
  try {
    act(() => root.render(<MusicFriends onStart={start}/>));
    await act(async () => node.querySelector('footer button').click());
    expect(start).toHaveBeenCalledWith([song], 32, 'sam', 'test');
    await act(async () => node.querySelector('footer button:last-child').click());
    expect(communityRequest).toHaveBeenCalledWith('/dedications/one', 'test', { method: 'PUT', body: { saved: true } });
  } finally { act(() => root.unmount()); history.replaceState({}, '', '/'); }
});
