import { describe, it, expect, beforeEach } from 'vitest';
import { RoomStore, generateSecureRoomCode } from '../src/stores/roomStore.js';

const sampleTrack = {
  id: 'trk-1',
  title: 'Midnight City',
  artist: 'M83',
  album: "Hurry Up, We're Dreaming",
  durationSec: 240,
  youtubeId: 'dX3k_QDnzHE',
};

const secondTrack = {
  id: 'trk-2',
  title: 'Resonance',
  artist: 'HOME',
  album: 'Odyssey',
  durationSec: 212,
  youtubeId: '8GW6sLrK40k',
};

describe('RoomStore unit tests', () => {
  let store;

  beforeEach(() => {
    store = new RoomStore({ ttlMs: 60000, maxParticipants: 2, hostGraceMs: 5000 });
  });

  it('keeps the current singer when a disconnected singer returns and restores DJ control after karaoke', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack] });
    const { room, participantId } = host;
    const guest = store.joinRoom({ roomCode: room.code, name: 'Guest' });
    store.attachSocket(room.code, participantId, 'host');
    store.attachSocket(room.code, guest.participantId, 'guest');
    const person = room.participants.get(participantId);
    room.currentDjId = guest.participantId;
    store.updateKaraoke(room, person, { action: 'start' });
    const { sessionId } = room.karaoke;
    expect(store.transferDj(room.code, participantId, { action: 'take-back' }).code).toBe('KARAOKE_ACTIVE');
    expect(store.play(room.code, guest.participantId).code).toBe('UNAUTHORIZED');
    store.updateKaraoke(room, person, { action: 'singer', singerId: guest.participantId, sessionId });
    expect(store.karaokeState(room).order[0]).toBe(guest.participantId);
    store.markDisconnected(room.code, guest.participantId);
    store.attachSocket(room.code, guest.participantId, 'rejoined');
    expect(store.karaokeState(room).order).toEqual([participantId, guest.participantId]);
    store.updateKaraoke(room, person, { action: 'stop', sessionId });
    expect(store.serializeRoom(room).currentDjId).toBe(guest.participantId);
    expect(store.play(room.code, guest.participantId).error).toBeUndefined();
  });

  it('generates 6-character unambiguous room codes', () => {
    const code = generateSecureRoomCode();
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
  });

  it('creates a room with host role and unique session token', () => {
    const res = store.createRoom({ name: 'Sumit', source: 'youtube', initialTracks: [sampleTrack] });
    expect(res.room.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(res.role).toBe('host');
    expect(res.sessionToken.length).toBeGreaterThanOrEqual(32);
    expect(res.room.queue).toHaveLength(1);
    expect(res.room.playback.durationMs).toBe(240000);
  });

  it('allows a guest to join and rejects a third participant', () => {
    const host = store.createRoom({ name: 'Host' });
    const guest = store.joinRoom({ roomCode: host.room.code, name: 'Guest' });
    expect(guest.role).toBe('guest');
    expect(guest.error).toBeUndefined();

    const third = store.joinRoom({ roomCode: host.room.code, name: 'Third' });
    expect(third.code).toBe('ROOM_FULL');
  });

  it('allows up to 6 participants and rejects the 7th with the real limit in the message', () => {
    const sixStore = new RoomStore({ ttlMs: 60000, maxParticipants: 6, hostGraceMs: 5000 });
    const host = sixStore.createRoom({ name: 'Host' });
    for (let i = 1; i <= 5; i += 1) {
      const guest = sixStore.joinRoom({ roomCode: host.room.code, name: `Guest${i}` });
      expect(guest.error).toBeUndefined();
      expect(guest.role).toBe('guest');
    }
    expect(sixStore.serializeRoom(host.room).participants).toHaveLength(6);

    const seventh = sixStore.joinRoom({ roomCode: host.room.code, name: 'Seventh' });
    expect(seventh.code).toBe('ROOM_FULL');
    expect(seventh.error).toBe('Room is full (maximum 6 participants)');

    // The approval path (requestJoin) reports the same limit.
    const requested = sixStore.requestJoin({ roomCode: host.room.code, name: 'Eighth', socketId: 'sock-8' });
    expect(requested.code).toBe('ROOM_FULL');
    expect(requested.error).toBe('Room is full (maximum 6 participants)');
  });

  it('enforces host authority on playback and queue mutations', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack] });
    const guest = store.joinRoom({ roomCode: host.room.code, name: 'Guest' });

    const guestPlay = store.play(host.room.code, guest.participantId, {});
    expect(guestPlay.code).toBe('UNAUTHORIZED');

    const guestSeek = store.seek(host.room.code, guest.participantId, { positionMs: 10000 });
    expect(guestSeek.code).toBe('UNAUTHORIZED');

    const hostPlay = store.play(host.room.code, host.participantId, { positionMs: 15000, exactPosition: true });
    expect(hostPlay.error).toBeUndefined();
    expect(hostPlay.room.playback.playbackState).toBe('playing');
    expect(hostPlay.room.playback.anchorPositionMs).toBe(15000);
  });

  it('handles duplicate commandId idempotently and skips stale roomVersion', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    const v1 = host.room.roomVersion;

    const first = store.play(host.room.code, host.participantId, {
      positionMs: 5000, exactPosition: true,
      commandId: 'cmd-1',
      expectedRoomVersion: v1,
    });
    expect(first.skipped).toBeUndefined();
    const v2 = first.room.roomVersion;
    expect(v2).toBe(v1 + 1);

    const dup = store.play(host.room.code, host.participantId, {
      positionMs: 9000,
      commandId: 'cmd-1',
    });
    expect(dup.skipped).toBe('duplicate_command');
    expect(dup.room.playback.anchorPositionMs).toBe(5000);

    const stale = store.pause(host.room.code, host.participantId, {
      commandId: 'cmd-2',
      expectedRoomVersion: v1,
    });
    expect(stale.skipped).toBe('stale_version');
  });

  it('supports single-advance protection when both devices report track end', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack] });
    const guest = store.joinRoom({ roomCode: host.room.code, name: 'Guest' });
    store.play(host.room.code, host.participantId, {});

    const tv = host.room.playback.trackVersion;
    const r1 = store.updatePlayerStatus(host.room.code, host.participantId, { endedTrackVersion: tv });
    const r2 = store.updatePlayerStatus(host.room.code, guest.participantId, { endedTrackVersion: tv });

    expect(r1.autoAdvanced).toBe(true);
    expect(r2.autoAdvanced).toBe(false);
    expect(host.room.playback.trackId).toBe('trk-2');
  });

  it('cleans up expired rooms', () => {
    const shortStore = new RoomStore({ ttlMs: 10 });
    const host = shortStore.createRoom({ name: 'Host' });
    host.room.expiresAtMs = Date.now() - 5;
    const removed = shortStore.cleanupExpired();
    expect(removed).toBe(1);
    expect(shortStore.getRoom(host.room.code)).toBeNull();
  });

  it('allows guest to control playback and queue (not room settings) when allowGuestControl is enabled', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    const guest = store.joinRoom({ roomCode: host.room.code, name: 'Guest' });

    // Blocked by default
    expect(store.play(host.room.code, guest.participantId).code).toBe('UNAUTHORIZED');
    expect(store.updateSettings(host.room.code, guest.participantId, { theme: 'aurora' }).code).toBe('UNAUTHORIZED');

    // Host enables allowGuestControl
    const settingsRes = store.updateSettings(host.room.code, host.participantId, {
      allowGuestControl: true,
    });
    expect(settingsRes.room.settings.allowGuestControl).toBe(true);

    // Guest can now control playback and queue; settings stay host admin (bug 6)
    const playRes = store.play(host.room.code, guest.participantId, { positionMs: 5000 });
    expect(playRes.error).toBeUndefined();
    expect(playRes.room.playback.playbackState).toBe('playing');

    const addRes = store.addToQueue(host.room.code, guest.participantId, { track: secondTrack });
    expect(addRes.error).toBeUndefined();
    expect(addRes.room.queue).toHaveLength(2);

    const guestSettings = store.updateSettings(host.room.code, guest.participantId, { theme: 'aurora' });
    expect(guestSettings.code).toBe('UNAUTHORIZED');
    expect(host.room.settings.theme).not.toBe('aurora');
    expect(store.updateSettings(host.room.code, guest.participantId, { appearance: 'light' }).code).toBe('UNAUTHORIZED');
    store.updateSettings(host.room.code, host.participantId, { appearance: 'light' });
    expect(store.serializeRoom(host.room).settings.appearance).toBe('light');
  });

  it('lets guests add songs in a new room until the host disables it', () => {
    const { room, participantId } = store.createRoom({ initialTracks: [sampleTrack] });
    const guest = store.joinRoom({ roomCode: room.code, name: 'Guest' });
    expect(room.settings.allowGuestQueue).toBe(true);
    expect(room.settings.allowGuestControl).toBe(false);
    expect(store.addToQueue(room.code, guest.participantId, { track: secondTrack }).addedItem.track)
      .toEqual(secondTrack);

    store.updateSettings(room.code, participantId, { allowGuestQueue: false });
    const thirdTrack = { ...secondTrack, id: 'third-track', youtubeId: 'another-video' };
    expect(store.addToQueue(room.code, guest.participantId, { track: thirdTrack }))
      .toMatchObject({ code: 'UNAUTHORIZED' });
    expect(room.queue).toHaveLength(2);
  });

  it('does not add the same waiting or playing track twice', () => {
    const { room, participantId } = store.createRoom({ initialTracks: [sampleTrack] });
    const firstAdd = store.addToQueue(room.code, participantId, { track: secondTrack });
    expect(firstAdd.addedItem).toBeDefined();
    expect(store.addToQueue(room.code, participantId, { track: secondTrack })).toMatchObject({ alreadyInQueue: true });

    store.play(room.code, participantId, { positionMs: 5000 });
    const playback = { ...room.playback };
    const version = room.roomVersion;
    const duplicate = { ...sampleTrack, id: 'yt-dX3k_QDnzHE' };
    expect(store.addToQueue(room.code, participantId, { track: duplicate, playNow: true }))
      .toMatchObject({ alreadyInQueue: true });
    expect(room.queue.map((item) => item.track.id)).toEqual([sampleTrack.id, secondTrack.id]);
    expect(room.playback).toEqual(playback);
    expect(room.roomVersion).toBe(version);
  });

  it('still allows an alternate YouTube video for the same catalog track', () => {
    const { room, participantId } = store.createRoom({ initialTracks: [sampleTrack] });
    const alternate = { ...sampleTrack, youtubeId: 'alternate-video' };
    expect(store.addToQueue(room.code, participantId, { track: alternate }).addedItem.track).toEqual(alternate);
  });

  it('needs a strict majority, accepts one vote per listener, and resets on each song change', () => {
    const group = new RoomStore({ maxParticipants: 4 });
    const { room, participantId: host } = group.createRoom({ initialTracks: [sampleTrack, secondTrack] });
    const [first, second, third] = [1, 2, 3].map(() => group.joinRoom({ roomCode: room.code }).participantId);
    const vote = (id, version = room.playback.trackVersion) => group.voteSkip(room.code, id, version);
    const version = room.playback.trackVersion;
    vote(first);
    vote(first);
    vote(second);
    expect(group.serializeRoom(room).skipVote).toEqual({ voterIds: [first, second], required: 3 });
    expect(room.playback.trackId).toBe(sampleTrack.id);

    expect(vote(third).skipped).toBe(true);
    expect(room.playback.trackId).toBe(secondTrack.id);
    expect(group.serializeRoom(room).skipVote.voterIds).toEqual([]);
    expect(vote(first, version).code).toBe('VOTE_UNAVAILABLE');

    vote(first);
    group.stepTrack(room.code, host, 1);
    expect(group.serializeRoom(room).skipVote.voterIds).toEqual([]);
  });

  it.each([
    ['host', false, false, false],
    ['host', true, false, true],
    ['host', true, true, false],
    ['DJ', true, false, true],
  ])('allows natural listener advance with %s driving, sleep %s, resume %s', (role, sleep, resume, advances) => {
    const group = new RoomStore({ maxParticipants: 3 });
    const { room, participantId: host } = group.createRoom({ initialTracks: [sampleTrack, secondTrack] });
    const dj = group.joinRoom({ roomCode: room.code }).participantId;
    const guest = group.joinRoom({ roomCode: room.code }).participantId;
    const driver = role === 'DJ' ? dj : host;
    if (role === 'DJ') {
      group.transferDj(room.code, host, { action: 'offer', targetId: dj });
      group.transferDj(room.code, dj, { action: 'accept', offerId: room.djOffer.id });
    }
    group.play(room.code, driver, { positionMs: 239000, exactPosition: true });
    const version = room.playback.trackVersion;
    const report = (id, status) => group.updatePlayerStatus(room.code, id, status);
    const listener = role === 'DJ' ? host : guest;
    report(listener, { startedTrackVersion: version });
    if (sleep) report(driver, { sleepYield: true });
    if (resume) report(driver, { sleepYield: false });
    expect(report(listener, { endedTrackVersion: version }).autoAdvanced).toBe(advances);
    expect(report(guest, { endedTrackVersion: version }).autoAdvanced).toBe(false);
    expect(room.playback.trackVersion).toBe(version + Number(advances));
    expect(group.pause(room.code, guest).code).toBe('UNAUTHORIZED');
  });

  it('handles the listener finishing just before the driver yields at the queue boundary', () => {
    const { room, participantId: host } = store.createRoom({ initialTracks: [sampleTrack] });
    const guest = store.joinRoom({ roomCode: room.code }).participantId;
    store.play(room.code, host, { positionMs: 240000, exactPosition: true });
    const version = room.playback.trackVersion;
    store.updatePlayerStatus(room.code, guest, { startedTrackVersion: version });
    expect(store.updatePlayerStatus(room.code, guest, { endedTrackVersion: version }).autoAdvanced).toBe(false);
    expect(store.updatePlayerStatus(room.code, host, { sleepYield: true }).autoAdvanced).toBe(true);
    expect(room.playback.endedQueueTrackVersion).toBe(version);
  });

  it('moves playback and queue control only on DJ acceptance; host keeps admin (bug 6)', () => {
    const group = new RoomStore({ maxParticipants: 3 });
    const { room, participantId: host } = group.createRoom({ initialTracks: [sampleTrack, secondTrack] });
    const [dj, guest] = [1, 2].map(() => group.joinRoom({ roomCode: room.code }).participantId);
    const handover = (id, action) => group.transferDj(room.code, id, action);
    group.updateSettings(room.code, host, { allowGuestControl: true });
    expect(handover(guest, { action: 'offer', targetId: dj }).code).toBe('UNAUTHORIZED');

    handover(host, { action: 'offer', targetId: dj });
    const offerId = room.djOffer.id;
    expect(room.currentDjId).toBeNull();
    expect(handover(guest, { action: 'accept', offerId }).code).toBe('OFFER_EXPIRED');
    handover(dj, { action: 'accept', offerId });
    expect(room.currentDjId).toBe(dj);

    expect(group.play(room.code, host).code).toBe('UNAUTHORIZED');
    expect(group.pause(room.code, guest).code).toBe('UNAUTHORIZED');
    expect(group.seek(room.code, guest, { positionMs: 5000 }).code).toBe('UNAUTHORIZED');
    expect(group.play(room.code, dj).error).toBeUndefined();
    expect(group.seek(room.code, dj, { positionMs: 5000 }).error).toBeUndefined();
    expect(group.pause(room.code, dj).error).toBeUndefined();
    // Queue control moved with playback: host/guest-control cannot bypass
    // the DJ lock, and settings are host admin even for the DJ.
    expect(group.stepTrack(room.code, host, 1).code).toBe('UNAUTHORIZED');
    expect(group.stepTrack(room.code, guest, 1).code).toBe('UNAUTHORIZED');
    expect(group.selectQueueItem(room.code, host, { queueItemId: room.queue[0].queueItemId }).code).toBe('UNAUTHORIZED');
    expect(group.reorderQueue(room.code, guest, { fromIndex: 0, toIndex: 1 }).code).toBe('UNAUTHORIZED');
    expect(group.removeFromQueue(room.code, host, { queueItemId: room.queue[1].queueItemId }).code).toBe('UNAUTHORIZED');
    expect(group.clearQueue(room.code, guest).code).toBe('UNAUTHORIZED');
    expect(group.updateSettings(room.code, guest, { allowGuestQueue: false }).code).toBe('UNAUTHORIZED');
    expect(group.updateSettings(room.code, dj, { allowGuestQueue: false }).code).toBe('UNAUTHORIZED');
    expect(group.updateSettings(room.code, host, { allowGuestQueue: false }).error).toBeUndefined();
    // The DJ can do the queue work, including remove and clear.
    expect(group.stepTrack(room.code, dj, 1).error).toBeUndefined();
    expect(group.removeFromQueue(room.code, dj, { queueItemId: room.queue[0].queueItemId }).error).toBeUndefined();
    expect(group.clearQueue(room.code, dj).error).toBeUndefined();
    expect(room.queue).toHaveLength(0);

    handover(dj, { action: 'offer', targetId: guest });
    handover(guest, { action: 'decline', offerId: room.djOffer.id });
    expect(room.currentDjId).toBe(dj);
    expect(handover(guest, { action: 'take-back' }).code).toBe('UNAUTHORIZED');
    handover(host, { action: 'take-back' });
    expect(group.play(room.code, guest).error).toBeUndefined();

    handover(host, { action: 'offer', targetId: dj });
    handover(dj, { action: 'accept', offerId: room.djOffer.id });
    group.leaveRoom(room.code, dj);
    expect(room.currentDjId).toBeNull();
    expect(group.play(room.code, host).error).toBeUndefined();
  });

  it('toggles one upvote per listener, rejects the playing item and uses original order for ties', () => {
    const third = { ...secondTrack, id: 'third', youtubeId: 'third-video' };
    const { room, participantId: host } = store.createRoom({ initialTracks: [sampleTrack, secondTrack, third] });
    const guest = store.joinRoom({ roomCode: room.code }).participantId;
    const [current, earlier, later] = room.queue;
    const vote = (member, item, commandId) => store.upvoteQueueItem(room.code, member, { queueItemId: item.queueItemId, commandId });
    const playback = { ...room.playback };

    expect(vote(guest, current).code).toBe('VOTE_UNAVAILABLE');
    vote(guest, later, 'first');
    expect(room.queue).toEqual([current, later, earlier]);
    vote(guest, later, 'first');
    expect(later.votes).toEqual([guest]);
    vote(host, earlier);
    expect(room.queue).toEqual([current, earlier, later]);
    vote(guest, later, 'second');
    expect(later.votes).toEqual([]);
    expect(room.playback).toMatchObject({ trackId: playback.trackId, trackVersion: playback.trackVersion });
  });

  it('plays the highest-voted next track and clears its votes without moving the playing slot during voting', () => {
    const third = { ...secondTrack, id: 'third', youtubeId: 'third-video' };
    const { room, participantId: host } = store.createRoom({ initialTracks: [sampleTrack, secondTrack, third] });
    const [first, middle, last] = room.queue;
    store.selectQueueItem(room.code, host, { queueItemId: middle.queueItemId });
    store.upvoteQueueItem(room.code, host, { queueItemId: first.queueItemId });
    expect(room.queue).toEqual([last, middle, first]);
    expect(room.currentQueueItemId).toBe(middle.queueItemId);

    store.updatePlayerStatus(room.code, host, { endedTrackVersion: room.playback.trackVersion });
    expect(room.currentQueueItemId).toBe(first.queueItemId);
    expect(first.votes).toEqual([]);
  });

  it('lets manual queue order override votes until the next vote change', () => {
    const third = { ...secondTrack, id: 'third', youtubeId: 'third-video' };
    const { room, participantId: host } = store.createRoom({ initialTracks: [sampleTrack, secondTrack, third] });
    const [current, earlier, later] = room.queue;
    store.upvoteQueueItem(room.code, host, { queueItemId: later.queueItemId });
    store.reorderQueue(room.code, host, { fromIndex: 2, toIndex: 1 });
    expect(room.queue).toEqual([current, earlier, later]);
    store.stepTrack(room.code, host, 1);
    expect(room.currentQueueItemId).toBe(earlier.queueItemId);
    store.upvoteQueueItem(room.code, host, { queueItemId: later.queueItemId });
    expect(room.queue).toEqual([later, earlier, current]);
  });

  it('starts stats.tracksPlayed at 0 (N-32) — nothing has played yet', () => {
    const res = store.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    expect(res.room.stats.tracksPlayed).toBe(0);
  });

  it('tolerates an unknown track duration instead of clamping to 210s (N-02)', () => {
    const unknownTrack = { ...sampleTrack, durationSec: null };
    const host = store.createRoom({ name: 'Host', initialTracks: [unknownTrack] });
    expect(host.room.playback.durationMs).toBe(0);
    // Seeking/playing past 3:30 must not be dragged back when duration is unknown.
    const seeked = store.seek(host.room.code, host.participantId, { positionMs: 300000 });
    expect(seeked.room.playback.anchorPositionMs).toBe(300000);
    const played = store.play(host.room.code, host.participantId, { positionMs: 240000, exactPosition: true });
    expect(played.room.playback.anchorPositionMs).toBe(240000);
  });

  it('correctTrackDuration accepts a valid duration and rejects bad versions/ranges (N-02, B2)', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack] });
    const tv = host.room.playback.trackVersion;

    const ok = store.correctTrackDuration(host.room.code, host.participantId, {
      durationMs: 274000,
      trackVersion: tv,
    });
    expect(ok.error).toBeUndefined();
    expect(ok.room.playback.durationMs).toBe(274000);
    expect(ok.room.queue[0].track.durationSec).toBe(274);

    const wrongVersion = store.correctTrackDuration(host.room.code, host.participantId, {
      durationMs: 200000,
      trackVersion: tv + 5,
    });
    expect(wrongVersion.code).toBe('VERSION_MISMATCH');
    expect(host.room.playback.durationMs).toBe(274000);

    const tooShort = store.correctTrackDuration(host.room.code, host.participantId, {
      durationMs: 5000,
      trackVersion: tv,
    });
    expect(tooShort.code).toBe('INVALID_DURATION');

    const tooLong = store.correctTrackDuration(host.room.code, host.participantId, {
      durationMs: 50000000,
      trackVersion: tv,
    });
    expect(tooLong.code).toBe('INVALID_DURATION');
    expect(host.room.playback.durationMs).toBe(274000);
  });

  it('keeps host transport commands valid when players report different durations', () => {
    const host = store.createRoom({ name: 'Host', source: 'youtube', initialTracks: [sampleTrack] });
    const code = host.room.code;
    const guest = store.joinRoom({ roomCode: code, name: 'Guest', source: 'spotify' });
    store.play(code, host.participantId, { positionMs: 20000 });
    const { trackVersion } = host.room.playback;
    const { roomVersion } = host.room;

    expect(store.correctTrackDuration(code, guest.participantId, { durationMs: 175000, trackVersion }).changed).toBe(false);
    expect(host.room.playback.durationMs).toBe(sampleTrack.durationSec * 1000);
    expect(store.correctTrackDuration(code, host.participantId, { durationMs: 274000, trackVersion }).changed).toBe(true);
    expect(store.correctTrackDuration(code, host.participantId, { durationMs: 274000, trackVersion }).changed).toBe(false);
    expect(store.pause(code, host.participantId, { expectedRoomVersion: roomVersion }).skipped).toBeUndefined();
    expect(host.room.playback.playbackState).toBe('paused');
  });

  it('counts the first started queue entry once across pause and resume', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack] });
    const code = host.room.code;
    expect(host.room.stats.tracksPlayed).toBe(0);
    store.play(code, host.participantId);
    expect(host.room.stats.tracksPlayed).toBe(1);
    store.pause(code, host.participantId);
    store.play(code, host.participantId);
    expect(host.room.stats.tracksPlayed).toBe(1);
    store.stepTrack(code, host.participantId, 1);
    expect(host.room.stats.tracksPlayed).toBe(2);
  });

  it('advances exactly once per track end, and a stale endedTrackVersion does not advance (B2)', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack] });
    const guest = store.joinRoom({ roomCode: host.room.code, name: 'Guest' });
    store.play(host.room.code, host.participantId, {});

    const tv1 = host.room.playback.trackVersion;
    const r1 = store.updatePlayerStatus(host.room.code, host.participantId, { endedTrackVersion: tv1 });
    expect(r1.autoAdvanced).toBe(true);
    expect(host.room.playback.trackId).toBe('trk-2');

    // Same (now stale) version reported again — must not advance a second time.
    const tv2 = host.room.playback.trackVersion;
    expect(tv2).not.toBe(tv1);
    const stale = store.updatePlayerStatus(host.room.code, guest.participantId, { endedTrackVersion: tv1 });
    expect(stale.autoAdvanced).toBe(false);
    expect(host.room.playback.trackId).toBe('trk-2');

    // A guest on a shorter provider recording can finish before the host.
    const guestEnd = store.updatePlayerStatus(host.room.code, guest.participantId, { endedTrackVersion: tv2 });
    expect(guestEnd.autoAdvanced).toBe(false);
    expect(host.room.playback.trackId).toBe('trk-2');

    const r2 = store.updatePlayerStatus(host.room.code, host.participantId, { endedTrackVersion: tv2 });
    expect(r2.autoAdvanced).toBe(true);
    expect(host.room.playback.trackId).toBe('trk-2');
    expect(host.room.playback.playbackState).toBe('paused');
    expect(host.room.playback.endedQueueTrackVersion).toBe(tv2);
  });

  it('bug 1: listener quorum advances when the driver is disconnected or stalled at end', () => {
    const { room, participantId: host } = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack] });
    const guest = store.joinRoom({ roomCode: room.code, name: 'Guest' }).participantId;
    store.play(room.code, host, { positionMs: 239000, exactPosition: true });
    const version = room.playback.trackVersion;
    room.participants.get(host).connected = false;
    store.updatePlayerStatus(room.code, guest, { startedTrackVersion: version });
    const res = store.updatePlayerStatus(room.code, guest, { endedTrackVersion: version });
    expect(res.autoAdvanced).toBe(true);
    expect(room.playback.trackId).toBe('trk-2');
  });

  it('bug 2: stepTrack skips duplicate auto-skip with stale expectedTrackVersion', () => {
    const { room, participantId: host } = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack, { ...secondTrack, id: 'trk-3', youtubeId: 'vid-3' }] });
    const tv1 = room.playback.trackVersion;
    expect(store.stepTrack(room.code, host, 1, { expectedTrackVersion: tv1 }).skipped).toBeUndefined();
    expect(room.playback.trackId).toBe('trk-2');
    expect(store.stepTrack(room.code, host, 1, { expectedTrackVersion: tv1 }).skipped).toBe('stale_track');
    expect(room.playback.trackId).toBe('trk-2');
  });

  it('bug 1: listener quorum advances past a connected driver frozen at track end', () => {
    const { room, participantId: host } = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack] });
    const guest = store.joinRoom({ roomCode: room.code, name: 'Guest' }).participantId;
    store.play(room.code, host, { positionMs: 239000, exactPosition: true });
    const version = room.playback.trackVersion;
    store.updatePlayerStatus(room.code, guest, { startedTrackVersion: version });
    // Guest finishes; the host player froze at the end but its tab keeps
    // reporting status, so the driver is neither disconnected nor stale.
    expect(store.updatePlayerStatus(room.code, guest, { endedTrackVersion: version }).autoAdvanced).toBe(false);
    store.updatePlayerStatus(room.code, host, { reportedPositionMs: 240000 });
    // Room clock runs 4s past the known duration (position is clamped for
    // display, so this only works against the unclamped clock).
    room.playback.anchorServerTimeMs -= 5000;
    room.participants.get(guest).endedPlayback.anchor = room.playback.anchorServerTimeMs;
    const res = store.updatePlayerStatus(room.code, guest, { reportedPositionMs: 240000 });
    expect(res.autoAdvanced).toBe(true);
    expect(room.playback.trackId).toBe('trk-2');
  });

  it('vote-skip while paused stays paused, and on the last song stops instead of wrapping', () => {
    const group = new RoomStore({ maxParticipants: 3 });
    const { room, participantId: host } = group.createRoom({ initialTracks: [sampleTrack, secondTrack] });
    const guest = group.joinRoom({ roomCode: room.code }).participantId;
    expect(room.playback.playbackState).toBe('paused');
    group.voteSkip(room.code, host, room.playback.trackVersion);
    expect(group.voteSkip(room.code, guest, room.playback.trackVersion).skipped).toBe(true);
    expect(room.playback.trackId).toBe('trk-2');
    expect(room.playback.playbackState).toBe('paused');
    const lastVersion = room.playback.trackVersion;
    group.voteSkip(room.code, host, lastVersion);
    expect(group.voteSkip(room.code, guest, lastVersion).skipped).toBe(true);
    expect(room.playback.trackId).toBe('trk-2');
    expect(room.playback.playbackState).toBe('paused');
    expect(room.playback.endedQueueTrackVersion).toBe(lastVersion);
  });

  it('bugs 9 & 10: paused skip stays paused, last song stops instead of wrapping, and manual skip marks sleep-timer end', () => {
    const { room, participantId: host } = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack] });
    expect(room.playback.playbackState).toBe('paused');
    store.stepTrack(room.code, host, 1);
    expect(room.playback.trackId).toBe('trk-2');
    expect(room.playback.playbackState).toBe('paused');
    const lastVersion = room.playback.trackVersion;
    store.stepTrack(room.code, host, 1);
    expect(room.playback.endedQueueTrackVersion).toBe(lastVersion);
    expect(room.playback.playbackState).toBe('paused');
    expect(room.playback.trackId).toBe('trk-2');
  });

  it('rejoins idempotently by sessionToken instead of returning ROOM_FULL (M4, B2)', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    const guest = store.joinRoom({ roomCode: host.room.code, name: 'Guest' });

    // Room is full, but the same guest token reuses the existing slot.
    const rejoined = store.joinRoom({
      roomCode: host.room.code,
      name: 'Guest',
      sessionToken: guest.sessionToken,
    });
    expect(rejoined.error).toBeUndefined();
    expect(rejoined.rejoined).toBe(true);
    expect(rejoined.participantId).toBe(guest.participantId);
    expect(rejoined.sessionToken).toBe(guest.sessionToken);
    expect(store.serializeRoom(rejoined.room).participants).toHaveLength(2);

    // A different guest still hits ROOM_FULL.
    const third = store.joinRoom({ roomCode: host.room.code, name: 'Third' });
    expect(third.code).toBe('ROOM_FULL');

    // A token for another room does not rejoin here.
    const other = store.createRoom({ name: 'Other' });
    const cross = store.joinRoom({
      roomCode: host.room.code,
      name: 'Guest',
      sessionToken: other.sessionToken,
    });
    expect(cross.code).toBe('ROOM_FULL');
  });

  it('exposes getPendingJoin/cancelJoinRequest so a dropped guest leaves no ghost (N-05, B2)', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    store.updateSettings(host.room.code, host.participantId, { requireApproval: true });

    const req = store.requestJoin({ roomCode: host.room.code, name: 'Guest', socketId: 'sock-1' });
    expect(store.getPendingJoin(host.room.code, req.request.id)).toMatchObject({ name: 'Guest' });
    expect(store.getPendingJoin(host.room.code, 'nope')).toBeNull();

    const cancelled = store.cancelJoinRequest(host.room.code, req.request.id);
    expect(cancelled.request.id).toBe(req.request.id);
    expect(store.getPendingJoin(host.room.code, req.request.id)).toBeNull();
    expect(store.serializeRoom(cancelled.room).pendingJoins).toHaveLength(0);

    // Approving the cancelled request now fails instead of creating a participant.
    const res = store.respondToJoin(host.room.code, host.participantId, {
      requestId: req.request.id,
      approve: true,
    });
    expect(res.code).toBe('NOT_FOUND');
    expect(store.serializeRoom(host.room).participants).toHaveLength(1);
  });

  it('dedupes socket retries while keeping guests with the same display name separate', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    store.updateSettings(host.room.code, host.participantId, { requireApproval: true });

    const req1 = store.requestJoin({ roomCode: host.room.code, name: 'Guest', source: 'youtube', socketId: 'sock-1' });
    // Retry from the same socket must return the same request.
    const req2 = store.requestJoin({ roomCode: host.room.code, name: 'Guest', source: 'youtube', socketId: 'sock-1' });
    expect(req2.request.id).toBe(req1.request.id);
    expect(store.serializeRoom(host.room).pendingJoins).toHaveLength(1);

    // A different guest still gets their own request.
    const req3 = store.requestJoin({ roomCode: host.room.code, name: 'Guest', source: 'youtube', socketId: 'sock-3' });
    expect(req3.request.id).not.toBe(req1.request.id);
    expect(store.serializeRoom(host.room).pendingJoins).toHaveLength(2);
  });

  it('removes a disconnected guest after the grace period and frees the slot (N-15)', async () => {
    const shortStore = new RoomStore({ ttlMs: 60000, maxParticipants: 2, hostGraceMs: 5000, guestGraceMs: 80 });
    const host = shortStore.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    const guest = shortStore.joinRoom({ roomCode: host.room.code, name: 'Guest' });

    let removedRoom = null;
    shortStore.markDisconnected(host.room.code, guest.participantId, null, (room) => {
      removedRoom = room;
    });
    expect(shortStore.serializeRoom(host.room).participants).toHaveLength(2);

    await new Promise((r) => setTimeout(r, 200));
    expect(removedRoom).not.toBeNull();
    expect(shortStore.serializeRoom(host.room).participants).toHaveLength(1);
    // Token freed: the old token no longer resolves, and a new guest can join.
    expect(shortStore.getParticipantBySessionToken(host.room.code, guest.sessionToken)).toBeNull();
    const replacement = shortStore.joinRoom({ roomCode: host.room.code, name: 'NewGuest' });
    expect(replacement.error).toBeUndefined();
    expect(replacement.role).toBe('guest');
  });

  it('does not remove a guest who reconnects before the grace period ends (N-15)', async () => {
    const shortStore = new RoomStore({ ttlMs: 60000, maxParticipants: 2, hostGraceMs: 5000, guestGraceMs: 80 });
    const host = shortStore.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    const guest = shortStore.joinRoom({ roomCode: host.room.code, name: 'Guest' });

    shortStore.markDisconnected(host.room.code, guest.participantId);
    const rec = shortStore.reconnect({ roomCode: host.room.code, sessionToken: guest.sessionToken });
    expect(rec.error).toBeUndefined();

    await new Promise((r) => setTimeout(r, 200));
    expect(shortStore.serializeRoom(host.room).participants).toHaveLength(2);
  });

  it('never removes the host via the guest grace timer (N-15)', async () => {
    const shortStore = new RoomStore({ ttlMs: 60000, maxParticipants: 2, hostGraceMs: 5000, guestGraceMs: 80 });
    const host = shortStore.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    shortStore.markDisconnected(host.room.code, host.participantId);
    await new Promise((r) => setTimeout(r, 200));
    expect(shortStore.serializeRoom(host.room).participants).toHaveLength(1);
  });

  it('queues join requests when requireApproval is enabled and lets host accept or decline', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    store.updateSettings(host.room.code, host.participantId, { requireApproval: true });

    const req1 = store.requestJoin({ roomCode: host.room.code, name: 'Guest1', socketId: 'sock-1' });
    expect(req1.request.name).toBe('Guest1');
    expect(store.serializeRoom(req1.room).pendingJoins).toHaveLength(1);

    const declined = store.respondToJoin(host.room.code, host.participantId, {
      requestId: req1.request.id,
      approve: false,
    });
    expect(declined.approved).toBe(false);
    expect(store.serializeRoom(declined.room).participants).toHaveLength(1);

    const req2 = store.requestJoin({ roomCode: host.room.code, name: 'Guest2', socketId: 'sock-2' });
    const approved = store.respondToJoin(host.room.code, host.participantId, {
      requestId: req2.request.id,
      approve: true,
    });
    expect(approved.approved).toBe(true);
    expect(store.serializeRoom(approved.room).participants).toHaveLength(2);
  });
  it('M1: demoted ex-host gets guest grace and the slot frees up', async () => {
    const shortStore = new RoomStore({ ttlMs: 60000, maxParticipants: 2, hostGraceMs: 30, guestGraceMs: 60 });
    const host = shortStore.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    const guest = shortStore.joinRoom({ roomCode: host.room.code, name: 'Guest' });
    shortStore.attachSocket(host.room.code, guest.participantId, 'guest-sock');
    shortStore.markDisconnected(host.room.code, host.participantId);
    await new Promise((r) => setTimeout(r, 80));
    // Guest promoted; ex-host is a disconnected guest, not yet removed.
    expect(host.room.participants.get(guest.participantId).role).toBe('host');
    expect(host.room.participants.get(host.participantId)?.role).toBe('guest');
    await new Promise((r) => setTimeout(r, 140));
    expect(host.room.participants.has(host.participantId)).toBe(false);
    expect(shortStore.getParticipantBySessionToken(host.room.code, host.sessionToken)).toBeNull();
    const replacement = shortStore.joinRoom({ roomCode: host.room.code, name: 'NewGuest' });
    expect(replacement.error).toBeUndefined();
    expect(replacement.role).toBe('guest');
  });

  it('M1: ex-host reconnecting within guest grace keeps the slot', async () => {
    const shortStore = new RoomStore({ ttlMs: 60000, maxParticipants: 2, hostGraceMs: 30, guestGraceMs: 5000 });
    const host = shortStore.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    const guest = shortStore.joinRoom({ roomCode: host.room.code, name: 'Guest' });
    shortStore.attachSocket(host.room.code, guest.participantId, 'guest-sock');
    shortStore.markDisconnected(host.room.code, host.participantId);
    await new Promise((r) => setTimeout(r, 80));
    const rec = shortStore.reconnect({ roomCode: host.room.code, sessionToken: host.sessionToken });
    expect(rec.error).toBeUndefined();
    expect(rec.role).toBe('guest');
    expect(host.room.participants.get(host.participantId).guestGraceTimer).toBeNull();
  });

  it('M2: DJ disconnect returns transport to host and auto-advance follows host', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack, secondTrack] });
    const guest = store.joinRoom({ roomCode: host.room.code, name: 'Guest' });
    host.room.currentDjId = guest.participantId;
    store.play(host.room.code, guest.participantId, {});
    expect(store.pause(host.room.code, host.participantId, {}).code).toBe('UNAUTHORIZED');
    store.markDisconnected(host.room.code, guest.participantId);
    expect(host.room.currentDjId).toBeNull();
    expect(store.pause(host.room.code, host.participantId, {}).error).toBeUndefined();
    store.play(host.room.code, host.participantId, { positionMs: 239000, exactPosition: true });
    const version = host.room.playback.trackVersion;
    const ended = store.updatePlayerStatus(host.room.code, host.participantId, { endedTrackVersion: version });
    expect(ended.autoAdvanced).toBe(true);
    expect(host.room.playback.trackId).toBe('trk-2');
  });

  it('M6: player status stamps positionReportedAtMs in serialized state', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    const before = Date.now();
    store.updatePlayerStatus(host.room.code, host.participantId, { reportedPositionMs: 42000 });
    const me = store.serializeRoom(host.room).participants[0];
    expect(me.reportedPositionMs).toBe(42000);
    expect(me.positionReportedAtMs).toBeGreaterThanOrEqual(before);
  });

  it('S2: markDisconnected from a stale socket is ignored', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    store.attachSocket(host.room.code, host.participantId, 'new-sock');
    expect(store.markDisconnected(host.room.code, host.participantId, null, null, { socketId: 'old-sock' })).toBeNull();
    expect(host.room.participants.get(host.participantId).connected).toBe(true);
    expect(store.markDisconnected(host.room.code, host.participantId, null, null, { socketId: 'new-sock' })).not.toBeNull();
    expect(host.room.participants.get(host.participantId).connected).toBe(false);
  });

  it('S3: abandoned private room is not inherited; public room is claimable', async () => {
    const persistence = { save() {}, remove() {} };
    const privStore = new RoomStore({ ttlMs: 60000, maxParticipants: 2, hostGraceMs: 20, guestGraceMs: 20, persistence });
    const priv = privStore.createRoom({ name: 'Host', requireApproval: true, isPublic: false });
    privStore.markDisconnected(priv.room.code, priv.participantId);
    await new Promise((r) => setTimeout(r, 70));
    expect(privStore.hasHost(priv.room)).toBe(false);
    expect(privStore.joinRoom({ roomCode: priv.room.code, name: 'Intruder' }).code).toBe('HOST_GONE');
    expect(privStore.requestJoin({ roomCode: priv.room.code, name: 'Intruder', socketId: 's1' }).code).toBe('HOST_GONE');

    const pubStore = new RoomStore({ ttlMs: 60000, maxParticipants: 2, hostGraceMs: 20, guestGraceMs: 20, persistence });
    const pub = pubStore.createRoom({ name: 'Host', isPublic: true });
    pubStore.markDisconnected(pub.room.code, pub.participantId);
    await new Promise((r) => setTimeout(r, 70));
    const claimed = pubStore.joinRoom({ roomCode: pub.room.code, name: 'Next' });
    expect(claimed.error).toBeUndefined();
    expect(claimed.role).toBe('host');
  });

  it('S7: pending join requests are capped and expire', async () => {
    const capped = new RoomStore({ ttlMs: 60000, maxParticipants: 6, maxPendingJoins: 2, pendingJoinTtlMs: 60 });
    const host = capped.createRoom({ name: 'Host', requireApproval: true });
    expect(capped.requestJoin({ roomCode: host.room.code, name: 'A', socketId: 'a' }).request).toBeTruthy();
    expect(capped.requestJoin({ roomCode: host.room.code, name: 'B', socketId: 'b' }).request).toBeTruthy();
    expect(capped.requestJoin({ roomCode: host.room.code, name: 'C', socketId: 'c' }).code).toBe('JOIN_QUEUE_FULL');
    await new Promise((r) => setTimeout(r, 120));
    expect(capped.serializeRoom(host.room).pendingJoins).toHaveLength(0);
    expect(capped.requestJoin({ roomCode: host.room.code, name: 'C', socketId: 'c' }).request).toBeTruthy();
  });

  it('bug 11: rejects approval join requests when the host is disconnected', () => {
    const { room, participantId: host } = store.createRoom({ name: 'Host' });
    store.updateSettings(room.code, host, { requireApproval: true });
    room.participants.get(host).connected = false;
    const res = store.requestJoin({ roomCode: room.code, name: 'Guest', socketId: 'sock-1' });
    expect(res.code).toBe('HOST_OFFLINE');
    expect(room.pendingJoins.size).toBe(0);
  });

  it('bug 12: refuses transferring host ownership to a disconnected guest', () => {
    const { room, participantId: host } = store.createRoom({ name: 'Host' });
    const { participantId: guest } = store.joinRoom({ roomCode: room.code, name: 'Guest' });
    room.participants.get(guest).connected = false;
    const res = store.transferHost(room.code, host, guest);
    expect(res.code).toBe('TARGET_DISCONNECTED');
    expect(room.participants.get(host).role).toBe('host');
  });

  it('bug 13: removePendingSocket clears pending requests across all rooms for a socket', () => {
    const a = store.createRoom({ name: 'Host A' });
    const b = store.createRoom({ name: 'Host B' });
    store.updateSettings(a.room.code, a.participantId, { requireApproval: true });
    store.updateSettings(b.room.code, b.participantId, { requireApproval: true });
    store.requestJoin({ roomCode: a.room.code, name: 'Guest', socketId: 'multi-sock' });
    store.requestJoin({ roomCode: b.room.code, name: 'Guest', socketId: 'multi-sock' });
    const touched = store.removePendingSocket('multi-sock');
    expect(touched).toHaveLength(2);
    expect(a.room.pendingJoins.size).toBe(0);
    expect(b.room.pendingJoins.size).toBe(0);
  });

  it('C4: host kick removes guest and ban blocks rejoin with same banKey', () => {
    const host = store.createRoom({ name: 'Host', initialTracks: [sampleTrack] });
    const guest = store.joinRoom({ roomCode: host.room.code, name: 'Spammer', banKeys: ['acct:abc123'] });
    expect(guest.error).toBeUndefined();

    expect(store.kickParticipant(host.room.code, guest.participantId, host.participantId).code).toBe('UNAUTHORIZED');

    const res = store.kickParticipant(host.room.code, host.participantId, guest.participantId, { ban: true });
    expect(res.error).toBeUndefined();
    expect(res.kicked.id).toBe(guest.participantId);
    expect(store.serializeRoom(host.room).participants).toHaveLength(1);

    const rejoined = store.joinRoom({ roomCode: host.room.code, name: 'NewAlias', banKeys: ['acct:abc123'] });
    expect(rejoined.code).toBe('BANNED');

    const req = store.requestJoin({ roomCode: host.room.code, name: 'NewAlias', socketId: 's9', banKeys: ['acct:abc123'] });
    expect(req.code).toBe('BANNED');
  });

  it('C5: empty rooms expire after 2 hours instead of 24 hours', () => {
    const { room } = store.createRoom({ name: 'Host' });
    room.emptySinceMs = Date.now() - (2 * 60 * 60 * 1000 + 1000);
    expect(store.isExpired(room)).toBe(true);
    room.emptySinceMs = Date.now() - (60 * 60 * 1000);
    expect(store.isExpired(room)).toBe(false);
  });

  it('C14: late joiners do not receive prior chat messages and duplicate names are disambiguated/blocked on rename', async () => {
    const host = store.createRoom({ name: 'Alex' });
    store.addChatMessage(host.room.code, host.participantId, 'private before join');
    await new Promise((r) => setTimeout(r, 15));

    const guest = store.joinRoom({ roomCode: host.room.code, name: 'Alex' });
    expect(store.serializeRoom(guest.room, guest.participantId).participants.find((p) => p.id === guest.participantId).name).toBe('Alex (2)');
    expect(store.serializeRoom(guest.room, guest.participantId).chat).toEqual([]);
    expect(store.serializeRoom(host.room, host.participantId).chat).toHaveLength(1);

    store.addChatMessage(host.room.code, host.participantId, 'after join');
    expect(store.serializeRoom(guest.room, guest.participantId).chat).toHaveLength(1);
    expect(store.serializeRoom(guest.room, guest.participantId).chat[0].text).toBe('after join');

    const renameDup = store.updateParticipant(host.room.code, guest.participantId, { name: 'alex' });
    expect(renameDup.code).toBe('NAME_TAKEN');
  });

  it('C23: host and room names strip bidi overrides and HTML/control characters', () => {
    const created = store.createRoom({
      name: 'Ho\u202Est<script>x</script>\u0007',
      roomName: 'Lo\u2066fi\u202E Room <b>1</b>',
    });
    expect(created.room.name).toBe('Lofi Room 1');
    expect(store.serializeRoom(created.room).participants[0].name).toBe('Hostx');
  });

  it('bug 8: stale play/pause positions cannot rewind the room; exactPosition can', () => {
    const { room, participantId: host } = store.createRoom({ initialTracks: [sampleTrack] });
    store.seek(room.code, host, { positionMs: 60000 });
    // Stalled tab thinks it is at 5s and presses Play: room stays at 60s.
    store.play(room.code, host, { positionMs: 5000 });
    expect(room.playback.anchorPositionMs).toBe(60000);
    // Same for a stale Pause.
    store.pause(room.code, host, { positionMs: 5000 });
    expect(room.playback.anchorPositionMs).toBeGreaterThanOrEqual(60000);
    // A close position is trusted (leader's real position).
    store.play(room.code, host, { positionMs: room.playback.anchorPositionMs + 1000 });
    expect(room.playback.anchorPositionMs).toBeGreaterThanOrEqual(61000);
    // Explicit exact start-at still works (fresh room / undo resume).
    store.pause(room.code, host, { positionMs: 10000, exactPosition: true });
    expect(room.playback.anchorPositionMs).toBe(10000);
  });

  it('bug 6: select with position/autoplay resumes a format switch in place', () => {
    const { room, participantId: host } = store.createRoom({ initialTracks: [sampleTrack, secondTrack] });
    const guest = store.joinRoom({ roomCode: room.code }).participantId;
    room.currentDjId = guest;
    // Host cannot select during DJ; DJ selects paused at 42s, stays paused.
    expect(store.selectQueueItem(room.code, host, { queueItemId: room.queue[1].queueItemId }).code).toBe('UNAUTHORIZED');
    const res = store.selectQueueItem(room.code, guest, {
      queueItemId: room.queue[1].queueItemId, positionMs: 42000, autoplay: false,
    });
    expect(res.error).toBeUndefined();
    expect(room.playback.playbackState).toBe('paused');
    expect(room.playback.anchorPositionMs).toBe(42000);
  });

  it('bug 19: removing the current track advances predictably and keeps pause state', () => {
    const third = { ...secondTrack, id: 'trk-3', youtubeId: 'third-video' };
    const { room, participantId: host } = store.createRoom({ initialTracks: [sampleTrack, secondTrack, third] });
    // Paused on track 1: removing it cues track 2, still paused.
    store.removeFromQueue(room.code, host, { queueItemId: room.queue[0].queueItemId });
    expect(room.currentQueueItemId).toBe(room.queue[0].queueItemId);
    expect(room.playback.trackId).toBe(secondTrack.id);
    expect(room.playback.playbackState).toBe('paused');
    // Playing track 2: removing it plays track 3.
    store.play(room.code, host, {});
    store.removeFromQueue(room.code, host, { queueItemId: room.currentQueueItemId });
    expect(room.playback.trackId).toBe(third.id);
    expect(room.playback.playbackState).toBe('playing');
    // Removing the only track stops playback with an empty queue.
    store.removeFromQueue(room.code, host, { queueItemId: room.currentQueueItemId });
    expect(room.queue).toHaveLength(0);
    expect(room.currentQueueItemId).toBeNull();
    expect(room.playback.playbackState).toBe('paused');
  });

  it('bug 6: DJ can add/play-now even when guest queue is off; host cannot play-now during DJ', () => {
    const { room, participantId: host } = store.createRoom({ initialTracks: [sampleTrack] });
    const dj = store.joinRoom({ roomCode: room.code }).participantId;
    store.updateSettings(room.code, host, { allowGuestQueue: false });
    room.currentDjId = dj;
    const third = { ...secondTrack, id: 'trk-3', youtubeId: 'third-video' };
    expect(store.addToQueue(room.code, host, { track: third }).code).toBe('UNAUTHORIZED');
    const added = store.addToQueue(room.code, dj, { track: third, playNow: true });
    expect(added.error).toBeUndefined();
    expect(room.playback.trackId).toBe(third.id);
  });

  it('host leaving promotes the remaining listener instead of closing the room', () => {
    const group = new RoomStore({ ttlMs: 60000, maxParticipants: 3 });
    const { room, participantId: host } = group.createRoom({ initialTracks: [sampleTrack] });
    const first = group.joinRoom({ roomCode: room.code, name: 'First' }).participantId;
    const second = group.joinRoom({ roomCode: room.code, name: 'Second' }).participantId;
    room.participants.get(first).connected = false;
    const res = group.leaveRoom(room.code, host);
    expect(res.roomClosed).toBe(false);
    expect(res.promotedId).toBe(second);
    expect(room.participants.get(second).role).toBe('host');
    expect(group.getRoom(room.code)).toBe(room);
    // The last listener leaving still closes the room.
    group.leaveRoom(room.code, first);
    expect(group.leaveRoom(room.code, second).roomClosed).toBe(true);
    expect(group.getRoom(room.code)).toBeNull();
  });

  it('pending join expiry notifies the joiner without anyone reading the room', async () => {
    const timed = new RoomStore({ ttlMs: 60000, maxParticipants: 6, pendingJoinTtlMs: 40 });
    const ended = [];
    timed.onPendingClosed = (roomCode, request) => ended.push([roomCode, request.id]);
    const host = timed.createRoom({ name: 'Host', requireApproval: true });
    const { request } = timed.requestJoin({ roomCode: host.room.code, name: 'Guest', socketId: 's1' });
    await new Promise((r) => setTimeout(r, 100));
    expect(ended).toEqual([[host.room.code, request.id]]);
    expect(host.room.pendingJoins.size).toBe(0);
  });

  it('host grace expiry with nobody to promote ends pending join requests', async () => {
    const timed = new RoomStore({ ttlMs: 60000, maxParticipants: 6, hostGraceMs: 30 });
    const ended = [];
    timed.onPendingClosed = (roomCode, request) => ended.push(request.id);
    const host = timed.createRoom({ name: 'Host', requireApproval: true });
    const { request } = timed.requestJoin({ roomCode: host.room.code, name: 'Guest', socketId: 's1' });
    timed.markDisconnected(host.room.code, host.participantId);
    await new Promise((r) => setTimeout(r, 90));
    expect(ended).toEqual([request.id]);
    expect(host.room.pendingJoins.size).toBe(0);
  });

  it('bug 5: room creation is capped globally and per creator', () => {
    const capped = new RoomStore({ ttlMs: 60000, maxRooms: 2, maxRoomsPerCreator: 1 });
    const first = capped.createRoom({ name: 'A' }, { creatorKey: 'ip:a' });
    expect(first.error).toBeUndefined();
    expect(capped.createRoom({ name: 'A2' }, { creatorKey: 'ip:a' }).code).toBe('CREATOR_ROOM_LIMIT');
    expect(capped.createRoom({ name: 'B' }, { creatorKey: 'ip:b' }).error).toBeUndefined();
    expect(capped.createRoom({ name: 'C' }, { creatorKey: 'ip:c' }).code).toBe('ROOM_LIMIT');
    // Closing a room frees both caps.
    capped.closeRoom(first.room.code);
    expect(capped.createRoom({ name: 'A2' }, { creatorKey: 'ip:a' }).error).toBeUndefined();
  });
});
