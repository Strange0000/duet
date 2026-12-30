// @vitest-environment jsdom
// Improvements B (2026-12-30): save queue as playlist, continue
// listening, speaking indicator, invite QR/share polish.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import SavedPlaylists from '../src/components/SavedPlaylists';
import ContinueListening from '../src/components/ContinueListening';
import RoomLobby from '../src/components/RoomLobby';
import RoomQrCode from '../src/components/RoomQrCode';
import { resolvePublicOrigin, PUBLIC_WEB_ORIGIN } from '../src/desktop/desktop.js';
import {
  mergePlaylists, readLocalPlaylists, tracksFromQueue, tracksToAdd,
} from '../src/utils/savedPlaylists';
import {
  mergeRecentRooms, mergeRecentSongs, recordRecentRoom, relativeTime,
  roomsFromHistory, songsFromHistory,
} from '../src/utils/continueListening';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const yt = (id, title) => ({
  id: `yt-${id}`, title, artist: 'Artist', durationSec: 200,
  coverImage: 'https://i.ytimg.com/vi/x/hqdefault.jpg', youtubeId: id,
});
const queueItem = (track) => ({ queueItemId: `qi-${track.id}`, track, addedByName: 'Host' });

function mount(node) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  return {
    container,
    unmount() { act(() => root.unmount()); container.remove(); },
  };
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  delete window.DuetNative;
});

describe('saved playlist track rules', () => {
  it('keeps reusable sources, drops uploads/fixtures/duplicates, strips room-local fields', () => {
    const queue = [
      queueItem({ ...yt('abcdefghijk', 'One'), dedication: 'for you', autoDj: true }),
      queueItem({ id: 's1', title: 'Two', artist: 'A', durationSec: 100, saavnId: 'saavn1' }),
      queueItem({ id: 'u1', title: 'Upload', artist: 'A', durationSec: 100, uploadId: '123e4567-e89b-12d3-a456-426614174000' }),
      queueItem(yt('abcdefghijk', 'One again')),
      queueItem({ id: 'demo', title: 'Fixture', artist: 'A', durationSec: 10, localFixtureId: 'tone' }),
    ];
    const { tracks, skipped } = tracksFromQueue(queue);
    expect(tracks.map((track) => track.title)).toEqual(['One', 'Two']);
    expect(skipped).toBe(3);
    expect(tracks[0]).not.toHaveProperty('dedication');
    expect(tracks[0]).not.toHaveProperty('autoDj');
  });

  it('keeps exactly one playable id so account saves are accepted', () => {
    const queue = [queueItem({
      ...yt('abcdefghijk', 'One'), spotifyUri: 'spotify:track:xyz', saavnId: 'saavn1',
    })];
    const { tracks } = tracksFromQueue(queue);
    expect(tracks[0].youtubeId).toBe('abcdefghijk');
    expect(tracks[0]).not.toHaveProperty('spotifyUri');
    expect(tracks[0]).not.toHaveProperty('saavnId');
  });

  it('dedupes against the current queue when reusing a playlist', () => {
    const playlist = { tracks: [yt('aaaaaaaaaaa', 'A'), yt('bbbbbbbbbbb', 'B')] };
    const queue = [queueItem(yt('aaaaaaaaaaa', 'A'))];
    expect(tracksToAdd(playlist, queue).map((track) => track.title)).toEqual(['B']);
  });

  it('merges account playlists ahead of local ones without duplicates', () => {
    const account = [{ id: 'a1', name: 'Account mix', source: 'account', tracks: [yt('aaaaaaaaaaa', 'A')] }];
    const local = [
      { id: 'a1', name: 'Stale copy', tracks: [yt('bbbbbbbbbbb', 'B')] },
      { id: 'l1', name: 'Device mix', tracks: [yt('ccccccccccc', 'C')] },
    ];
    expect(mergePlaylists(account, local).map((playlist) => playlist.name))
      .toEqual(['Account mix', 'Device mix']);
  });
});

