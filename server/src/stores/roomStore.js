import crypto from 'node:crypto';
import { cleanListenerName, cleanRoomName, listenerColors } from '../validators/listenerProfile.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_QUEUE_SIZE = 100;
const MAX_CHAT_MESSAGES = 100;
const MAX_COMMAND_HISTORY = 250;
const MAX_PENDING_JOINS = 10;
const PENDING_JOIN_TTL_MS = 5 * 60 * 1000;
const EMPTY_ROOM_TTL_MS = 2 * 60 * 60 * 1000;

export function generateSecureRoomCode(existingCheck) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    if (!existingCheck || !existingCheck(code)) {
      return code;
    }
  }
  throw new Error('Failed to generate unique room code');
}

export function generateSessionToken() {
  return crypto.randomBytes(24).toString('hex');
}

export function generateId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function hashSessionToken(token) {
  return typeof token === 'string' ? crypto.createHash('sha256').update(token).digest('hex') : null;
}

function isSameQueuedTrack(first, second) {
  // A different YouTube video can be an intentional replacement for a blocked embed.
  for (const field of ['youtubeId', 'spotifyUri', 'localFixtureId', 'saavnId', 'audiusId', 'uploadId']) {
    if (first[field] && second[field]) return first[field] === second[field];
  }
  return first.id === second.id;
}

function compareQueueVotes(first, second) {
  return Number(Boolean(first.track.autoDj)) - Number(Boolean(second.track.autoDj)) ||
    second.votes.length - first.votes.length || first.addedOrder - second.addedOrder;
}

export class RoomStore {
  constructor({ ttlMs = 86400000, maxParticipants = 2, hostGraceMs = 30000, guestGraceMs = 60000, persistence, history, maxPendingJoins = MAX_PENDING_JOINS, pendingJoinTtlMs = PENDING_JOIN_TTL_MS, maxRooms = 1000, maxRoomsPerCreator = 10 } = {}) {
    this.persistence = persistence;
    this.history = history;
    this.rooms = new Map();
    this.tokenIndex = new Map(); // session hash -> { roomCode, participantId }
    this.ttlMs = ttlMs;
    this.maxParticipants = maxParticipants;
    this.hostGraceMs = hostGraceMs;
    this.guestGraceMs = guestGraceMs;
    this.maxPendingJoins = maxPendingJoins;
    this.pendingJoinTtlMs = pendingJoinTtlMs;
    // Bug 5: unauthenticated creation was bounded only per IP per minute,
    // so distributed creation could grow memory/DB without limit. Cap
    // total live rooms and live rooms per creator key (hashed IP/device).
    this.maxRooms = maxRooms;
    this.maxRoomsPerCreator = maxRoomsPerCreator;
  }

  _now() {
    return Date.now();
  }

  // N-02: a durationMs of 0 means "unknown" (e.g. oEmbed lookup without a
  // YouTube API key). Positions are only clamped when a real duration is known.
  _clampPositionMs(room, positionMs) {
    const durationMs = room.playback.durationMs;
    if (durationMs > 0) return Math.max(0, Math.min(durationMs, positionMs));
    return Math.max(0, positionMs);
  }

  _computeCurrentPositionMs(room, atServerMs = this._now()) {
    const pb = room.playback;
    if (pb.playbackState !== 'playing' || room.restoredPlayback) {
      return this._clampPositionMs(room, pb.anchorPositionMs);
    }
    const elapsed = Math.max(0, atServerMs - pb.anchorServerTimeMs);
    return this._clampPositionMs(room, pb.anchorPositionMs + elapsed);
  }

  availableListenerColors(room, exceptId) {
    const used = new Set(Array.from(room.participants.values()).filter(({ id }) => id !== exceptId).map(({ color }) => color));
    for (const request of room.pendingJoins.values()) used.add(request.color);
    return listenerColors.filter((color) => !used.has(color));
  }

  _canControl(room, participant) {
    return Boolean(participant && (participant.role === 'host' || (!room.karaoke && room.settings.allowGuestControl)));
  }

  isExpired(room, now = this._now()) {
    return now > room.expiresAtMs ||
      (room.emptySinceMs != null && now - room.emptySinceMs >= EMPTY_ROOM_TTL_MS);
  }

  _isBanned(room, banKeys = []) {
    if (!room.bannedKeys?.size) return false;
    return banKeys.some((key) => typeof key === 'string' && key && room.bannedKeys.has(key));
  }

