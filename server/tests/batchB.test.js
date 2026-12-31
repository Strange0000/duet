// Batch B (1.0.29): room/playback server fixes.
import { describe, expect, it, vi } from 'vitest';
import { RoomStore } from '../src/stores/roomStore.js';

const track = (id) => ({
  id, title: id, artist: 'A', album: 'B', durationSec: 240, youtubeId: `yt-${id}`,
});

function roomWithDj() {
  const store = new RoomStore({ maxParticipants: 6 });
  const host = store.createRoom({ name: 'Host', initialTracks: [track('one'), track('two')] });
  const guest = store.joinRoom({ roomCode: host.room.code, name: 'Guest' });
  store.attachSocket(host.room.code, host.participantId, 'host-sock');
  store.attachSocket(host.room.code, guest.participantId, 'guest-sock');
  return { store, host, guest, room: host.room };
}

describe('B2 DJ disconnect at the last song stops, never wraps', () => {
  it('auto-advance on DJ disconnect respects the queue boundary', () => {
    const { store, host, guest, room } = roomWithDj();
    // DJ is the guest; current song is the LAST in the queue, playing.
    room.currentDjId = guest.participantId;
    store.stepTrack(room.code, guest.participantId, 1);
    expect(room.currentQueueItemId).toBe(room.queue.at(-1).queueItemId);
    store.play(room.code, guest.participantId, { positionMs: 239000, exactPosition: true });
    // Host already reported this track ended (gated on the DJ).
    const hostP = room.participants.get(host.participantId);
    hostP.startedTrackVersion = room.playback.trackVersion;
    store.updatePlayerStatus(room.code, host.participantId, {
      endedTrackVersion: room.playback.trackVersion,
    });
    expect(hostP.endedPlayback?.version).toBe(room.playback.trackVersion);
    const version = room.playback.trackVersion;
    store.markDisconnected(room.code, guest.participantId, null, null, { socketId: 'guest-sock' });
    // Stopped at the boundary on the same (last) song, paused at 0 —
    // not wrapped to the first song.
    expect(room.currentDjId).toBeNull();
    expect(room.currentQueueItemId).toBe(room.queue.at(-1).queueItemId);
    expect(room.playback.trackVersion).toBe(version);
    expect(room.playback.playbackState).toBe('paused');
    expect(room.playback.anchorPositionMs).toBe(0);
    expect(room.playback.endedQueueTrackVersion).toBe(version);
  });
});

describe('B7 play/pause/seek expectedTrackVersion guard', () => {
  it('stale-track transport commands are skipped, current ones apply', () => {
    const { store, host, room } = roomWithDj();
    const version = room.playback.trackVersion;
    expect(store.play(room.code, host.participantId, {
      positionMs: 1000, exactPosition: true, expectedTrackVersion: version + 1,
    }).skipped).toBe('stale_track');
    expect(room.playback.playbackState).toBe('paused');

    expect(store.play(room.code, host.participantId, {
      positionMs: 1000, exactPosition: true, expectedTrackVersion: version,
    }).skipped).toBeUndefined();
    expect(room.playback.playbackState).toBe('playing');

    expect(store.seek(room.code, host.participantId, {
      positionMs: 60000, expectedTrackVersion: version + 1,
    }).skipped).toBe('stale_track');
    expect(store.pause(room.code, host.participantId, {
      positionMs: 2000, expectedTrackVersion: version + 1,
    }).skipped).toBe('stale_track');
    expect(room.playback.playbackState).toBe('playing');

    // No expectedTrackVersion (older clients) still works.
    expect(store.pause(room.code, host.participantId, { positionMs: 2000 }).skipped).toBeUndefined();
    expect(room.playback.playbackState).toBe('paused');
  });
});

describe('B3 pre-join chat stays private', () => {
  it('late joiner state excludes earlier chat; host state keeps it', () => {
    const { store, host, guest, room } = roomWithDj();
    // Message sent before guest joined would need join order control;
    // simulate by backdating visibility.
    store.addChatMessage(room.code, host.participantId, 'before you arrived');
    room.participants.get(guest.participantId).chatVisibleFromMs = Date.now() + 60000;
    expect(store.serializeRoom(room, guest.participantId).chat).toHaveLength(0);
    expect(store.serializeRoom(room, host.participantId).chat).toHaveLength(1);
  });
  it('socket layer never serialises a member state without a viewer', async () => {
    const { readFileSync } = await import('node:fs');
    const handlers = readFileSync(new URL('../src/sockets/registerSocketHandlers.js', import.meta.url), 'utf8');
    expect(handlers).not.toMatch(/serializeRoom\((res|result|ctx|created|rec)\.room\)/);
    expect(handlers).toContain('broadcastStateForViewers');
  });
});

describe('B4 kick-ban does not ban the host shared IP', () => {
  it('guest on host Wi-Fi: IP not banned, account still bans; other IP bans', () => {
    const { store, host, guest, room } = roomWithDj();
    room.creatorKey = 'ip:home';
    room.participants.get(guest.participantId).banKeys = ['ip:home', 'acct:bad'];
    store.kickParticipant(room.code, host.participantId, guest.participantId, { ban: true });
    expect(room.bannedKeys.has('ip:home')).toBe(false);
    expect(store.joinRoom({ roomCode: room.code, name: 'Roommate', banKeys: ['ip:home'] }).error).toBeUndefined();
    expect(store.joinRoom({ roomCode: room.code, name: 'Alias', banKeys: ['acct:bad'] }).code).toBe('BANNED');
  });
  it('returning member token is never locked out by a shared-IP ban', () => {
    const { store, host, guest, room } = roomWithDj();
    room.bannedKeys.add('ip:shared');
    const rejoined = store.joinRoom({
      roomCode: room.code, name: 'Guest', sessionToken: guest.sessionToken, banKeys: ['ip:shared'],
    });
    expect(rejoined.error).toBeUndefined();
    expect(rejoined.participantId).toBe(guest.participantId);
    expect(host.participantId).toBeTruthy();
  });
});

describe('B6 host leaving to a disconnected-only room does not deadlock', () => {
  it('promoted disconnected host gets a grace timer and room recovers', () => {
    vi.useFakeTimers();
    try {
      const store = new RoomStore({ maxParticipants: 6, hostGraceMs: 1000, guestGraceMs: 1000 });
      const host = store.createRoom({ name: 'Host', initialTracks: [track('one')] });
      const guest = store.joinRoom({ roomCode: host.room.code, name: 'Guest' });
      store.attachSocket(host.room.code, host.participantId, 'h');
      store.attachSocket(host.room.code, guest.participantId, 'g');
      store.markDisconnected(host.room.code, guest.participantId, null, null, { socketId: 'g' });
      const res = store.leaveRoom(host.room.code, host.participantId);
      expect(res.promotedId).toBe(guest.participantId);
      expect(host.room.hostGraceTimer).toBeTruthy();
      // A connected joiner arrives during grace; after expiry they host.
      const third = store.joinRoom({ roomCode: host.room.code, name: 'Third' });
      store.attachSocket(host.room.code, third.participantId, 't');
      vi.advanceTimersByTime(1100);
      expect(host.room.participants.get(third.participantId).role).toBe('host');
    } finally {
      vi.useRealTimers();
    }
  });
});