describe('SavedPlaylists dialog', () => {
  it('saves the queue locally for a guest and adds it back in one tap, deduped', async () => {
    const queue = [queueItem(yt('aaaaaaaaaaa', 'Alpha')), queueItem(yt('bbbbbbbbbbb', 'Beta'))];
    const onAddTracks = vi.fn(async (tracks) => ({ ok: true, added: tracks.length, failures: [] }));
    const { container, unmount } = mount(
      <SavedPlaylists queue={queue} roomCode="ABC234" canAdd onAddTracks={onAddTracks} onToast={() => {}} />,
    );
    try {
      await act(async () => container.querySelector('[aria-label="Save queue as playlist"]').click());
      const name = container.querySelector('[aria-label="Playlist name"]');
      expect(name.value).toContain('ABC234');
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, 'Night drive');
        name.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => [...container.querySelectorAll('button')]
        .find((button) => button.textContent.includes('Save this queue')).click());
      expect(readLocalPlaylists()).toHaveLength(1);
      expect(readLocalPlaylists()[0].name).toBe('Night drive');
      expect(container.textContent).toContain('saved on this device');
      // Both songs are already queued: Add is disabled and labelled.
      const add = container.querySelector('[aria-label="Add playlist Night drive to queue"]');
      expect(add.disabled).toBe(true);
      expect(add.textContent).toContain('In queue');
      expect(onAddTracks).not.toHaveBeenCalled();
    } finally { unmount(); }
  });

  it('adds only the missing songs and respects a guest-add block', async () => {
    localStorage.setItem('duet-saved-playlists-v1', JSON.stringify([{
      id: 'l1', name: 'Mix', createdAt: new Date().toISOString(),
      tracks: [yt('aaaaaaaaaaa', 'Alpha'), yt('bbbbbbbbbbb', 'Beta')],
    }]));
    const queue = [queueItem(yt('aaaaaaaaaaa', 'Alpha'))];
    const onAddTracks = vi.fn(async (tracks) => ({ ok: true, added: tracks.length, failures: [] }));
    const blocked = mount(
      <SavedPlaylists queue={queue} roomCode="ABC234" canAdd={false}
        addReason="The host has turned off guest queue additions."
        onAddTracks={onAddTracks} onToast={() => {}} />,
    );
    try {
      await act(async () => blocked.container.querySelector('[aria-label="Save queue as playlist"]').click());
      expect(blocked.container.textContent).toContain('host has turned off guest queue additions');
      expect(blocked.container.querySelector('[aria-label="Add playlist Mix to queue"]').disabled).toBe(true);
    } finally { blocked.unmount(); }

    const allowed = mount(
      <SavedPlaylists queue={queue} roomCode="ABC234" canAdd onAddTracks={onAddTracks} onToast={() => {}} />,
    );
    try {
      await act(async () => allowed.container.querySelector('[aria-label="Save queue as playlist"]').click());
      await act(async () => allowed.container.querySelector('[aria-label="Add playlist Mix to queue"]').click());
      expect(onAddTracks).toHaveBeenCalledTimes(1);
      expect(onAddTracks.mock.calls[0][0].map((track) => track.title)).toEqual(['Beta']);
    } finally { allowed.unmount(); }
  });
});