  _disambiguateName(room, rawName, exceptId = null) {
    const base = cleanListenerName(rawName) || 'Guest';
    const taken = new Set(
      Array.from(room.participants.values())
        .filter((member) => member.id !== exceptId)
        .map((member) => member.name.toLowerCase())
    );
    if (!taken.has(base.toLowerCase())) return base;
    for (let suffix = 2; suffix < 100; suffix += 1) {
      const tail = ` (${suffix})`;
      const candidate = `${base.slice(0, Math.max(1, 32 - tail.length))}${tail}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return `${base.slice(0, 26)} ${generateId('').slice(1, 6)}`;
  }

  // DJ model (bug 6): while a DJ is active, playback AND queue control
  // (play/pause/seek/skip/select/reorder/remove/clear/play-now) belong to
  // the DJ alone. The host keeps safety/admin powers only: end room,
  // take back / offer DJ, transfer host, join approvals, room settings
  // (visibility, guest permissions, theme/appearance) and karaoke. The
  // host regains queue control by taking DJ back. With no DJ, control is
  // host, or any guest when allowGuestControl is on. Karaoke: host only.
  _canPlay(room, participant) {
    if (room.karaoke) return participant?.role === 'host';
    return room.currentDjId ? participant?.id === room.currentDjId : this._canControl(room, participant);
  }

  _canControlQueue(room, participant) {
    return this._canPlay(room, participant);
  }

  // Anchor for play/pause (bug 8): a client position far from the room's
  // own computed position is stale (stalled tab) and must not rewind or
  // jump the room. Only an explicit exactPosition (fresh-room start-at,
  // undo/resume) or a position close to the room's is trusted; seeking
  // stays the way to move the room deliberately.
  _trustedAnchorMs(room, positionMs, exactPosition, now) {
    const roomMs = this._computeCurrentPositionMs(room, now);
    if (typeof positionMs !== 'number') return roomMs;
    const clamped = this._clampPositionMs(room, positionMs);
    if (exactPosition || Math.abs(clamped - roomMs) <= 2500) return clamped;
    return roomMs;
  }

  _skipVoteState(room) {
    const connected = [...room.participants.values()].filter((member) => member.connected);
    return {
      voterIds: connected.filter((member) => room.skipVotes.has(member.id)).map((member) => member.id),
      required: Math.floor(connected.length / 2) + 1,
    };
  }

  _advanceIfVotePassed(room) {
    const { voterIds, required } = this._skipVoteState(room);
    if (room.queue.length <= 1 || voterIds.length < required) return false;
    const atBoundary = room.queue.at(-1)?.queueItemId === room.currentQueueItemId;
    if (atBoundary) room.playback.endedQueueTrackVersion = room.playback.trackVersion;
    // Vote-skip keeps the current play/pause state and, on the last song,
    // stops at the queue boundary instead of wrapping to the first song
    // (which also bypassed end-of-queue sleep timers).
    return this._advanceTrackInternal(room, 1, { preserveState: true, stopAtEnd: true }).changed;
  }

  _removeParticipantState(room, participantId) {
    if (room.karaoke) room.karaoke.order = this.karaokeState(room).order;
    if (room.currentDjId === participantId) room.currentDjId = null;
    if (room.djOffer?.fromId === participantId || room.djOffer?.targetId === participantId) room.djOffer = null;
    room.skipVotes.delete(participantId);
    let removedVote = false;
    for (const item of room.queue) {
      const voteIndex = item.votes.indexOf(participantId);
      if (voteIndex !== -1) {
        item.votes.splice(voteIndex, 1);
        removedVote = true;
      }
    }
    if (removedVote) this._sortQueueByVotes(room);
  }

  // M1: a disconnected guest (including a demoted ex-host) is removed after
  // the guest grace period so the slot frees up. Reconnect/attach/rejoin
  // clear the timer. The callback is remembered on the room so timers
  // scheduled later (e.g. at host-grace expiry) can still broadcast.
  _scheduleGuestRemoval(room, participant, onGuestRemoved) {
    if (onGuestRemoved) room.onGuestRemoved = onGuestRemoved;
    if (!participant || participant.connected || participant.role !== 'guest' || participant.guestGraceTimer) return;
    const participantId = participant.id;
    participant.guestGraceTimer = setTimeout(() => {
      participant.guestGraceTimer = null;
      const current = this.getRoom(room.code);
      if (!current) return;
      const guest = current.participants.get(participantId);
      if (!guest || guest.connected || guest.role !== 'guest') return;
      this.tokenIndex.delete(guest.sessionHash);
      current.participants.delete(participantId);
      this._removeParticipantState(current, participantId);
      this._bumpVersion(current);
      current.onGuestRemoved?.(current);
    }, this.guestGraceMs);
    participant.guestGraceTimer.unref?.();
  }

  _clearPendingTimer(request) {
    if (request?.expiryTimer) {
      clearTimeout(request.expiryTimer);
      request.expiryTimer = null;
    }
  }

  // End every waiting request (host gone for good / room closing) and tell
  // each joiner, instead of leaving them on a waiting screen until TTL.
  _endPendingJoins(room) {
    for (const request of room.pendingJoins.values()) {
      this._clearPendingTimer(request);
      this.onPendingClosed?.(room.code, request);
    }
    room.pendingJoins.clear();
  }

  // S7: pending join requests expire; prune lazily wherever they are read.
  // requestJoin also arms a timer so expiry notifies the joiner even when
  // nobody reads the room again.
  _prunePendingJoins(room) {
    if (!room.pendingJoins?.size) return 0;
    const cutoff = this._now() - this.pendingJoinTtlMs;
    let removed = 0;
    for (const [id, request] of room.pendingJoins) {
      if (request.requestedAtMs <= cutoff) {
        room.pendingJoins.delete(id);
        this._clearPendingTimer(request);
        removed += 1;
        this.onPendingClosed?.(room.code, request);
      }
    }
    return removed;
  }

  // S3 (safe choice): only a public, no-approval room may be claimed by the
  // next joiner once the host is gone. A private / approval room with no
  // host is closed to new joiners (returning participants keep their token
  // reclaim path); nobody inherits host by merely holding the room code.
  _hostlessJoinError(room) {
    if (this.hasHost(room)) return null;
    if (room.settings.isPublic === true && !room.settings.requireApproval) return null;
    return { error: 'The host has left this private room.', code: 'HOST_GONE' };
  }

  _deriveLifecycleState(room) {
    if (room.closed) return 'Room closed';
    if (this.isExpired(room)) return 'Room expired';

    const participants = Array.from(room.participants.values());
    const connected = participants.filter((p) => p.connected);
    const host = participants.find((p) => p.role === 'host');

    if (connected.length === 0) return 'Reconnecting';
    if (participants.length < 2) return 'Waiting for partner';
    if (!host?.connected || connected.length < 2) return 'Partner disconnected';
    if (connected.some((p) => p.buffering)) return 'Buffering';
    if (connected.some((p) => !p.ready)) return 'Waiting for playback readiness';
    if (room.playback.playbackState === 'playing') return 'Playing';
    if (room.playback.playbackState === 'paused') return 'Paused';
    return 'Both connected';
  }

  _bumpVersion(room, commandId) {
    if (room.skipVoteTrackVersion !== room.playback.trackVersion) {
      room.skipVotes.clear();
      room.skipVoteTrackVersion = room.playback.trackVersion;
    }
    room.roomVersion += 1;
    room.playback.roomVersion = room.roomVersion;
    room.updatedAtMs = this._now();
    if (commandId) {
      room.processedCommands.add(commandId);
      if (room.processedCommands.size > MAX_COMMAND_HISTORY) {
        const first = room.processedCommands.values().next().value;
        room.processedCommands.delete(first);
      }
    }
    this.saveRoom(room);
  }

  saveRoom(room, { playbackOnly = false } = {}) {
    if (!this.persistence || room.closed) return;
    const now = this._now();
    if (!Array.from(room.participants.values()).some((member) => member.connected)) {
      room.emptySinceMs ??= now;
    }
    const position = this._computeCurrentPositionMs(room, now);
    if (playbackOnly && this.persistence.savePlayback && room.emptySinceMs == null) {
      this.persistence.savePlayback(room, position, now);
    } else {
      this.persistence.save(room, position, now);
    }
  }

  restoreRooms(records, onHostGraceExpired, onGuestRemoved) {
    const now = this._now();
    for (const record of records) {
      const room = {
        code: record.code,
        name: record.name,
        createdAtMs: record.createdAt.getTime(),
        updatedAtMs: record.updatedAt.getTime(),
        expiresAtMs: Number.MAX_SAFE_INTEGER,
        emptySinceMs: record.emptySince?.getTime() ?? now,
        closed: false,
        restoredPlayback: true,
        hostGraceTimer: null,
        roomVersion: record.roomVersion,
        processedCommands: new Set(record.processedCommands),
        settings: { isPublic: true, ...record.settings },
        currentDjId: record.members.some((member) => member.id === record.currentDjId) ? record.currentDjId : null,
        djOffer: null,
        skipVotes: new Set(),
        skipVoteTrackVersion: record.playback.trackVersion,
        pendingJoins: new Map(),
        // D2/D11: restored from the persisted snapshot (hashed keys
        // only). Shape-checked so a legacy/corrupt row cannot crash
        // restore or inject non-string keys.
        bannedKeys: new Set(Array.isArray(record.bannedKeys)
          ? record.bannedKeys.filter((key) => typeof key === 'string' && key.length <= 128).slice(0, 500)
          : []),
        creatorKey: typeof record.creatorKey === 'string' && record.creatorKey.length <= 128
          ? record.creatorKey : null,
        participants: new Map(),
        queue: record.queue.filter(item => !item.trackDetails.uploadId).map((item) => ({
          queueItemId: item.id,
          addedBy: item.addedBy,
          addedByName: item.addedByName,
          addedByColor: item.addedByColor,
          addedAtMs: item.addedAt.getTime(),
          addedOrder: item.addedOrder,
          votes: item.votes,
          track: item.trackDetails,
        })),
        currentQueueItemId: record.currentQueueItemId,
        playback: { ...record.playback, anchorServerTimeMs: now, effectiveAtServerMs: now },
        chat: record.chat,
        lastPlayedTrackVersion: record.lastPlayedTrackVersion,
        stats: record.stats,
      };
      // Uploaded bytes never survive a restart. Do not restore a dead player.
      if (record.queue.some(item => item.id === room.currentQueueItemId && item.trackDetails.uploadId)) {
        if (room.queue.length) this._selectQueueItemInternal(room, room.queue[0], false);
        else {
          room.currentQueueItemId = null;
          Object.assign(room.playback, { trackId: null, playbackState: 'paused', anchorPositionMs: 0, durationMs: 0 });
          room.playback.trackVersion++;
        }
      }
      this.rooms.set(room.code, room);
      const reservedColors = new Set(record.members.map(({ color }) => color).filter((color) => listenerColors.includes(color)));
      for (const member of record.members) {
        const color = listenerColors.includes(member.color) ? member.color : listenerColors.find((value) => !reservedColors.has(value));
        if (color) reservedColors.add(color);
        room.participants.set(member.id, {
          id: member.id,
          sessionHash: member.sessionHash,
          banKeys: Array.isArray(member.banKeys)
            ? member.banKeys.filter((key) => typeof key === 'string' && key.length <= 128).slice(0, 8)
            : [],
          name: member.displayName,
          avatar: member.avatar ?? null,
          color,
          role: member.role,
          source: member.source,
          joinedAtMs: member.joinedAt.getTime(),
          connected: false,
          socketId: null,
          ready: false,
          buffering: false,
          reportedPositionMs: 0,
          positionReportedAtMs: 0,
          driftMs: 0,
        });
        this.tokenIndex.set(member.sessionHash, { roomCode: room.code, participantId: member.id });
      }
      for (const member of room.participants.values()) {
        const partyAwaitingFirstJoin = room.settings.scheduledStartAtMs !== undefined &&
          room.emptySinceMs === room.settings.scheduledStartAtMs;
        if (partyAwaitingFirstJoin && member.role === 'host') continue;
        this.markDisconnected(room.code, member.id, onHostGraceExpired, onGuestRemoved, { restored: true });
      }
      this.saveRoom(room);
    }
  }

  resumeRoom(room) {
    room.emptySinceMs = null;
    if (room.restoredPlayback) {
      const now = this._now();
      room.playback.anchorServerTimeMs = now;
      room.playback.effectiveAtServerMs = now;
      room.restoredPlayback = false;
    }
  }

  hasHost(room) {
    return Array.from(room.participants.values()).some((member) => member.role === 'host');
  }

  _isDuplicateOrStale(room, commandId, expectedRoomVersion) {
    if (commandId && room.processedCommands.has(commandId)) {
      return { skip: true, reason: 'duplicate_command' };
    }
    if (
      typeof expectedRoomVersion === 'number' &&
      expectedRoomVersion < room.roomVersion
    ) {
      return { skip: true, reason: 'stale_version' };
    }
    return { skip: false };
  }

  karaokeState(room) {
    if (!room.karaoke) return null;
    const online = [...room.participants.values()].filter(p => p.connected).map(p => p.id);
    const order = room.karaoke.order.filter(id => online.includes(id));
    for (const id of online) if (!order.includes(id)) order.push(id);
    return { sessionId: room.karaoke.sessionId, order };
  }

  updateKaraoke(room, person, { action, sessionId, singerId, commandId, queueItemId, track }) {
    if (person.role !== 'host') return { error: 'Only the host controls karaoke.' };
    if (commandId && room.processedCommands.has(commandId)) return { skipped: true };
    if (action === 'start') {
      if (room.karaoke) return { skipped: true };
      room.djOffer = null;
      room.karaoke = { sessionId: room.roomVersion + 1, order: [person.id] };
      room.skipVotes.clear();
    } else {
      const stage = this.karaokeState(room);
      if (!stage || sessionId !== stage.sessionId) return { error: 'Karaoke session has changed.' };
      // Scope transport changes to this stage. An unrelated membership or
      // queue change must not discard an explicit host selection.
      if (action === 'select') {
        if (!queueItemId) return { error: 'Choose a queued song.' };
        return this.selectQueueItem(room.code, person.id, { queueItemId, commandId });
      }
      if (action === 'next' || action === 'previous') {
        if (room.queue.length < 2) return { error: 'Add another song first.' };
        return this.stepTrack(room.code, person.id, action === 'next' ? 1 : -1, { commandId });
      }
      if (action === 'backing') {
        if (!track) return { error: 'Choose a backing track.' };
        const existing = room.queue.find(item => isSameQueuedTrack(item.track, track));
        if (existing) return this.selectQueueItem(room.code, person.id, { queueItemId: existing.queueItemId, commandId });
        return this.addToQueue(room.code, person.id, { track, playNow: true, commandId });
      }
      if (action === 'stop') {
        room.karaoke = null;
        // M2: a DJ who disconnected during karaoke does not regain a
        // transport lock over the room afterwards.
        if (room.currentDjId && !room.participants.get(room.currentDjId)?.connected) room.currentDjId = null;
      }
      else {
        if (!stage.order.includes(singerId)) return { error: 'Singer is no longer connected.' };
        const index = stage.order.indexOf(singerId);
        room.karaoke.order = [...stage.order.slice(index), ...stage.order.slice(0, index)];
      }
    }
    this._bumpVersion(room, commandId);
    return {};
  }

  serializeRoom(room, viewerParticipantId = null) {
    this._prunePendingJoins(room);
    const participants = Array.from(room.participants.values()).map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      avatar: p.avatar ?? null,
      role: p.role,
      source: p.source,
      connected: p.connected,
      ready: p.ready,
      buffering: p.buffering,
      micOn: p.connected && p.micOn === true,
      reportedPositionMs: p.reportedPositionMs,
      positionReportedAtMs: p.positionReportedAtMs ?? 0,
      driftMs: p.driftMs,
      joinedAtMs: p.joinedAtMs,
    }));

    const viewer = viewerParticipantId ? room.participants.get(viewerParticipantId) : null;
    const chatVisibleFromMs = viewer?.chatVisibleFromMs ?? null;
    const chat = (chatVisibleFromMs != null
      ? room.chat.filter((msg) => (msg.sentAtMs ?? 0) >= chatVisibleFromMs)
      : room.chat
    ).slice(-MAX_CHAT_MESSAGES)
      // clientMsgId is a sender-scoped dedupe key, not room content.
      .map(({ clientMsgId, ...msg }) => msg);

    return {
      roomCode: room.code,
      roomName: room.name,
      saavnAvailable: process.env.ENABLE_JIOSAAVN === 'true',
      lifecycleState: this._deriveLifecycleState(room),
      roomVersion: room.roomVersion,
      createdAtMs: room.createdAtMs,
      expiresAtMs: room.expiresAtMs,
      karaoke: this.karaokeState(room),
      settings: { ...room.settings },
      currentDjId: room.karaoke ? null : room.currentDjId,
      djOffer: room.djOffer,
      autoDjAvailable: Boolean(this.autoDjAvailable),
      autoDjNotice: room.autoDjNotice,
      skipVote: room.karaoke ? null : this._skipVoteState(room),
      playback: { ...room.playback },
      queue: room.queue.map((item) => ({ ...item, votes: [...item.votes] })),
      currentQueueItemId: room.currentQueueItemId,
      participants,
      pendingJoins: Array.from((room.pendingJoins || new Map()).values()).map((r) => ({
        id: r.id,
        name: r.name,
        source: r.source,
        requestedAtMs: r.requestedAtMs,
      })),
      chat,
      songRequests: Object.fromEntries([...(room.songRequests ?? [])].filter(([, item]) =>
        room.settings.allowSongRequests !== false && item.expiresAt > this._now())),
      stats: {
        tracksPlayed: room.stats.tracksPlayed,
      },
    };
  }

  createRoom({ name = 'Host', roomName, requireApproval = false, source = 'youtube', initialTracks = [], avatar = null, color = listenerColors[0], isPublic = true, appearance } = {}, { deferSave = false, creatorKey = null } = {}) {
    this.cleanupExpired();
    if (this.rooms.size >= this.maxRooms) {
      return { error: 'Duet is at capacity right now. Please try again in a few minutes.', code: 'ROOM_LIMIT' };
    }
    if (creatorKey) {
      let owned = 0;
      for (const existing of this.rooms.values()) if (existing.creatorKey === creatorKey) owned += 1;
      if (owned >= this.maxRoomsPerCreator) {
        return { error: 'You already have several rooms open. Close one before creating another.', code: 'CREATOR_ROOM_LIMIT' };
      }
    }
    const code = generateSecureRoomCode((c) => this.rooms.has(c));
    const now = this._now();
    const participantId = generateId('usr');
    const sessionToken = generateSessionToken();
    const safeHostName = cleanListenerName(name) || 'Host';
    const safeRoomName = roomName ? (cleanRoomName(roomName) || safeHostName) : safeHostName;

    const queue = initialTracks.slice(0, MAX_QUEUE_SIZE).map((t, addedOrder) => ({
      queueItemId: generateId('qi'),
      addedBy: participantId,
      addedByName: safeHostName,
      addedByColor: color,
      addedAtMs: now,
      addedOrder,
      votes: [],
      track: { ...t },
    }));

    const firstItem = queue[0] || null;
    const durationMs = firstItem?.track?.durationSec
      ? Math.round(firstItem.track.durationSec * 1000)
      : 0;

    const room = {
      code,
      creatorKey,
      name: safeRoomName,
      createdAtMs: now,
      updatedAtMs: now,
      expiresAtMs: this.persistence ? Number.MAX_SAFE_INTEGER : now + this.ttlMs,
      emptySinceMs: null,
      closed: false,
      roomVersion: 1,
      hostGraceTimer: null,
      processedCommands: new Set(),
      settings: {
        isPublic,
        allowGuestQueue: true,
        allowGuestControl: false,
        requireApproval,
        theme: 'midnight',
        ...(appearance && { appearance }),
      },
      pendingJoins: new Map(),
      bannedKeys: new Set(),
      currentDjId: null,
      djOffer: null,
      skipVotes: new Set(),
      skipVoteTrackVersion: firstItem ? 1 : 0,
      participants: new Map([
        [
          participantId,
          {
            id: participantId,
            sessionHash: hashSessionToken(sessionToken),
            name: safeHostName,
            color,
            avatar,
            role: 'host',
            source,
            connected: true,
            socketId: null,
            ready: false,
            buffering: false,
            reportedPositionMs: 0,
            positionReportedAtMs: 0,
            driftMs: 0,
            joinedAtMs: now,
          },
        ],
      ]),
      queue,
      currentQueueItemId: firstItem ? firstItem.queueItemId : null,
      playback: {
        roomCode: code,
        trackId: firstItem ? firstItem.track.id : null,
        trackVersion: firstItem ? 1 : 0,
        playbackState: 'paused',
        anchorPositionMs: 0,
        anchorServerTimeMs: now,
        effectiveAtServerMs: now,
        durationMs,
        roomVersion: 1,
      },
      chat: [],
      lastPlayedTrackVersion: 0,
      stats: {
        // N-32: nothing has played yet when the room is created.
        tracksPlayed: 0,
      },
    };

    this.rooms.set(code, room);
    this.tokenIndex.set(hashSessionToken(sessionToken), { roomCode: code, participantId });
    if (!deferSave) this.saveRoom(room);

    return {
      room,
      participantId,
      sessionToken,
      role: 'host',
    };
  }

  getRoom(roomCode) {
    const code = String(roomCode || '').trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) return null;
    if (room.closed || this.isExpired(room)) {
      this.closeRoom(code);
      return null;
    }
    return room;
  }

  listLiveRooms() {
    const now = this._now();
    return [...this.rooms.values()]
      .filter((room) => room.settings.isPublic === true && !room.closed && !this.isExpired(room, now) &&
        !(room.settings.scheduledStartAtMs > now))
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .flatMap((room) => {
        const listenerCount = [...room.participants.values()].filter(({ connected }) => connected).length;
        if (listenerCount === 0) return [];
        const track = room.queue.find(({ queueItemId }) => queueItemId === room.currentQueueItemId)?.track;
        const host = [...room.participants.values()].find(({ role }) => role === 'host');
        return [{
          roomCode: room.code,
          roomName: room.name,
          requireApproval: Boolean(room.settings.requireApproval),
          track: track ? { title: track.title, artist: track.artist, coverImage: track.coverImage || null, source: track.source || null } : null,
          listenerCount,
          full: room.participants.size >= this.maxParticipants,
          // More info for Live cards (Windows redesign).
          hostName: host?.name || null,
          theme: room.settings.theme || null,
          playing: room.playback?.playbackState === 'playing',
          queueCount: room.queue.length,
          spotsLeft: Math.max(0, this.maxParticipants - room.participants.size),
          maxParticipants: this.maxParticipants,
          startedAtMs: room.createdAtMs,
          karaoke: Boolean(room.karaoke),
        }];
      });
  }

  requestJoin({ roomCode, name = 'Guest', color, avatar, source = 'youtube', socketId, banKeys = [] }) {
    const room = this.getRoom(roomCode);
    if (!room) {
      return { error: 'Room not found or expired', code: 'ROOM_NOT_FOUND' };
    }
    if (this._isBanned(room, banKeys)) {
      return { error: 'You were removed from this room.', code: 'BANNED' };
    }
    if (room.participants.size >= this.maxParticipants) {
      return { error: `Room is full (maximum ${this.maxParticipants} participants)`, code: 'ROOM_FULL' };
    }
    if (room.settings.scheduledStartAtMs > this._now()) {
      return { error: 'This listening party has not started yet.', code: 'PARTY_NOT_STARTED' };
    }
    const hostless = this._hostlessJoinError(room);
    if (hostless) return hostless;
    // Bug 11: don't trap a joiner in pending approval when the host is offline.
    const hostConnected = Array.from(room.participants.values()).some((m) => m.role === 'host' && m.connected);
    if (!hostConnected) {
      return { error: 'The host is offline right now — try again in a moment.', code: 'HOST_OFFLINE' };
    }
    this._prunePendingJoins(room);
    name = this._disambiguateName(room, name);
    // A display name is not an identity. A disconnected socket loses its pending request.
    for (const existing of room.pendingJoins.values()) {
      if (existing.socketId === socketId) return { room, request: existing };
    }
    if (color && !this.availableListenerColors(room).includes(color)) {
      return { error: 'That colour is taken. Pick another one.', code: 'COLOR_TAKEN' };
    }
    // S7: cap the waiting list so join requests cannot grow unbounded.
    if (room.pendingJoins.size >= this.maxPendingJoins) {
      return { error: 'Too many people are already waiting to join this room.', code: 'JOIN_QUEUE_FULL' };
    }
    const request = {
      id: generateId('req'),
      name,
      color,
      avatar,
      source,
      socketId,
      banKeys: Array.isArray(banKeys) ? banKeys.filter(Boolean) : [],
      requestedAtMs: this._now(),
    };
    room.pendingJoins.set(request.id, request);
    request.expiryTimer = setTimeout(() => {
      const current = this.rooms.get(room.code);
      if (!current || current.pendingJoins.get(request.id) !== request) return;
      current.pendingJoins.delete(request.id);
      this.onPendingClosed?.(current.code, request);
      this._bumpVersion(current);
      this.onPendingExpired?.(current);
    }, this.pendingJoinTtlMs);
    request.expiryTimer.unref?.();
    this._bumpVersion(room);
    return { room, request };
  }

  getPendingJoin(roomCode, requestId) {
    const room = this.getRoom(roomCode);
    if (!room) return null;
    this._prunePendingJoins(room);
    return room.pendingJoins.get(requestId) || null;
  }

  cancelJoinRequest(roomCode, requestId) {
    const room = this.getRoom(roomCode);
    if (!room) return null;
    const request = room.pendingJoins.get(requestId);
    if (!request) return null;
    room.pendingJoins.delete(requestId);
    this._clearPendingTimer(request);
    this._bumpVersion(room);
    return { room, request };
  }

  getParticipantBySessionToken(roomCode, sessionToken) {
    if (!sessionToken) return null;
    const indexed = this.tokenIndex.get(hashSessionToken(sessionToken));
    if (!indexed || indexed.roomCode !== String(roomCode || '').toUpperCase()) return null;
    const room = this.getRoom(indexed.roomCode);
    if (!room) return null;
    return room.participants.get(indexed.participantId) || null;
  }

  respondToJoin(roomCode, participantId, { requestId, approve }) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (p?.role !== 'host') {
      return { error: 'Only the host can respond to join requests', code: 'UNAUTHORIZED' };
    }
    this._prunePendingJoins(room);
    const request = room.pendingJoins.get(requestId);
    if (!request) {
      return { error: 'Join request not found or expired', code: 'NOT_FOUND' };
    }
    room.pendingJoins.delete(requestId);
    this._clearPendingTimer(request);

    if (!approve) {
      this._bumpVersion(room);
      return { room, approved: false, request };
    }

    const joined = this.joinRoom({
      roomCode: room.code,
      name: request.name,
      color: request.color,
      avatar: request.avatar,
      source: request.source,
      banKeys: request.banKeys,
    });
    if (joined.error) {
      return { error: joined.error, code: joined.code, request };
    }
    return { room: joined.room, approved: true, request, joined };
  }

  removePendingSocket(socketId) {
    // Bug 13: remove ALL pending requests belonging to this socket across every room
    // instead of stopping at the first match and leaving ghost pendings behind.
    const touched = [];
    for (const room of this.rooms.values()) {
      let removed = false;
      for (const [reqId, req] of room.pendingJoins.entries()) {
        if (req.socketId === socketId) {
          room.pendingJoins.delete(reqId);
          this._clearPendingTimer(req);
          removed = true;
        }
      }
      if (removed) {
        this._bumpVersion(room);
        touched.push(room);
      }
    }
    return touched;
  }

  joinRoom({ roomCode, name = 'Guest', color, avatar, source = 'youtube', sessionToken, banKeys = [] } = {}) {
    const room = this.getRoom(roomCode);
    if (!room) {
      return { error: 'Room not found or expired', code: 'ROOM_NOT_FOUND' };
    }

    if (room.settings.scheduledStartAtMs > this._now()) {
      return { error: 'This listening party has not started yet.', code: 'PARTY_NOT_STARTED' };
    }

    // M4: idempotent rejoin — a sessionToken that already belongs to a
    // participant in this room reuses that slot (e.g. a guest refreshing the
    // page) instead of creating a new participant or hitting ROOM_FULL.
    if (sessionToken) {
      const existing = this.getParticipantBySessionToken(room.code, sessionToken);
      if (existing) {
        existing.connected = true;
        if (avatar !== undefined) existing.avatar = avatar;
        if (Array.isArray(banKeys) && banKeys.length) {
          existing.banKeys = [...new Set([...(existing.banKeys || []), ...banKeys.filter(Boolean)])];
        }
        this.resumeRoom(room);
        if (existing.guestGraceTimer) {
          clearTimeout(existing.guestGraceTimer);
          existing.guestGraceTimer = null;
        }
        if (!this._advanceIfVotePassed(room)) this._bumpVersion(room);
        return {
          room,
          participantId: existing.id,
          sessionToken,
          role: existing.role,
          rejoined: true,
        };
      }
    }

    // Batch B: ban check after the returning-participant path — a
    // member reconnecting with their session token is never locked
    // out by a ban aimed at someone on their shared IP.
    if (this._isBanned(room, banKeys)) {
      return { error: 'You were removed from this room.', code: 'BANNED' };
    }

    if (room.participants.size >= this.maxParticipants) {
      return { error: `Room is full (maximum ${this.maxParticipants} participants)`, code: 'ROOM_FULL' };
    }
    // S3: private/approval rooms are never inherited by a code holder.
    const hostless = this._hostlessJoinError(room);
    if (hostless) return hostless;

    const available = this.availableListenerColors(room);
    if (color && !available.includes(color)) {
      return { error: 'That colour is taken. Pick another one.', code: 'COLOR_TAKEN' };
    }
    name = this._disambiguateName(room, name);
    color ??= available[0];
    const now = this._now();
    const participantId = generateId('usr');
    const newSessionToken = generateSessionToken();
    // Public no-approval rooms only (see _hostlessJoinError): the next
    // joiner of an abandoned public room becomes its host.
    const role = !this.hasHost(room) ? 'host' : 'guest';

    room.participants.set(participantId, {
      id: participantId,
      sessionHash: hashSessionToken(newSessionToken),
      name,
      color,
      avatar: avatar ?? null,
      role,
      source,
      banKeys: Array.isArray(banKeys) ? banKeys.filter(Boolean) : [],
      connected: true,
      socketId: null,
      ready: false,
      buffering: false,
      reportedPositionMs: 0,
      positionReportedAtMs: 0,
      driftMs: 0,
      joinedAtMs: now,
      chatVisibleFromMs: now,
    });

    this.tokenIndex.set(hashSessionToken(newSessionToken), { roomCode: room.code, participantId });
    this.resumeRoom(room);
    this._bumpVersion(room);

    return {
      room,
      participantId,
      sessionToken: newSessionToken,
      role,
    };
  }

  reconnect({ roomCode, sessionToken }) {
    const indexed = this.tokenIndex.get(hashSessionToken(sessionToken));
    if (!indexed || indexed.roomCode !== String(roomCode || '').toUpperCase()) {
      return { error: 'Invalid or expired session token', code: 'INVALID_SESSION' };
    }

    const room = this.getRoom(indexed.roomCode);
    if (room?.settings.scheduledStartAtMs > this._now()) {
      return { error: 'This listening party has not started yet.', code: 'PARTY_NOT_STARTED' };
    }
    if (!room) {
      return { error: 'Room not found or expired', code: 'ROOM_NOT_FOUND' };
    }

    const participant = room.participants.get(indexed.participantId);
    if (!participant) {
      return { error: 'Participant no longer in room', code: 'PARTICIPANT_NOT_FOUND' };
    }

    participant.connected = true;
    this.resumeRoom(room);
    if (participant.role === 'host' && room.hostGraceTimer) {
      clearTimeout(room.hostGraceTimer);
      room.hostGraceTimer = null;
    }
    // N-15: a reconnect cancels a pending guest-removal timer.
    if (participant.guestGraceTimer) {
      clearTimeout(participant.guestGraceTimer);
      participant.guestGraceTimer = null;
    }

    if (!this._advanceIfVotePassed(room)) this._bumpVersion(room);
    return {
      room,
      participantId: participant.id,
      sessionToken,
      role: participant.role,
    };
  }

  attachSocket(roomCode, participantId, socketId) {
    const room = this.getRoom(roomCode);
    if (!room) return null;
    const p = room.participants.get(participantId);
    if (!p) return null;
    p.socketId = socketId;
    p.micOn = false;
    p.connected = true;
    this.resumeRoom(room);
    if (p.role === 'host' && room.hostGraceTimer) {
      clearTimeout(room.hostGraceTimer);
      room.hostGraceTimer = null;
    }
    if (p.guestGraceTimer) {
      clearTimeout(p.guestGraceTimer);
      p.guestGraceTimer = null;
    }
    return room;
  }

  // Host-gone grace: promote a connected guest, or end pending joins
  // and pause. Used on host disconnect AND when a leaving host promotes
  // a disconnected listener (Batch B dead-room: that promotion had no
  // timer, so the room deadlocked with an absent host forever).
  _scheduleHostGrace(room, participantId, restored = false) {
    if (room.hostGraceTimer) return;
    room.hostGraceTimer = setTimeout(() => {
      const current = this.getRoom(room.code);
      if (!current) return;
      current.hostGraceTimer = null;
      const host = current.participants.get(participantId);
      if (host && !host.connected) {
        // E-01/I-02: auto-promote the remaining guest to host when the host
        // has been gone past the grace period. This prevents the guest from
        // being stuck in a dead room with no way to take over.
        const guest = Array.from(current.participants.values()).find(
          (pp) => pp.role === 'guest' && pp.connected
        );
        if (guest) {
          guest.role = 'host';
          host.role = 'guest';
        }
        if (this.persistence && (restored || !guest)) {
          this.tokenIndex.delete(host.sessionHash);
          current.participants.delete(host.id);
          this._removeParticipantState(current, host.id);
        } else if (guest) {
          // M1: the demoted ex-host is now a disconnected guest — give
          // them the normal guest grace timer instead of a ghost slot
          // that blocks joins forever. Reconnecting in time cancels it.
          this._scheduleGuestRemoval(current, host);
        }

        // Nobody left to approve waiting joiners: end their requests
        // with a notification instead of a silent wait until TTL.
        if (!guest) this._endPendingJoins(current);

        // Keep playback going when a connected DJ still has control.
        const djConnected = !current.karaoke && current.participants.get(current.currentDjId)?.connected;
        const version = current.playback.trackVersion;
        const duration = current.playback.durationMs || 0;
        const listenerEnded = current.playback.playbackState === 'playing' &&
          duration > 0 && this._computeCurrentPositionMs(current) >= duration - 2500 &&
          Array.from(current.participants.values()).some((member) =>
            member.connected && member.endedPlayback?.version === version &&
            member.endedPlayback.anchor === current.playback.anchorServerTimeMs);
        if (listenerEnded && !djConnected) {
          const atBoundary = current.queue.at(-1)?.queueItemId === current.currentQueueItemId;
          this._finishHistoryPlay(current, true);
          if (atBoundary) current.playback.endedQueueTrackVersion = version;
          this._advanceTrackInternal(current, 1, { stopAtEnd: true });
        } else if (current.playback.playbackState === 'playing' && !djConnected) {
          const now = this._now();
          current.playback.anchorPositionMs = this._computeCurrentPositionMs(current, now);
          current.playback.anchorServerTimeMs = now;
          current.playback.effectiveAtServerMs = now;
          current.playback.playbackState = 'paused';
        }
        this._bumpVersion(current);
        current.onHostGraceExpired?.(current);
      }
    }, restored ? this.guestGraceMs : this.hostGraceMs);
    room.hostGraceTimer.unref?.();
  }

  markDisconnected(roomCode, participantId, onHostGraceExpired, onGuestRemoved, { restored = false, checkVotes = true, socketId } = {}) {
    const room = this.getRoom(roomCode);
    if (!room) return null;
    const p = room.participants.get(participantId);
    if (!p) return null;
    // S2: a stale duplicate socket must not disconnect the live participant
    // who has since re-attached on a newer socket.
    if (socketId !== undefined && p.socketId !== socketId) return null;
    if (onGuestRemoved) room.onGuestRemoved = onGuestRemoved;

    p.connected = false;
    // A returning singer rejoins at the end instead of interrupting a turn.
    if (room.karaoke) room.karaoke.order = this.karaokeState(room).order;
    p.micOn = false;
    p.socketId = null;
    p.sleepYield = false;
    p.startedTrackVersion = null;
    p.endedPlayback = null;
    if (room.djOffer?.fromId === participantId || room.djOffer?.targetId === participantId) room.djOffer = null;
    // M2: a disconnected DJ no longer locks transport — control returns to
    // the host (and song-end auto-advance follows the host again). During
    // karaoke the DJ role is suspended, so it is kept for afterwards unless
    // still disconnected when karaoke stops (see updateKaraoke).
    let djAutoAdvanced = false;
    if (!room.karaoke && room.currentDjId === participantId) {
      room.currentDjId = null;
      // If a connected listener already reported this track ended, advance
      // now instead of waiting for a report that was gated on the DJ.
      const version = room.playback.trackVersion;
      const listenerEnded = room.playback.playbackState === 'playing' &&
        Array.from(room.participants.values()).some((member) =>
          member.connected && member.endedPlayback?.version === version &&
          member.endedPlayback.anchor === room.playback.anchorServerTimeMs);
      if (listenerEnded) {
        this._finishHistoryPlay(room, true);
        if (room.queue.at(-1)?.queueItemId === room.currentQueueItemId) {
          room.playback.endedQueueTrackVersion = version;
        }
        // Batch B: stop at the queue boundary like every other
        // song-end path — this one wrapped to the first song.
        djAutoAdvanced = this._advanceTrackInternal(room, 1, { stopAtEnd: true }).changed;
      }
    }

    if (onHostGraceExpired) room.onHostGraceExpired = onHostGraceExpired;
    if (p.role === 'host') this._scheduleHostGrace(room, participantId, restored);

    // N-15: guests get a grace timer too (60s). If they have not reconnected
    // when it fires, remove them and free their tokenIndex entry so the 2nd
    // slot opens up again. The host is never removed this way.
    this._scheduleGuestRemoval(room, p, onGuestRemoved);

    if (!restored && !djAutoAdvanced && (!checkVotes || !this._advanceIfVotePassed(room))) this._bumpVersion(room);
    return room;
  }

  leaveRoom(roomCode, participantId) {
    const room = this.getRoom(roomCode);
    if (!room) return null;
    const p = room.participants.get(participantId);
    if (!p) return null;

    if (p.guestGraceTimer) {
      clearTimeout(p.guestGraceTimer);
      p.guestGraceTimer = null;
    }
    this.tokenIndex.delete(p.sessionHash);
    room.participants.delete(participantId);
    this._removeParticipantState(room, participantId);

    if (p.role === 'host') {
      if (room.hostGraceTimer) {
        clearTimeout(room.hostGraceTimer);
        room.hostGraceTimer = null;
      }
      // Leaving is not ending: "End room" is the explicit close. Promote
      // the longest-present remaining listener (connected first) so the
      // room, queue and pending join requests survive the host leaving.
      const remaining = Array.from(room.participants.values())
        .sort((a, b) => Number(b.connected) - Number(a.connected) || a.joinedAtMs - b.joinedAtMs);
      const promoted = remaining[0];
      if (!promoted) {
        this.closeRoom(room.code);
        return { roomClosed: true, room };
      }
      promoted.role = 'host';
      if (!promoted.connected) {
        if (promoted.guestGraceTimer) {
          clearTimeout(promoted.guestGraceTimer);
          promoted.guestGraceTimer = null;
        }
        this._scheduleHostGrace(room, promoted.id);
      }
      const skipped = this._advanceIfVotePassed(room);
      if (!skipped) this._bumpVersion(room);
      return { roomClosed: false, room, skipped, promotedId: promoted.id };
    }

    const skipped = this._advanceIfVotePassed(room);
    if (!skipped) this._bumpVersion(room);
    return { roomClosed: false, room, skipped };
  }

  kickParticipant(roomCode, hostId, targetParticipantId, { ban = true, commandId, expectedRoomVersion } = {}) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const host = room.participants.get(hostId);
    if (!host || host.role !== 'host') {
      return { error: 'Only the host can remove listeners', code: 'UNAUTHORIZED' };
    }
    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };

    const target = room.participants.get(targetParticipantId);
    if (!target || target.id === host.id) {
      return { error: 'Target participant not found', code: 'TARGET_NOT_FOUND' };
    }
    if (target.role === 'host') {
      return { error: 'Cannot remove the host', code: 'UNAUTHORIZED' };
    }

    if (target.guestGraceTimer) {
      clearTimeout(target.guestGraceTimer);
      target.guestGraceTimer = null;
    }
    if (ban) {
      room.bannedKeys ??= new Set();
      // Batch B: never ban the host's own IP — a guest on the host's
      // Wi-Fi shares it, and banning it locked the host (and everyone
      // in the house) out of their own room on reconnect.
      const hostIpKeys = new Set([...(host.banKeys || []), room.creatorKey].filter((k) => k?.startsWith('ip:')));
      for (const key of target.banKeys || []) {
        if (key && !hostIpKeys.has(key)) room.bannedKeys.add(key);
      }
      if (target.sessionHash) room.bannedKeys.add(`tok:${target.sessionHash}`);
    }
    const kicked = { id: target.id, name: target.name, socketId: target.socketId };
    this.tokenIndex.delete(target.sessionHash);
    room.participants.delete(target.id);
    this._removeParticipantState(room, target.id);
    const skipped = this._advanceIfVotePassed(room);
    if (!skipped) this._bumpVersion(room, commandId);
    return { room, kicked, skipped };
  }

  closeRoom(roomCode, { discard = false } = {}) {
    const code = String(roomCode || '').toUpperCase();
    const room = this.rooms.get(code);
    if (!room) return null;
    this._finishHistoryPlay(room);
    room.closed = true;
    this._endPendingJoins(room);
    if (room.hostGraceTimer) {
      clearTimeout(room.hostGraceTimer);
      room.hostGraceTimer = null;
    }
    for (const p of room.participants.values()) {
      if (p.guestGraceTimer) {
        clearTimeout(p.guestGraceTimer);
        p.guestGraceTimer = null;
      }
      this.tokenIndex.delete(p.sessionHash);
    }
    this.clearRoomMedia?.(room);
    this.rooms.delete(code);
    if (!discard) this.persistence?.remove(code);
    return room;
  }

  // N-02: accept the real track duration reported by a client player
  // (player:duration). Only a duration in range for the track version that is
  // currently playing is accepted; anything else is rejected without change.
  correctTrackDuration(roomCode, participantId, { durationMs, trackVersion } = {}) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!p) return { error: 'Participant not found', code: 'PARTICIPANT_NOT_FOUND' };
    if (typeof durationMs !== 'number' || durationMs < 15000 || durationMs > 43200000) {
      return { error: 'Duration must be between 15s and 12h', code: 'INVALID_DURATION' };
    }
    if (trackVersion !== room.playback.trackVersion) {
      return { error: 'Track has changed; duration no longer applies', code: 'VERSION_MISMATCH' };
    }
    // The host's source defines the room timeline. Other providers can
    // have different edits of the same recording.
    if ((!room.karaoke && room.currentDjId ? p.id !== room.currentDjId : p.role !== 'host') || Math.round(durationMs) === room.playback.durationMs) {
      return { room, changed: false };
    }
    room.playback.durationMs = Math.round(durationMs);
    const currentItem = room.queue.find((q) => q.queueItemId === room.currentQueueItemId);
    if (currentItem) {
      currentItem.track.durationSec = durationMs / 1000;
    }
    this.saveRoom(room);
    // Duration metadata must not invalidate a playback command already in flight.
    return { room, changed: true };
  }

  transferHost(roomCode, currentHostId, targetParticipantId, commandId, expectedRoomVersion) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };

    const host = room.participants.get(currentHostId);
    if (!host || host.role !== 'host') {
      return { error: 'Only the host can transfer ownership', code: 'UNAUTHORIZED' };
    }

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };

    const target = room.participants.get(targetParticipantId);
    if (!target || target.id === host.id) {
      return { error: 'Target participant not found', code: 'TARGET_NOT_FOUND' };
    }
    if (!target.connected) {
      return { error: 'You can only transfer host to a connected listener.', code: 'TARGET_DISCONNECTED' };
    }

    host.role = 'guest';
    target.role = 'host';
    if (room.djOffer?.fromId === host.id && room.currentDjId !== host.id) room.djOffer = null;
    this._bumpVersion(room, commandId);
    return { room };
  }

  transferDj(roomCode, participantId, { action, targetId, offerId }) {
    const room = this.getRoom(roomCode);
    const participant = room?.participants.get(participantId);
    if (!participant?.connected) return { error: 'Listener is unavailable', code: 'UNAUTHORIZED' };
    if (room.karaoke) return { error: 'End karaoke before changing the DJ.', code: 'KARAOKE_ACTIVE' };
    const canOffer = (member) => member?.connected && (member.role === 'host' || member.id === room.currentDjId);

    if (action === 'offer') {
      if (!canOffer(participant)) return { error: 'Only the host or DJ can hand over DJ control', code: 'UNAUTHORIZED' };
      if (!room.participants.get(targetId)?.connected || targetId === participantId || targetId === room.currentDjId) {
        return { error: 'Choose another connected listener', code: 'TARGET_NOT_FOUND' };
      }
      room.djOffer = { id: generateId('dj'), fromId: participantId, targetId };
    } else if (action === 'take-back') {
      if (participant.role !== 'host') return { error: 'Only the host can take back DJ control', code: 'UNAUTHORIZED' };
      room.currentDjId = null;
      room.djOffer = null;
    } else {
      const offer = room.djOffer;
      if (!offer || offer.id !== offerId || offer.targetId !== participantId || !canOffer(room.participants.get(offer.fromId))) {
        return { error: 'This DJ offer is no longer available', code: 'OFFER_EXPIRED' };
      }
      if (action === 'accept') room.currentDjId = participantId;
      room.djOffer = null;
    }
    this._bumpVersion(room);
    return { room };
  }

  voteSkip(roomCode, participantId, trackVersion) {
    if (this.getRoom(roomCode)?.karaoke) return { error: 'The host chooses karaoke songs.', code: 'UNAUTHORIZED' };
    const room = this.getRoom(roomCode);
    if (!room?.participants.get(participantId)?.connected) return { error: 'Listener is unavailable', code: 'UNAUTHORIZED' };
    if (room.playback.trackVersion !== trackVersion) {
      return { error: 'The song has changed', code: 'VOTE_UNAVAILABLE' };
    }
    if (room.queue.length < 2) return { error: 'There is no next song to vote for', code: 'VOTE_UNAVAILABLE' };
    if (room.skipVotes.has(participantId)) return { room };
    room.skipVotes.add(participantId);
    const skipped = this._advanceIfVotePassed(room);
    if (!skipped) this._bumpVersion(room);
    return { room, skipped };
  }

  updateParticipant(roomCode, participantId, { name, color, source, avatar }) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!p) return { error: 'Participant not found', code: 'PARTICIPANT_NOT_FOUND' };

    if (color && !this.availableListenerColors(room, participantId).includes(color)) {
      return { error: 'That colour is taken. Pick another one.', code: 'COLOR_TAKEN' };
    }
    if (color) p.color = color;
    if (avatar !== undefined) p.avatar = avatar;
    if (name) {
      const cleaned = cleanListenerName(name);
      if (cleaned) {
        const taken = Array.from(room.participants.values()).some(
          (other) => other.id !== participantId && other.name.toLowerCase() === cleaned.toLowerCase()
        );
        if (taken) {
          return { error: 'That name is already taken in this room.', code: 'NAME_TAKEN' };
        }
        p.name = cleaned;
      }
    }
    if (source) {
      p.source = source;
      p.ready = false;
    }
    this._bumpVersion(room);
    return { room, participant: p };
  }

  updatePlayerStatus(roomCode, participantId, status) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!p) return { error: 'Participant not found', code: 'PARTICIPANT_NOT_FOUND' };

    // D9: `changed` = a state peers must see at once; position/drift
    // reports alone are throttled by the socket layer.
    let changed = false;
    if (typeof status.ready === 'boolean' && p.ready !== status.ready) { p.ready = status.ready; changed = true; }
    if (typeof status.buffering === 'boolean' && p.buffering !== status.buffering) { p.buffering = status.buffering; changed = true; }
    if (typeof status.reportedPositionMs === 'number') {
      p.reportedPositionMs = status.reportedPositionMs;
      // M6: clients age-compensate peer positions from this timestamp.
      p.positionReportedAtMs = this._now();
    }
    if (typeof status.driftMs === 'number') p.driftMs = status.driftMs;

    const driver = Array.from(room.participants.values()).find((member) =>
      !room.karaoke && room.currentDjId ? member.id === room.currentDjId : member.role === 'host');
    if (p === driver && p.connected && typeof status.sleepYield === 'boolean') {
      if (p.sleepYield !== status.sleepYield) changed = true;
      p.sleepYield = status.sleepYield;
    }

    if (status.startedTrackVersion === room.playback.trackVersion &&
        room.playback.playbackState === 'playing') {
      p.startedTrackVersion = status.startedTrackVersion;
      this._historyStart(room);
      if (room.historyPlayback) {
        room.historyPlayback.resumedAt ??= this._now();
        room.historyPlayback.names.add(p.name);
        room.historyPlayback.listenerIds.add(p.id);
        if (p.color) room.historyPlayback.colors[p.name] = p.color;
        if (p.historyKey) room.historyPlayback.deviceKeys.add(p.historyKey);
      }
    }

    const version = room.playback.trackVersion;
    const ended = status.endedTrackVersion === version;
    const duration = room.playback.durationMs || status.endedDurationMs;
    if (ended && p.connected && p.startedTrackVersion === version && duration > 0 &&
        this._computeCurrentPositionMs(room) >= duration - 2500) {
      p.endedPlayback = { version, anchor: room.playback.anchorServerTimeMs };
    }
    const connected = Array.from(room.participants.values()).filter((member) => member.connected);
    const nonDrivers = connected.filter((member) => member !== driver);
    const endedNonDrivers = nonDrivers.filter((member) =>
      member.endedPlayback?.version === version &&
      member.endedPlayback.anchor === room.playback.anchorServerTimeMs);
    const nowMs = this._now();
    // Bug 1: the clamped position can never pass durationMs, so a
    // "duration + 3s" quorum check against it was dead code whenever the
    // duration was known — a driver whose player froze at the end (still
    // connected, still reporting status, never reporting ended) left
    // guests stuck forever. Compare against the unclamped room clock.
    const nowPos = room.playback.playbackState === 'playing' && !room.restoredPlayback
      ? room.playback.anchorPositionMs + Math.max(0, nowMs - room.playback.anchorServerTimeMs)
      : this._computeCurrentPositionMs(room, nowMs);
    const driverStale = !driver || !driver.connected ||
      (driver.positionReportedAtMs > 0 && nowMs - driver.positionReportedAtMs >= 6000);
    const driverEnded = ended && p === driver && p.connected && !driver.sleepYield;
    // A listener can finish just before the driver's yield reaches the server,
    // or advance via quorum when the driver freezes/disconnects/never unlocks (bug 1).
    const listenerEnded = driver?.sleepYield && (ended || (p === driver && status.sleepYield === true)) &&
      endedNonDrivers.length > 0;
    const listenerQuorumEnded = endedNonDrivers.length > 0 && duration > 0 && (
      (driverStale && nowPos >= duration - 2500) ||
      (nowPos >= duration + 3000 && endedNonDrivers.length >= Math.max(1, Math.ceil(nonDrivers.length / 2)))
    );
    let autoAdvanced = false;
    if (room.playback.playbackState === 'playing' && (driverEnded || listenerEnded || listenerQuorumEnded)) {
      const atBoundary = room.queue.at(-1)?.queueItemId === room.currentQueueItemId;
      this._finishHistoryPlay(room, true);
      if (atBoundary) room.playback.endedQueueTrackVersion = version;
      autoAdvanced = this._advanceTrackInternal(room, 1, { stopAtEnd: true }).changed;
    }

    return { room, participant: p, autoAdvanced, changed };
  }

  play(roomCode, participantId, { positionMs, exactPosition = false, scheduleLeadMs = 0, commandId, expectedRoomVersion, expectedTrackVersion } = {}) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!this._canPlay(room, p)) return { error: 'You do not have permission to control playback', code: 'UNAUTHORIZED' };

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };
    // Batch B: a play/pause/seek issued for a previous track must not
    // land on the song that replaced it (same guard as stepTrack).
    if (expectedTrackVersion !== undefined && expectedTrackVersion !== room.playback.trackVersion) {
      return { room, skipped: 'stale_track' };
    }

    const now = this._now();
    p.sleepYield = false;
    const effectiveAt = now + scheduleLeadMs;
    const anchorPos = this._trustedAnchorMs(room, positionMs, exactPosition, now);

    room.playback.playbackState = 'playing';
    room.playback.anchorPositionMs = anchorPos;
    room.playback.anchorServerTimeMs = effectiveAt;
    room.playback.effectiveAtServerMs = effectiveAt;
    this._countPlayedTrack(room);

    this._bumpVersion(room, commandId);
    return { room, scheduled: scheduleLeadMs > 0 };
  }

  pause(roomCode, participantId, { positionMs, exactPosition = false, commandId, expectedRoomVersion, expectedTrackVersion } = {}) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!this._canPlay(room, p)) return { error: 'You do not have permission to control playback', code: 'UNAUTHORIZED' };

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };
    if (expectedTrackVersion !== undefined && expectedTrackVersion !== room.playback.trackVersion) {
      return { room, skipped: 'stale_track' };
    }

    const now = this._now();
    const anchorPos = this._trustedAnchorMs(room, positionMs, exactPosition, now);

    this._historyPause(room);
    room.playback.playbackState = 'paused';
    room.playback.anchorPositionMs = anchorPos;
    room.playback.anchorServerTimeMs = now;
    room.playback.effectiveAtServerMs = now;

    this._bumpVersion(room, commandId);
    return { room };
  }

  seek(roomCode, participantId, { positionMs, commandId, expectedRoomVersion, expectedTrackVersion }) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!this._canPlay(room, p)) return { error: 'You do not have permission to seek', code: 'UNAUTHORIZED' };

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };
    if (expectedTrackVersion !== undefined && expectedTrackVersion !== room.playback.trackVersion) {
      return { room, skipped: 'stale_track' };
    }

    const now = this._now();
    const clamped = this._clampPositionMs(room, positionMs);
    room.playback.anchorPositionMs = clamped;
    room.playback.anchorServerTimeMs = now;
    room.playback.effectiveAtServerMs = now;

    this._bumpVersion(room, commandId);
    return { room };
  }

  _historyStart(room) {
    if (!this.history || room.historyPlayback?.version === room.playback.trackVersion) return;
    const track = room.queue.find((item) => item.queueItemId === room.currentQueueItemId)?.track;
    if (!track) return;
    const now = this._now();
    room.historyPlayback = {
      version: room.playback.trackVersion,
      track: { ...track },
      playedAt: now,
      resumedAt: now,
      listenedMs: 0,
      names: new Set(),
      listenerIds: new Set(),
      colors: Object.create(null),
      deviceKeys: new Set(),
    };
  }

  _historyPause(room) {
    const play = room.historyPlayback;
    if (!play || play.resumedAt == null) return;
    play.listenedMs += Math.max(0, this._now() - play.resumedAt);
    play.resumedAt = null;
  }

  _finishHistoryPlay(room, finished = false) {
    const play = room.historyPlayback;
    if (!play) return;
    this._historyPause(room);
    room.historyPlayback = null;
    const secondsListened = Math.floor(play.listenedMs / 1000);
    if (!finished && secondsListened < 5) return;
    const sessionId = `${room.code}:${room.createdAtMs}`;
    const { track } = play;
    void this.history.record({
      id: sessionId,
      roomCode: room.code,
      roomName: room.name,
      startedAt: new Date(room.createdAtMs),
      endedAt: new Date(this._now()),
      memberNames: [...play.names],
      memberColors: play.colors,
      deviceKeys: [...play.deviceKeys],
    }, {
      id: `${sessionId}:${play.version}`,
      sessionId,
      source: track.audiusId ? 'audius' : track.uploadId ? 'upload' : track.saavnId ? 'saavn' : track.youtubeId ? 'youtube' : track.spotifyUri ? 'spotify' : 'local',
      trackId: track.audiusId || track.uploadId || track.saavnId || track.youtubeId || track.spotifyUri || track.id,
      title: track.title,
      artist: track.artist,
      playedAt: new Date(play.playedAt),
      secondsListened,
      listenerCount: play.listenerIds.size,
      finished,
      track,
    }).catch(() => console.error('Duet could not save listening history.'));
  }

  _countPlayedTrack(room) {
    const { trackVersion, trackId } = room.playback;
    if (!trackId || room.lastPlayedTrackVersion === trackVersion) return;
    room.lastPlayedTrackVersion = trackVersion;
    room.stats.tracksPlayed += 1;
  }

  _selectQueueItemInternal(room, queueItem, autoPlay = true, positionMs = 0) {
    this._finishHistoryPlay(room);
    const keepVoteOrder = this._hasRankedQueue(room);
    // Allow clients to prepare the new recording against one server clock.
    const now = this._now() + (room.karaoke && autoPlay ? 300 : 0);
    room.currentQueueItemId = queueItem.queueItemId;
    queueItem.votes = [];
    if (keepVoteOrder && room.queue.some((item) => item.votes.length)) this._sortQueueByVotes(room);
    room.playback.trackId = queueItem.track.id;
    room.playback.trackVersion += 1;
    // N-02: unknown duration (null) stays 0 ("unknown") rather than a fake 210s.
    room.playback.durationMs = queueItem.track.durationSec
      ? Math.round(queueItem.track.durationSec * 1000)
      : 0;
    room.playback.anchorPositionMs = this._clampPositionMs(room, positionMs || 0);
    room.playback.anchorServerTimeMs = now;
    room.playback.effectiveAtServerMs = now;
    room.playback.playbackState = autoPlay ? 'playing' : 'paused';
    if (autoPlay) this._countPlayedTrack(room);
    for (const p of room.participants.values()) {
      p.reportedPositionMs = room.playback.anchorPositionMs;
      p.positionReportedAtMs = 0;
      p.driftMs = 0;
    }
  }

  _advanceTrackInternal(room, delta, { preserveState = false, stopAtEnd = false } = {}) {
    if (room.queue.length === 0) return { changed: false };
    const idx = room.queue.findIndex((q) => q.queueItemId === room.currentQueueItemId);
    const currentIdx = idx === -1 ? 0 : idx;
    const atLast = currentIdx >= room.queue.length - 1;
    // Bug 9: natural end on the last song (or a 1-song queue) stops cleanly
    // at 0:00 paused instead of wrapping and looping forever.
    if (stopAtEnd && delta > 0 && atLast) {
      this._finishHistoryPlay(room);
      const now = this._now();
      room.playback.endedQueueTrackVersion = room.playback.trackVersion;
      room.playback.playbackState = 'paused';
      room.playback.anchorPositionMs = 0;
      room.playback.anchorServerTimeMs = now;
      room.playback.effectiveAtServerMs = now;
      room.skipVotes.clear();
      for (const p of room.participants.values()) {
        p.reportedPositionMs = 0;
        p.positionReportedAtMs = 0;
        p.driftMs = 0;
      }
      this._bumpVersion(room);
      return { changed: true, stoppedAtEnd: true };
    }
    const nextIdx = (currentIdx + delta + room.queue.length) % room.queue.length;
    const autoPlay = preserveState ? room.playback.playbackState === 'playing' : true;
    this._selectQueueItemInternal(room, room.queue[nextIdx], autoPlay);
    this._bumpVersion(room);
    return { changed: true };
  }

  stepTrack(roomCode, participantId, delta, { commandId, expectedRoomVersion, expectedTrackVersion } = {}) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!this._canControlQueue(room, p)) return { error: 'You do not have permission to skip tracks', code: 'UNAUTHORIZED' };

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };
    // Bug 2: auto-skip sends expectedTrackVersion so concurrent controllers skip only once.
    if (expectedTrackVersion !== undefined && expectedTrackVersion !== room.playback.trackVersion) {
      return { room, skipped: 'stale_track' };
    }

    // Bug 10: manual skip past the last song marks the queue boundary for sleep timers.
    const atBoundary = delta > 0 && room.queue.at(-1)?.queueItemId === room.currentQueueItemId;
    if (atBoundary) room.playback.endedQueueTrackVersion = room.playback.trackVersion;
    this._advanceTrackInternal(room, delta, { preserveState: true, stopAtEnd: delta > 0 });
    if (commandId) {
      room.processedCommands.add(commandId);
      this.saveRoom(room);
    }
    return { room };
  }

  addToQueue(roomCode, participantId, { track, playNow = false, commandId, expectedRoomVersion }, { request } = {}) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!p) return { error: 'Participant not found', code: 'PARTICIPANT_NOT_FOUND' };

    if (!this._canControlQueue(room, p) && !room.settings.allowGuestQueue && !(request && room.currentDjId === p.id)) {
      return { error: 'Guest queue additions are disabled by the host', code: 'UNAUTHORIZED' };
    }

    if (track.uploadId && (p.role !== 'host' || !this.hasRoomAudio?.(room, track.uploadId))) {
      return { error: 'Upload is unavailable for this room.', code: 'INVALID_UPLOAD' };
    }

    // Check before the version guard so a simultaneous add gets the duplicate result.
    if (room.queue.some((item) => isSameQueuedTrack(item.track, track))) {
      return { room, alreadyInQueue: true };
    }

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };

    if (room.queue.length >= MAX_QUEUE_SIZE) {
      return { error: 'Queue limit reached (100 tracks)', code: 'QUEUE_FULL' };
    }

    const item = {
      queueItemId: generateId('qi'),
      addedBy: p.id,
      addedByName: p.name,
      addedByColor: p.color,
      addedAtMs: this._now(),
      addedOrder: room.queue.reduce((largest, item) => Math.max(largest, item.addedOrder), -1) + 1,
      votes: [],
      track: { ...track, ...(request ? { requestedByName: request.requestedByName } : {}) },
    };

    const keepVoteOrder = this._hasRankedQueue(room);
    const currentIndex = room.queue.findIndex((entry) => entry.queueItemId === room.currentQueueItemId);
    const autoIndex = room.queue.findIndex((entry, index) => index > currentIndex && entry.track.autoDj);
    if (autoIndex === -1) room.queue.push(item);
    else room.queue.splice(autoIndex, 0, item);
    if (keepVoteOrder) this._sortQueueByVotes(room);

    if (playNow || !room.currentQueueItemId) {
      if (this._canControlQueue(room, p) || (!room.karaoke && !room.currentQueueItemId)) {
        this._selectQueueItemInternal(room, item, playNow);
      }
    }

    this._bumpVersion(room, commandId);
    return { room, addedItem: item };
  }

  appendAutoDjPicks(room, tracks) {
    for (const track of tracks) {
      if (room.queue.length >= MAX_QUEUE_SIZE) break;
      if (room.queue.some((item) => isSameQueuedTrack(item.track, track))) continue;
      room.queue.push({
        queueItemId: generateId('qi'), addedBy: 'auto-dj', addedByName: 'Auto-DJ',
        addedAtMs: this._now(),
        addedOrder: room.queue.reduce((largest, item) => Math.max(largest, item.addedOrder), -1) + 1,
        votes: [], track: { ...track, autoDj: true },
      });
    }
    this._bumpVersion(room);
  }

  removeFromQueue(roomCode, participantId, { queueItemId, commandId, expectedRoomVersion }) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!this._canControlQueue(room, p)) return { error: 'You do not have permission to remove queued tracks', code: 'UNAUTHORIZED' };

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };

    const idx = room.queue.findIndex((q) => q.queueItemId === queueItemId);
    if (idx === -1) return { error: 'Queue item not found', code: 'NOT_FOUND' };

    const wasCurrent = room.currentQueueItemId === queueItemId;
    const wasLast = idx === room.queue.length - 1;
    room.queue.splice(idx, 1);

    if (wasCurrent) {
      this._finishHistoryPlay(room);
      if (wasLast) room.playback.endedQueueTrackVersion = room.playback.trackVersion;
      if (room.queue.length > 0) {
        const nextItem = room.queue[Math.min(idx, room.queue.length - 1)];
        this._selectQueueItemInternal(room, nextItem, !wasLast && room.playback.playbackState === 'playing');
      } else {
        room.currentQueueItemId = null;
        room.playback.trackId = null;
        room.playback.trackVersion += 1;
        room.playback.playbackState = 'paused';
        room.playback.anchorPositionMs = 0;
        room.playback.durationMs = 0;
      }
    }

    this._bumpVersion(room, commandId);
    return { room };
  }

  _hasRankedQueue(room) {
    const currentIndex = room.queue.findIndex((item) => item.queueItemId === room.currentQueueItemId);
    if (currentIndex === -1) return false;
    const upcoming = [...room.queue.slice(currentIndex + 1), ...room.queue.slice(0, currentIndex)];
    return upcoming.some((item) => item.votes.length) &&
      upcoming.every((item, index) => index === 0 || compareQueueVotes(upcoming[index - 1], item) <= 0);
  }

  _sortQueueByVotes(room) {
    const currentIndex = room.queue.findIndex((entry) => entry.queueItemId === room.currentQueueItemId);
    const upcoming = room.queue.filter((_, index) => index !== currentIndex)
      .sort(compareQueueVotes);

    // Playback walks the queue from the current song and wraps at the end.
    // Write the ranked order along that path, keeping the current slot fixed.
    upcoming.forEach((entry, offset) => {
      const index = (currentIndex + 1 + offset) % room.queue.length;
      room.queue[index] = entry;
    });
  }

  upvoteQueueItem(roomCode, participantId, { queueItemId, commandId }) {
    const room = this.getRoom(roomCode);
    if (!room?.participants.get(participantId)?.connected) {
      return { error: 'Listener is unavailable', code: 'UNAUTHORIZED' };
    }
    const item = room.queue.find((entry) => entry.queueItemId === queueItemId);
    if (!item || queueItemId === room.currentQueueItemId) {
      return { error: 'Choose an upcoming song', code: 'VOTE_UNAVAILABLE' };
    }
    // A vote addresses a stable item ID, so independent listeners can vote concurrently.
    if (commandId && room.processedCommands.has(commandId)) return { room, skipped: 'duplicate_command' };
    const voteIndex = item.votes.indexOf(participantId);
    if (voteIndex === -1) item.votes.push(participantId);
    else item.votes.splice(voteIndex, 1);

    this._sortQueueByVotes(room);
    this._bumpVersion(room, commandId);
    return { room };
  }

  reorderQueue(roomCode, participantId, { fromIndex, toIndex, commandId, expectedRoomVersion }) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!this._canControlQueue(room, p)) return { error: 'You do not have permission to reorder the queue', code: 'UNAUTHORIZED' };

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };

    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= room.queue.length ||
      toIndex >= room.queue.length
    ) {
      return { error: 'Invalid queue indices', code: 'INVALID_INDICES' };
    }

    const currentIndex = room.queue.findIndex((item) => item.queueItemId === room.currentQueueItemId);
    if (fromIndex === currentIndex || toIndex === currentIndex) {
      return { error: 'The current song stays in place', code: 'INVALID_INDICES' };
    }
    const upcoming = room.queue.filter((_, index) => index !== currentIndex);
    const [moved] = upcoming.splice(currentIndex !== -1 && fromIndex > currentIndex ? fromIndex - 1 : fromIndex, 1);
    upcoming.splice(currentIndex !== -1 && toIndex > currentIndex ? toIndex - 1 : toIndex, 0, moved);
    if (currentIndex !== -1) upcoming.splice(currentIndex, 0, room.queue[currentIndex]);
    room.queue = upcoming;
    this._bumpVersion(room, commandId);
    return { room };
  }

  selectQueueItem(roomCode, participantId, { queueItemId, positionMs, autoplay, commandId, expectedRoomVersion }) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!this._canControlQueue(room, p)) return { error: 'You do not have permission to select tracks', code: 'UNAUTHORIZED' };

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };

    const item = room.queue.find((q) => q.queueItemId === queueItemId);
    if (!item) return { error: 'Queue item not found', code: 'NOT_FOUND' };

    // positionMs/autoplay let a format switch or undo resume the same
    // song where it was, atomically, instead of restarting at 0:00 and
    // relying on a second play command (bug 6).
    this._selectQueueItemInternal(room, item, autoplay !== false, positionMs || 0);
    this._bumpVersion(room, commandId);
    return { room };
  }

  updateSettings(roomCode, participantId, { allowGuestQueue, allowGuestControl, allowSongRequests, autoDj, requireApproval, isPublic, theme, appearance, commandId, expectedRoomVersion }) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (appearance && p?.role !== 'host') return { error: 'Only the host can share color mode', code: 'UNAUTHORIZED' };
    if (typeof isPublic === 'boolean' && p?.role !== 'host') {
      return { error: 'Only the host can change room visibility', code: 'UNAUTHORIZED' };
    }
    // Room settings are host admin (bug 6): guest-full-control and the DJ
    // cannot change guest permissions, approval, visibility or theme.
    // Auto-DJ is the one queue-adjacent toggle the DJ (or host) may flip.
    const canToggleAutoDj = p && (p.role === 'host' || room.currentDjId === p.id);
    const adminFields = [allowGuestQueue, allowGuestControl, allowSongRequests, requireApproval, isPublic, theme, appearance];
    if (adminFields.some((value) => value !== undefined) && p?.role !== 'host') {
      return { error: 'Only the host can update room settings', code: 'UNAUTHORIZED' };
    }
    if (typeof autoDj === 'boolean' && (!canToggleAutoDj || (autoDj && !this.autoDjAvailable))) {
      return { error: 'Auto-DJ is unavailable.', code: 'AUTO_DJ_UNAVAILABLE' };
    }
    if (!canToggleAutoDj && adminFields.every((value) => value === undefined)) {
      return { error: 'Only the host can update room settings', code: 'UNAUTHORIZED' };
    }

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };

    if (p.role === 'host' && typeof allowGuestQueue === 'boolean') room.settings.allowGuestQueue = allowGuestQueue;
    if (p.role === 'host' && typeof allowGuestControl === 'boolean') room.settings.allowGuestControl = allowGuestControl;
    if (p.role === 'host' && typeof requireApproval === 'boolean') room.settings.requireApproval = requireApproval;
    if (typeof isPublic === 'boolean') room.settings.isPublic = isPublic;
    if (typeof autoDj === 'boolean') {
      room.settings.autoDj = autoDj;
      if (!autoDj) room.autoDjNotice = undefined;
    }
    if (p.role === 'host' && typeof allowSongRequests === 'boolean') {
      room.settings.allowSongRequests = allowSongRequests;
      if (!allowSongRequests) room.songRequests?.clear();
    }
    if (p.role === 'host' && theme) room.settings.theme = theme;
    if (appearance) room.settings.appearance = appearance;
    this._bumpVersion(room, commandId);
    return { room };
  }

  clearQueue(roomCode, participantId, { commandId, expectedRoomVersion } = {}) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!this._canControlQueue(room, p)) return { error: 'You do not have permission to clear the queue', code: 'UNAUTHORIZED' };

    const check = this._isDuplicateOrStale(room, commandId, expectedRoomVersion);
    if (check.skip) return { room, skipped: check.reason };

    this._finishHistoryPlay(room);
    room.queue = [];
    room.currentQueueItemId = null;
    room.playback.trackId = null;
    room.playback.trackVersion += 1;
    room.playback.playbackState = 'paused';
    room.playback.anchorPositionMs = 0;
    room.playback.durationMs = 0;
    const now = this._now();
    room.playback.anchorServerTimeMs = now;
    room.playback.effectiveAtServerMs = now;

    this._bumpVersion(room, commandId);
    return { room };
  }

  addChatMessage(roomCode, participantId, text, clientMsgId, options = {}) {
    const room = this.getRoom(roomCode);
    if (!room) return { error: 'Room not found', code: 'ROOM_NOT_FOUND' };
    const p = room.participants.get(participantId);
    if (!p) return { error: 'Participant not found', code: 'PARTICIPANT_NOT_FOUND' };

    // D3: same sender + clientMsgId = the same intent retried (ack
    // lost / reconnect). Return the first message; retained chat is
    // persisted, so this also holds across a restart. Scoped to the
    // sender so nobody can suppress another listener's message.
    if (clientMsgId) {
      const existing = room.chat.find((msg) => msg.senderId === p.id && msg.clientMsgId === clientMsgId);
      if (existing) return { room, message: existing, deduplicated: true };
    }

    let media = null;
    if (options?.mediaId) {
      const foundMedia = this.getRoomMedia?.(room, options.mediaId);
      if (!foundMedia) return { error: 'Attachment expired or not found in this room.', code: 'MEDIA_NOT_FOUND' };
      media = foundMedia;
    }

    let replyTo = null;
    if (options?.replyToId) {
      const original = room.chat.find((entry) => entry.id === options.replyToId);
      if (original) {
        replyTo = {
          id: original.id,
          senderName: original.senderName,
          text: (original.text || '').slice(0, 140),
          mediaKind: original.media?.kind || null,
        };
      }
    }

    const msg = {
      ...(clientMsgId && { clientMsgId }),
      id: generateId('msg'),
      senderId: p.id,
      senderName: p.name,
      senderAvatar: p.avatar ?? null,
      senderColor: p.color,
      senderRole: p.role,
      text: text || '',
      ...(replyTo && { replyTo }),
      ...(media && { media }),
      sentAtMs: this._now(),
    };
    room.chat.push(msg);
    if (room.chat.length > MAX_CHAT_MESSAGES) {
      room.chat.shift();
    }
    this.saveRoom(room);
    return { room, message: msg };
  }

  cleanupExpired() {
    const now = this._now();
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      if (room.closed || this.isExpired(room, now)) {
        this.closeRoom(code);
        removed += 1;
      }
    }
    return removed;
  }
}