describe('continue listening data', () => {
  it('merges local rooms, history rooms and the last room, newest first', () => {
    recordRecentRoom({ code: 'ABC234', name: 'Local room', trackTitle: 'Song', at: 1000 });
    recordRecentRoom({ code: 'XYZ789', name: 'Newer room', at: 3000 });
    const history = roomsFromHistory([{
      roomCode: 'ABC234', roomName: 'History name', startedAt: new Date(500).toISOString(),
      endedAt: new Date(2000).toISOString(), memberNames: ['Sumit', 'Friend'],
      plays: [{ title: 'Played', artist: 'A', playedAt: new Date(1500).toISOString(), track: yt('aaaaaaaaaaa', 'Played') }],
    }]);
    const rooms = mergeRecentRooms({
      local: JSON.parse(localStorage.getItem('duet-recent-rooms-v1')),
      history,
      lastRoomCode: 'LAST22',
    });
    expect(rooms.map((room) => room.code)).toEqual(['LAST22', 'XYZ789', 'ABC234']);
    expect(rooms.find((room) => room.code === 'ABC234').people).toEqual(['Sumit', 'Friend']);
  });

  it('merges recent songs without duplicates and formats relative time', () => {
    const historySongs = songsFromHistory([{
      plays: [
        { playedAt: new Date(1000).toISOString(), track: yt('aaaaaaaaaaa', 'Old') },
        { playedAt: new Date(2000).toISOString(), track: yt('bbbbbbbbbbb', 'New') },
      ],
    }]);
    expect(mergeRecentSongs([yt('bbbbbbbbbbb', 'New')], historySongs).map((track) => track.title))
      .toEqual(['New', 'Old']);
    expect(relativeTime(Date.now() - 5 * 60_000)).toBe('5 min ago');
    expect(relativeTime(Date.now() - 26 * 3600_000)).toBe('Yesterday');
  });

  it('shows an honest empty state and fast-rejoin actions from real data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ sessions: [] }))));
    const empty = mount(
      <ContinueListening busy={false} onJoinRoom={() => {}} onPlaySong={() => {}} />,
    );
    try {
      await act(async () => {});
      expect(empty.container.textContent).toContain('No recent rooms or songs on this device yet');
    } finally { empty.unmount(); }

    recordRecentRoom({ code: 'ABC234', name: 'Night room', trackTitle: 'Midnight City', at: Date.now() - 60_000 });
    localStorage.setItem('duet-recent-songs', JSON.stringify([yt('aaaaaaaaaaa', 'Alpha')]));
    const onJoinRoom = vi.fn();
    const onPlaySong = vi.fn();
    const filled = mount(
      <ContinueListening busy={false} onJoinRoom={onJoinRoom} onPlaySong={onPlaySong} />,
    );
    try {
      await act(async () => {});
      await act(async () => filled.container.querySelector('[aria-label="Rejoin room Night room"]').click());
      expect(onJoinRoom).toHaveBeenCalledWith('ABC234');
      await act(async () => filled.container.querySelector('[aria-label="Start a room with Alpha"]').click());
      expect(onPlaySong).toHaveBeenCalledWith(expect.objectContaining({ title: 'Alpha' }));
    } finally { filled.unmount(); }
  });
});

describe('speaking indicator', () => {
  it('marks the speaking person in the Lobby with a reserved slot', () => {
    const { container, unmount } = mount(
      <RoomLobby
        participants={[
          { id: 'host-1', name: 'Host', role: 'host', source: 'youtube', connected: true, speaking: true },
          { id: 'guest-1', name: 'Guest', role: 'guest', source: 'youtube', connected: true, speaking: false },
        ]}
        pendingJoins={[]} canManage approvalRequired={false}
        onApprovalChange={() => {}} respondingToJoin={false} onRespondToJoin={() => {}}
        invite={null}
      />,
    );
    try {
      const rows = container.querySelectorAll('.room-lobby-person');
      expect(rows[0].dataset.speaking).toBe('true');
      expect(rows[1].dataset.speaking).toBe('false');
      // Both rows carry the slot (no layout shift); only one says Speaking.
      expect(container.querySelectorAll('.room-lobby-speaking')).toHaveLength(2);
      expect(container.querySelector('.room-lobby-speaking[data-speaking="true"]').textContent)
        .toContain('Speaking');
    } finally { unmount(); }
  });
});

describe('invite QR and share origin', () => {
  it('never shares a localhost origin', () => {
    expect(resolvePublicOrigin({ origin: 'http://localhost:5173' })).toBe(PUBLIC_WEB_ORIGIN);
    expect(resolvePublicOrigin({ origin: 'https://localhost' })).toBe(PUBLIC_WEB_ORIGIN);
    expect(resolvePublicOrigin({ origin: 'http://127.0.0.1:5173' })).toBe(PUBLIC_WEB_ORIGIN);
    expect(resolvePublicOrigin({ origin: 'https://duet-music-app.pages.dev' }))
      .toBe('https://duet-music-app.pages.dev');
  });

  it('generates the QR locally with a save-image link', async () => {
    const { container, unmount } = mount(
      <RoomQrCode url="https://duet-music-app.pages.dev/room/ABC234" roomCode="ABC234" label="Scan to join ABC234" />,
    );
    try {
      expect(container.textContent).toContain('Making your QR code');
      for (let attempt = 0; attempt < 40 && !container.querySelector('.room-qr-card img'); attempt += 1) {
        // QR generation is async; poll instead of assuming a fixed delay.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
      }
      const img = container.querySelector('.room-qr-card img');
      expect(img).not.toBeNull();
      expect(img.getAttribute('src')).toMatch(/^data:image\/png/);
      expect(container.querySelector('.room-qr-save').getAttribute('download'))
        .toBe('duet-room-ABC234-qr.png');
    } finally { unmount(); }
  });
});
