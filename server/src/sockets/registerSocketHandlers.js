import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { searchYouTubeVideos } from '../services/searchService.js';
import { hashHistoryKey, isHistoryKey } from '../services/listeningHistory.js';
import {
  chatSendSchema,
  commandSchema,
  playerStepSchema,
  karaokeSchema,
  createRoomSchema,
  joinCancelSchema,
  joinRespondSchema,
  joinRoomSchema,
  kickParticipantSchema,
  participantUpdateSchema,
  playerDurationSchema,
  playerPauseSchema,
  playerPlaySchema,
  playerSeekSchema,
  playerStatusSchema,
  queueAddSchema,
  queueImportSchema,
  queueRemoveSchema,
  queueReorderSchema,
  queueSelectSchema,
  queueUpvoteSchema,
  reactionSendSchema,
  reconnectRoomSchema,
  roomSettingsSchema,
  syncPingSchema,
  transferHostSchema,
  transferDjSchema,
  voteSkipSchema,
} from '../validators/events.js';

// Batch D (D1/D2/D11): ban + creator keys are digests, never raw account
// ids / IPs, so they can be persisted on the room row safely. The acct
// digest is stable per account, which is what makes an account ban (and
// the per-creator room cap) hold across rejoins and restarts.
export const accountBanKey = (accountId) =>
  `acct:${crypto.createHash('sha256').update(String(accountId)).digest('hex').slice(0, 32)}`;

function reply(ack, payload) {
  if (typeof ack === 'function') {
    ack(payload);
  }
}

// A throw inside any socket handler must never leave the client waiting for
// its ack timeout (the "something went wrong" hang) or escape as an
// unhandled rejection that can crash the process. Guard every handler:
// log the failure (event + error name/code only, never payload data) and
// ack once with a clear, retryable server error.
export function guardSocketHandler(event, handler) {
  return (...args) => {
    let acked = false;
    const last = args.length - 1;
    if (typeof args[last] === 'function') {
      const ack = args[last];
      args[last] = (payload) => { acked = true; ack(payload); };
    }
    const fail = (error) => {
      console.error(JSON.stringify({
        event: 'socket:handler', handler: event, outcome: 'error',
        errorName: error?.name ?? 'Error',
        databaseCode: typeof error?.code === 'string' && /^P\d{4}$/.test(error.code) ? error.code : undefined,
      }));
      if (!acked && typeof args[last] === 'function') {
        args[last]({ ok: false, code: 'SERVER_ERROR', error: 'Something went wrong on the server. Please try again.' });
      }
    };
    try {
      const result = handler(...args);
      if (result && typeof result.catch === 'function') result.catch(fail);
    } catch (error) {
      fail(error);
    }
  };
}

function validate(schema, raw) {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map((i) => i.message).join('; ') || 'Invalid payload',
    };
  }
  return { ok: true, data: parsed.data };
}

export function registerSocketHandlers(io, store, env, { trustedHops = 0, searchSongRequests = searchYouTubeVideos, autoDj, songNotes, accounts, push, memberIpBucket = { burst: 720, ratePerSec: 24 } } = {}) {
  // Waiting sockets have not joined the room broadcast group yet.
  store.onPendingClosed = (roomCode, request) => {
    io.to(request.socketId).emit('room:join-ended', { roomCode, requestId: request.id });
  };
  // A pending request expiring on its timer also refreshes the room so the
  // host's waiting list does not keep showing a ghost request.
  // Batch B: every room:state must be serialised for its viewer —
  // a viewer-less state carries the FULL chat, leaking messages sent
  // before a late joiner arrived (chatVisibleFromMs bypass).
  const broadcastStateForViewers = (room) => {
    const roomSockets = io.sockets.adapter.rooms.get(room.code);
    if (!roomSockets) return;
    for (const sockId of roomSockets) {
      const memberSocket = io.sockets.sockets.get(sockId);
      if (!memberSocket) continue;
      memberSocket.emit('room:state', store.serializeRoom(room, memberSocket.data?.participantId || null));
    }
  };
  store.onPendingExpired = (room) => broadcastStateForViewers(room);

  async function applyAccountProfile(data, creating = false) {
    const { accountToken } = data;
    delete data.accountToken;
    if (!accountToken || !accounts) return;
    // D1: always resolve identity server-side (join included) so the
    // acct ban key exists on every join path. userId is used only for
    // ban/creator keys below and is never copied into `data` or any
    // serialised room state.
    const account = await accounts.roomProfile(accountToken, true).catch(() => null);
    if (!account) return;
    if ((creating || data.avatar === undefined) && account.avatar !== undefined) data.avatar = account.avatar;
    if (creating) {
      if (account.name) data.name = account.name;
      if (account.color) data.color = account.color;
    } else if (data.name === 'Guest' && account.name) {
      data.name = account.name;
      const room = store.getRoom(data.roomCode);
      if (!data.color && room && account.color && store.availableListenerColors(room).includes(account.color)) data.color = account.color;
    }
    return account.userId;
  }
  // N-12: rate limiters keyed by participantId live at SERVER level (not in
  // the per-connection closure) so a reconnect does not reset them. A limiter
  // is created on first use for a participantId + event kind and reused across
  // reconnects. (room:create / room:join run before any participantId exists,
  // so those two stay per-connection; see below.)
  const createSlidingWindowLimiter = (limit, windowMs = 60000) => {
    let attempts = 0;
    let lastReset = Date.now();
    return () => {
      const now = Date.now();
      if (now - lastReset >= windowMs) {
        attempts = 0;
        lastReset = now;
      }
      attempts += 1;
      return attempts <= limit;
    };
  };
  const participantLimiters = new Map(); // participantId -> Map<kind, limiter>
  // S5: per-participant token bucket covering every member socket event, so
  // no single listener can flood the room with unthrottled events. Burst
  // 240, sustained 4/s (player:status alone reports ~1/s; typing adds
  // 0.5/s). Specific tighter limiters (chat/seek/typing/…) still apply.
  const participantBuckets = new Map(); // participantId -> { tokens, updatedAtMs }
  const checkBucket = (buckets, key, burst, ratePerSec) => {
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket) {
      if (buckets.size > 5000) buckets.delete(buckets.keys().next().value);
      bucket = { tokens: burst, updatedAtMs: now };
      buckets.set(key, bucket);
    }
    bucket.tokens = Math.min(burst, bucket.tokens + ((now - bucket.updatedAtMs) / 1000) * ratePerSec);
    bucket.updatedAtMs = now;
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  };
  const checkParticipantBucket = (participantId) =>
    checkBucket(participantBuckets, participantId, 240, 4);
  // Bug 4: leaving and rejoining mints a fresh participantId, which used
  // to reset the member-event bucket (and seek/queue spam caps with it).
  // A second, generous IP-level bucket survives rejoin; sized for a full
  // 6-listener room behind one NAT (status ~1/s each plus typing).
  const ipBuckets = new Map(); // clientIp -> { tokens, updatedAtMs }
  const checkIpBucket = (clientIp) =>
    checkBucket(ipBuckets, clientIp, memberIpBucket.burst, memberIpBucket.ratePerSec);
  // E-18: IP-level rate limiters for pre-membership events (room:create,
  // room:join) so a reconnect does not reset the limiter.
  const ipLimiterMap = new Map(); // IP -> { join, create }
  // I-05: transient socket disconnects (refresh, network switch) reconnect
  // within 1-2s. We delay emitting connection:status { connected: false } by 2s;
  // if room:reconnect or room:join lands within this window, the timer is
  // cancelled and the partner's presence indicator never flashes disconnected.
  const disconnectPresenceTimers = new Map(); // `${roomCode}:${participantId}` -> timer
  const clearDisconnectTimer = (roomCode, participantId) => {
    const key = `${roomCode}:${participantId}`;
    const timer = disconnectPresenceTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      disconnectPresenceTimers.delete(key);
    }
  };
  const checkParticipantLimit = (participantId, kind, limit, windowMs) => {
    let byKind = participantLimiters.get(participantId);
    if (!byKind) {
      if (participantLimiters.size > 5000) {
        participantLimiters.delete(participantLimiters.keys().next().value);
      }
      byKind = new Map();
      participantLimiters.set(participantId, byKind);
    }
    let limiter = byKind.get(kind);
    if (!limiter) {
      limiter = createSlidingWindowLimiter(limit, windowMs);
      byKind.set(kind, limiter);
    }
    return limiter();
  };

  io.on('connection', (socket) => {
    const on = (event, handler) => socket.on(event, guardSocketHandler(event, handler));
    socket.data.roomCode = null;
    socket.data.participantId = null;

    // Pre-membership limiters: no participantId exists yet when a socket
    // creates or joins a room. E-18: key by IP address instead of per-
    // connection so a reconnect does not reset the limiter. Falls back to
    // the socket id when the IP is unavailable (direct connection / tests).
    const chain = String(socket.handshake?.headers?.['x-forwarded-for'] || '')
      .split(',').map(ip => ip.trim()).filter(Boolean);
    const forwarded = trustedHops && chain.at(-Math.min(chain.length, trustedHops));
    const clientIp = (forwarded && isIP(forwarded) ? forwarded : socket.handshake?.address) || socket.id;
    const ipBanKey = `ip:${crypto.createHash('sha256').update(String(clientIp)).digest('hex').slice(0, 24)}`;
    let ipLimiters = ipLimiterMap.get(clientIp);
    if (!ipLimiters) {
      if (ipLimiterMap.size > 10000) {
        ipLimiterMap.delete(ipLimiterMap.keys().next().value);
      }
      ipLimiters = {
        join: createSlidingWindowLimiter(15),
        joinRequest: createSlidingWindowLimiter(10),
        create: createSlidingWindowLimiter(3),
        // S5: sync:ping is unauthenticated; clock sync needs a small burst
        // per measurement, not an unbounded echo service.
        ping: createSlidingWindowLimiter(60),
        reconnect: createSlidingWindowLimiter(60),
        // Secondary IP-level limiters so rejoining with a fresh participantId
        // cannot reset spam caps (generous enough for shared NATs).
        chat: createSlidingWindowLimiter(60),
        typing: createSlidingWindowLimiter(80),
        reaction: createSlidingWindowLimiter(15, 10000),
        songRequest: createSlidingWindowLimiter(4, 60000),
      };
      ipLimiterMap.set(clientIp, ipLimiters);
    }
    const checkJoinRateLimit = ipLimiters.join;
    const checkCreateRateLimit = ipLimiters.create;
    const rateLimited = (ack, what) =>
      reply(ack, { ok: false, code: 'RATE_LIMITED', error: `Too many ${what}. Please wait a minute.` });

    const atAutoDjBoundary = (room) => Boolean(autoDj && room.settings.autoDj &&
      room.playback.playbackState === 'playing' && room.currentQueueItemId &&
      room.queue.at(-1)?.queueItemId === room.currentQueueItemId);

    const broadcastRoomState = (room) => {
      const hasLateJoiner = Array.from(room.participants.values()).some((p) => p.chatVisibleFromMs != null);
      if (!hasLateJoiner) {
        io.to(room.code).emit('room:state', store.serializeRoom(room));
        return;
      }
      const roomSockets = io.sockets.adapter.rooms.get(room.code);
      if (!roomSockets) return;
      for (const sockId of roomSockets) {
        const memberSocket = io.sockets.sockets.get(sockId);
        if (!memberSocket) continue;
        const viewerId = memberSocket.data?.participantId || null;
        memberSocket.emit('room:state', store.serializeRoom(room, viewerId));
      }
    };

    const emitRoomState = (room) => {
      broadcastRoomState(room);
      const { trackVersion } = room.playback;
      const day = new Date().toISOString().slice(0, 10);
      if (!atAutoDjBoundary(room) || room.autoDjAttempt === trackVersion || room.autoDjQuotaDay === day) return;
      room.autoDjAttempt = trackVersion;
      const track = room.queue.at(-1).track;
      // Exclude everything already in the queue (upcoming + played
      // history, which stays in the queue) so picks never repeat a song.
      const exclude = room.queue.map((item) => item.track);
      void autoDj(track, { exclude }).then(({ tracks, quotaExceeded, unavailable }) => {
        if (store.getRoom(room.code) !== room || !room.settings.autoDj) return;
        if (quotaExceeded) {
          room.autoDjQuotaDay = day;
          room.autoDjNotice = 'Auto-DJ has paused for today because YouTube search reached its limit.';
        } else if (tracks.length) {
          room.autoDjNotice = undefined;
        } else if (unavailable) {
          room.autoDjNotice = 'Auto-DJ is unavailable right now. It will try again on the next song.';
        } else {
          room.autoDjNotice = 'Auto-DJ could not find similar songs for this track yet.';
        }
        if (atAutoDjBoundary(room) && room.playback.trackVersion === trackVersion && tracks.length) {
          store.appendAutoDjPicks(room, tracks);
        }
        broadcastRoomState(room);
      }).catch(() => {});
    };

    const attachCurrent = (code, id, socketId) => {
      const previousId = store.getRoom(code)?.participants.get(id)?.socketId;
      const previous = previousId && io.sockets.sockets.get(previousId);
      if (previous && previous.id !== socketId &&
          previous.data.roomCode === code && previous.data.participantId === id) {
        previous.leave(code);
        previous.data.roomCode = null;
        previous.data.participantId = null;
        previous.emit('room:closed', { reason: 'This room was opened in another tab.' });
      }
      store.attachSocket(code, id, socketId);
    };

    const requireMembership = (ack) => {
      const { roomCode, participantId } = socket.data;
      if (!roomCode || !participantId) {
        reply(ack, { ok: false, code: 'NOT_IN_ROOM', error: 'Not joined to a room' });
        return null;
      }
      const room = store.getRoom(roomCode);
      if (!room) {
        reply(ack, { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found or expired' });
        return null;
      }
      const participant = room.participants.get(participantId);
      if (!participant?.connected || participant.socketId !== socket.id) {
        reply(ack, { ok: false, code: 'UNAUTHORIZED', error: 'Participant not found' });
        return null;
      }
      // S5: every member event draws from the participant's token bucket,
      // plus the IP bucket a fresh participantId cannot reset (bug 4).
      if (!checkParticipantBucket(participantId) || !checkIpBucket(clientIp)) {
        reply(ack, { ok: false, code: 'RATE_LIMITED', error: 'Too many actions. Please wait a moment.' });
        return null;
      }
      return { room, participant };
    };

    const handleDisconnect = (roomCode, participantId, checkVotes = true, socketId = undefined) => {
      const trackVersion = store.getRoom(roomCode)?.playback.trackVersion;
      // E-01: on host grace expiry, auto-promote guest and broadcast the
      // updated state (including the role change) so the guest's UI updates.
      const emitGraceExpiredState = (expiredRoom) => {
        broadcastRoomState(expiredRoom);
        io.to(expiredRoom.code).emit('playback:state', expiredRoom.playback);
        // E-01: notify the new host (promoted guest) about the role change.
        io.to(expiredRoom.code).emit('host:promoted', {
          reason: 'The host disconnected. You are now the host.',
        });
      };
      const room = store.markDisconnected(
        roomCode,
        participantId,
        emitGraceExpiredState,
        // N-15: when a disconnected guest is removed after the grace period,
        // broadcast the updated room state so the host sees the freed slot.
        (removedRoom) => {
          broadcastRoomState(removedRoom);
        },
        { checkVotes, socketId }
      );

      if (room) {
        if (room.playback.trackVersion !== trackVersion) {
          io.to(roomCode).emit('playback:state', room.playback);
          emitRoomState(room);
        }
        // I-05: transient socket disconnects (refresh, network switch) reconnect
        // within 1-2s. We delay emitting connection:status { connected: false } by 2s;
        // if room:reconnect or room:join lands within this window, the timer is
        // cancelled and the partner's presence indicator never flashes disconnected.
        const disconnectKey = `${roomCode}:${participantId}`;
        clearDisconnectTimer(roomCode, participantId);
        const timer = setTimeout(() => {
          disconnectPresenceTimers.delete(disconnectKey);
          io.to(roomCode).emit('connection:status', {
            participantId,
            connected: false,
          });
          const curRoom = store.getRoom(roomCode);
          if (curRoom) emitRoomState(curRoom);
        }, 2000);
        timer.unref?.();
        disconnectPresenceTimers.set(disconnectKey, timer);
      }
    };

    // S1: binding a socket to a (new) room/participant first leaves the old
    // room's broadcast group and starts the old participant's disconnect
    // grace — otherwise the socket keeps receiving the old room's state,
    // chat and playback. S2: the old participant is only disconnected if
    // this socket is still the one attached to them.
    const bindSocketToRoom = (sock, roomCode, participantId) => {
      const oldCode = sock.data.roomCode;
      const oldId = sock.data.participantId;
      if (oldCode && (oldCode !== roomCode || oldId !== participantId)) {
        sock.leave(oldCode);
        if (oldId) handleDisconnect(oldCode, oldId, true, sock.id);
      }
      sock.data.roomCode = roomCode;
      sock.data.participantId = participantId;
      sock.join(roomCode);
    };

    // ——— Clock Synchronization ———
    on('sync:ping', (raw, ack) => {
      if (!ipLimiters.ping()) return rateLimited(ack, 'clock sync pings');
      const v = validate(syncPingSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const serverReceivedAtMs = Date.now();
      const pongPayload = {
        clientSentAtMs: v.data.clientSentAtMs,
        serverReceivedAtMs,
        serverSentAtMs: Date.now(),
        seq: v.data.seq ?? 0,
      };
      socket.emit('sync:pong', pongPayload);
      reply(ack, { ok: true, ...pongPayload });
    });

    on('sync:request', (_raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const state = store.serializeRoom(ctx.room, ctx.participant.id);
      socket.emit('playback:state', state.playback);
      reply(ack, { ok: true, state });
    });

    // ——— Room Lifecycle ———
    on('room:create', async (raw, ack) => {
      if (!checkCreateRateLimit()) return rateLimited(ack, 'rooms created');
      const v = validate(createRoomSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });
      const accountId = v.data.accountToken ? await applyAccountProfile(v.data, true) : null;
      if (!socket.connected) return;

      if ((v.data.source === 'spotify' || v.data.source === 'audio') && !env.ENABLE_SPOTIFY) {
        v.data.source = 'youtube';
      }

      const startedAt = performance.now();
      const created = store.createRoom(v.data, {
        deferSave: Boolean(store.persistence),
        creatorKey: accountId ? accountBanKey(accountId) : ipBanKey,
      });
      if (created.error) {
        return reply(ack, { ok: false, code: created.code, error: created.error });
      }
      if (store.persistence) {
        try {
          await store.persistence.createRoom(created.room);
        } catch (error) {
          store.closeRoom(created.room.code, { discard: true });
          console.error(JSON.stringify({
            event: 'room:create', outcome: 'save_failed',
            elapsedMs: Math.round(performance.now() - startedAt),
            databaseCode: typeof error?.code === 'string' && /^P\d{4}$/.test(error.code) ? error.code : undefined,
          }));
          return reply(ack, { ok: false, code: 'ROOM_SAVE_FAILED', error: 'Could not save the room. Please try again.' });
        }
        if (!socket.connected) {
          store.markDisconnected(created.room.code, created.participantId);
          return;
        }
        console.log(JSON.stringify({
          event: 'room:create', outcome: 'saved', elapsedMs: Math.round(performance.now() - startedAt),
        }));
      }
      if (accountId && accounts?.recordHostedRoom) void accounts.recordHostedRoom(accountId, created.room).catch(() => {});
      if (v.data.replaySessionId && v.data.historyKey && songNotes) {
        await songNotes.replay(v.data.replaySessionId, v.data.historyKey, created.room).catch(() => {});
        if (!socket.connected) {
          store.markDisconnected(created.room.code, created.participantId);
          return;
        }
      }
      // N-04: attach the host's socket at creation so the participant has a
      // socketId from the start (previously null until a later join/reconnect).
      attachCurrent(created.room.code, created.participantId, socket.id);
      bindSocketToRoom(socket, created.room.code, created.participantId);

      const serialized = store.serializeRoom(created.room, created.participantId);
      const result = {
        ok: true,
        roomCode: created.room.code,
        participantId: created.participantId,
        sessionToken: created.sessionToken,
        role: created.role,
        state: serialized,
      };
      socket.emit('room:created', result);
      reply(ack, result);
    });

    on('room:join', async (raw, ack) => {
      if (!checkJoinRateLimit()) {
        return reply(ack, {
          ok: false,
          code: 'RATE_LIMITED',
          error: 'Too many join attempts. Please wait a minute.',
        });
      }

      const v = validate(joinRoomSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });
      const accountId = v.data.accountToken ? await applyAccountProfile(v.data) : null;
      if (!socket.connected) return;
      const banKeys = [ipBanKey, ...(accountId ? [accountBanKey(accountId)] : [])];

      if ((v.data.source === 'spotify' || v.data.source === 'audio') && !env.ENABLE_SPOTIFY) {
        v.data.source = 'youtube';
      }

      const targetRoom = store.getRoom(v.data.roomCode);
      // M4: a returning participant (valid sessionToken for this room) rejoins
      // directly — they already passed approval once, and room:join must not
      // route them through a fresh pending request or ROOM_FULL.
      const returningParticipant =
        v.data.sessionToken && targetRoom
          ? store.getParticipantBySessionToken(targetRoom.code, v.data.sessionToken)
          : null;
      if (targetRoom?.settings?.requireApproval && store.hasHost(targetRoom) && !returningParticipant) {
        if (!ipLimiters.joinRequest()) {
          return rateLimited(ack, 'join requests');
        }
        const reqRes = store.requestJoin({ ...v.data, socketId: socket.id, banKeys });
        if (reqRes.error) {
          socket.emit('room:error', { code: reqRes.code, error: reqRes.error });
          return reply(ack, { ok: false, code: reqRes.code, error: reqRes.error });
        }
        reply(ack, {
          ok: true,
          pendingApproval: true,
          roomCode: reqRes.room.code,
          roomName: reqRes.room.name,
          requestId: reqRes.request.id,
        });
        io.to(reqRes.room.code).emit('room:join-request', {
          id: reqRes.request.id,
          name: reqRes.request.name,
          source: reqRes.request.source,
          requestedAtMs: reqRes.request.requestedAtMs,
        });
        // FCM to the signed-in host's phone (lock screen/bar, Approve /
        // Decline). Same notification id as the in-room socket path, so
        // the shade never shows the request twice. Fire-and-forget.
        try {
          void push?.notifyJoinRequest?.({
            roomCode: reqRes.room.code,
            request: reqRes.request,
            listening: Array.from(reqRes.room.participants.values())
              .filter((person) => person.connected).length,
          })?.catch?.(() => {});
        } catch { /* push is best-effort */ }
        emitRoomState(reqRes.room);
        return;
      }

      const joined = store.joinRoom({ ...v.data, banKeys });
      if (joined.error) {
        socket.emit('room:error', { code: joined.code, error: joined.error });
        return reply(ack, { ok: false, code: joined.code, error: joined.error });
      }

      attachCurrent(joined.room.code, joined.participantId, socket.id);
      clearDisconnectTimer(joined.room.code, joined.participantId);
      bindSocketToRoom(socket, joined.room.code, joined.participantId);

      const serialized = store.serializeRoom(joined.room, joined.participantId);
      const result = {
        ok: true,
        roomCode: joined.room.code,
        participantId: joined.participantId,
        sessionToken: joined.sessionToken,
        role: joined.role,
        state: serialized,
      };
      socket.emit('room:joined', result);
      socket.to(joined.room.code).emit('participant:joined', {
        participant: serialized.participants.find((p) => p.id === joined.participantId),
      });
      emitRoomState(joined.room);
      reply(ack, result);
    });

    on('room:join-cancel', (raw, ack) => {
      const v = validate(joinCancelSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });
      const { roomCode, requestId } = v.data;
      const pending = store.getPendingJoin(roomCode, requestId);
      if (pending && pending.socketId !== socket.id) {
        return reply(ack, { ok: false, code: 'UNAUTHORIZED', error: 'This request belongs to another listener.' });
      }
      if (pending) {
        const cancelled = store.cancelJoinRequest(roomCode, requestId);
        if (cancelled) emitRoomState(cancelled.room);
      }
      const alreadyJoined = socket.data.roomCode === roomCode && socket.data.approvedJoinRequestId === requestId;
      reply(ack, { ok: true, alreadyJoined });
    });

    on('room:join-respond', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(joinRespondSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      // N-05: when approving, check the guest socket is still connected
      // BEFORE joining. Approving after the guest dropped used to create a
      // ghost participant (sessionToken never delivered, slot bricked).
      if (v.data.approve) {
        const pending = store.getPendingJoin(ctx.room.code, v.data.requestId);
        if (!pending) {
          return reply(ack, { ok: false, code: 'NOT_FOUND', error: 'Join request not found or expired' });
        }
        const guestSocket = pending.socketId ? io.sockets.sockets.get(pending.socketId) : null;
        if (!guestSocket?.connected) {
          store.cancelJoinRequest(ctx.room.code, v.data.requestId);
          emitRoomState(ctx.room);
          return reply(ack, {
            ok: false,
            code: 'GUEST_DISCONNECTED',
            error: 'Guest disconnected — ask them to rejoin',
          });
        }
        // Bug 13: never yank a socket that has since joined a room —
        // including this one directly (approval toggled off, second tab).
        // Approving would mint a duplicate participant for the same socket
        // and strand the first slot as a connected ghost.
        if (guestSocket.data.roomCode) {
          store.cancelJoinRequest(ctx.room.code, v.data.requestId);
          emitRoomState(ctx.room);
          return reply(ack, {
            ok: false,
            code: 'GUEST_IN_ANOTHER_ROOM',
            error: guestSocket.data.roomCode === ctx.room.code
              ? 'That listener is already in this room.'
              : 'That listener already joined another room.',
          });
        }
      }

      const res = store.respondToJoin(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) {
        if (res.request) {
          io.to(res.request.socketId).emit('room:join-ended', {
            roomCode: ctx.room.code, requestId: res.request.id, error: res.error,
          });
          emitRoomState(ctx.room);
        }
        return reply(ack, { ok: false, code: res.code, error: res.error });
      }

      const guestSocket = res.request?.socketId ? io.sockets.sockets.get(res.request.socketId) : null;

      if (res.approved && res.joined) {
        if (guestSocket) {
          attachCurrent(res.room.code, res.joined.participantId, guestSocket.id);
          bindSocketToRoom(guestSocket, res.room.code, res.joined.participantId);
          guestSocket.data.approvedJoinRequestId = v.data.requestId;
        }
        // Guest sees chat from approval time; host ack keeps full chat.
        const serialized = store.serializeRoom(res.room, res.joined.participantId);
        const result = {
          ok: true,
          roomCode: res.room.code,
          participantId: res.joined.participantId,
          sessionToken: res.joined.sessionToken,
          role: res.joined.role,
          state: serialized,
        };
        if (guestSocket) {
          guestSocket.emit('room:joined', result);
        }
        io.to(res.room.code).emit('participant:joined', {
          participant: serialized.participants.find((p) => p.id === res.joined.participantId),
        });
        emitRoomState(res.room);
        return reply(ack, { ok: true, approved: true, state: store.serializeRoom(res.room, ctx.participant.id) });
      }

      if (guestSocket) {
        guestSocket.emit('room:join-declined', {
          roomCode: res.room.code,
          requestId: v.data.requestId,
          error: 'Host declined your join request',
        });
      }
      emitRoomState(res.room);
      reply(ack, { ok: true, approved: false, state: store.serializeRoom(res.room, ctx.participant.id) });
    });

    on('room:reconnect', (raw, ack) => {
      if (!ipLimiters.reconnect()) return rateLimited(ack, 'reconnect attempts');
      const v = validate(reconnectRoomSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const rec = store.reconnect(v.data);
      if (rec.error) {
        return reply(ack, { ok: false, code: rec.code, error: rec.error });
      }

      attachCurrent(rec.room.code, rec.participantId, socket.id);
      clearDisconnectTimer(rec.room.code, rec.participantId);
      bindSocketToRoom(socket, rec.room.code, rec.participantId);

      const serialized = store.serializeRoom(rec.room, rec.participantId);
      const result = {
        ok: true,
        roomCode: rec.room.code,
        participantId: rec.participantId,
        sessionToken: rec.sessionToken,
        role: rec.role,
        state: serialized,
      };
      socket.emit('room:joined', result);
      emitRoomState(rec.room);
      reply(ack, result);
    });

    on('room:leave', (_raw, ack) => {
      const { roomCode, participantId } = socket.data;
      if (!roomCode || !participantId) return reply(ack, { ok: true });

      if (store.getRoom(roomCode)?.participants.get(participantId)?.socketId !== socket.id) {
        socket.leave(roomCode);
        socket.data.roomCode = socket.data.participantId = null;
        return reply(ack, { ok: true });
      }
      clearDisconnectTimer(roomCode, participantId);
      const res = store.leaveRoom(roomCode, participantId);
      socket.leave(roomCode);
      socket.data.roomCode = null;
      socket.data.participantId = null;

      if (res?.roomClosed) {
        io.to(roomCode).emit('room:closed', { reason: 'Host left the room' });
      } else if (res?.room) {
        io.to(roomCode).emit('participant:left', { participantId });
        if (res.promotedId) {
          io.to(roomCode).emit('host:promoted', {
            participantId: res.promotedId,
            reason: 'The host left. You are now the host.',
          });
        }
        if (res.skipped) io.to(roomCode).emit('playback:state', res.room.playback);
        emitRoomState(res.room);
      }
      reply(ack, { ok: true });
    });

    on('room:close', (_raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      if (ctx.participant.role !== 'host') {
        return reply(ack, { ok: false, code: 'UNAUTHORIZED', error: 'Only the host can close the room' });
      }
      const code = ctx.room.code;
      store.closeRoom(code);
      io.to(code).emit('room:closed', { reason: 'Host ended the session' });
      reply(ack, { ok: true });
    });

    on('room:transfer-host', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(transferHostSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.transferHost(
        ctx.room.code,
        ctx.participant.id,
        v.data.targetParticipantId,
        v.data.commandId,
        v.data.expectedRoomVersion
      );
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });
      if (!res.skipped) emitRoomState(res.room);
      reply(ack, { ok: true, state: store.serializeRoom(res.room, ctx.participant.id), skipped: res.skipped });
    });

    on('room:kick', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(kickParticipantSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.kickParticipant(ctx.room.code, ctx.participant.id, v.data.targetParticipantId, {
        ban: v.data.ban,
        commandId: v.data.commandId,
        expectedRoomVersion: v.data.expectedRoomVersion,
      });
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      if (!res.skipped && res.kicked) {
        clearDisconnectTimer(ctx.room.code, res.kicked.id);
        const kickedSocket = res.kicked.socketId ? io.sockets.sockets.get(res.kicked.socketId) : null;
        if (kickedSocket) {
          kickedSocket.leave(ctx.room.code);
          kickedSocket.data.roomCode = null;
          kickedSocket.data.participantId = null;
          kickedSocket.emit('room:kicked', {
            roomCode: ctx.room.code,
            reason: v.data.ban
              ? 'The host removed you from this room.'
              : 'The host asked you to leave this room.',
          });
        }
        const serialized = store.serializeRoom(res.room, ctx.participant.id);
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        emitRoomState(res.room);
        reply(ack, { ok: true, state: serialized, kicked: { id: res.kicked.id, name: res.kicked.name } });
        return;
      }
      reply(ack, { ok: true, state: store.serializeRoom(res.room, ctx.participant.id), skipped: res.skipped });
    });

    on('room:settings', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(roomSettingsSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.updateSettings(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });
      if (!res.skipped) emitRoomState(res.room);
      reply(ack, { ok: true, state: store.serializeRoom(res.room, ctx.participant.id), skipped: res.skipped });
    });

    // ——— Participant Updates ———
    on('participant:update', async (raw, ack) => {
      let ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(participantUpdateSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      if ((v.data.source === 'spotify' || v.data.source === 'audio') && !env.ENABLE_SPOTIFY) {
        return reply(ack, {
          ok: false,
          code: 'PROVIDER_UNAVAILABLE',
          error: 'Spotify playback is currently disabled pending developer policy authorization.',
        });
      }

      const { accountToken, ...changes } = v.data;
      if (accountToken) {
        const profile = await accounts?.roomProfile(accountToken).catch(() => null);
        if (!profile) return reply(ack, { ok: false, error: 'Couldn’t load your account profile.' });
        const current = requireMembership(ack);
        if (!current) return;
        if (current.room.code !== ctx.room.code || current.participant.id !== ctx.participant.id) {
          return reply(ack, { ok: false, error: 'Your listening room changed.' });
        }
        ctx = current;
        if (Object.keys(changes).length === 0) {
          changes.name = profile.name;
          if (store.availableListenerColors(ctx.room, ctx.participant.id).includes(profile.color)) changes.color = profile.color;
        }
        changes.avatar = profile.avatar;
      }
      const res = store.updateParticipant(ctx.room.code, ctx.participant.id, changes);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      io.to(ctx.room.code).emit('participant:updated', {
        participant: serialized.participants.find((p) => p.id === ctx.participant.id),
      });
      emitRoomState(res.room);
      reply(ack, { ok: true, state: serialized, skipped: res.skipped });
    });

    on('voice:mic-state', (payload, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      if (typeof payload?.on !== 'boolean') return reply(ack, { ok: false, error: 'Invalid microphone state' });
      if (Boolean(ctx.participant.micOn) !== payload.on) {
        ctx.participant.micOn = payload.on;
        broadcastRoomState(ctx.room);
      }
      reply(ack, { ok: true });
    });

    // ——— Player Status & Transport Controls ———
    on('history:identify', (payload) => {
      const ctx = requireMembership();
      const key = payload?.key;
      if (ctx && isHistoryKey(key)) ctx.participant.historyKey = hashHistoryKey(key);
    });

    on('player:ready', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const res = store.updatePlayerStatus(ctx.room.code, ctx.participant.id, {
        ready: raw?.ready !== false,
      });
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });
      emitRoomState(res.room);
      reply(ack, { ok: true });
    });

    on('player:status', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(playerStatusSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.updatePlayerStatus(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      if (res.autoAdvanced) {
        const serialized = store.serializeRoom(res.room, ctx.participant.id);
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        io.to(ctx.room.code).emit('queue:updated', {
          queue: serialized.queue,
          currentQueueItemId: serialized.currentQueueItemId,
        });
      }
      // D9: clients report position ~1/s; a full room:state broadcast
      // per report was the room's hottest traffic. Broadcast at once
      // on a meaningful change (ready/buffering/sleep-yield/advance),
      // otherwise at most once per 5s per participant — peers
      // age-compensate reportedPositionMs, so drift UI stays honest.
      const nowMs = Date.now();
      const lastBroadcast = ctx.participant.statusBroadcastAtMs ?? 0;
      if (res.autoAdvanced || res.changed || nowMs - lastBroadcast >= 5000) {
        ctx.participant.statusBroadcastAtMs = nowMs;
        emitRoomState(res.room);
      }
      reply(ack, { ok: true });
    });

    // N-02: client reports the real duration from player.getDuration() once a
    // track starts playing; the server corrects an unknown (oEmbed) duration.
    on('player:duration', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(playerDurationSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.correctTrackDuration(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (res.changed) {
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        emitRoomState(res.room);
      }
      reply(ack, { ok: true, playback: serialized.playback, state: serialized });
    });

    on('room:transfer-dj', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(transferDjSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });
      const result = store.transferDj(ctx.room.code, ctx.participant.id, v.data);
      if (result.error) return reply(ack, { ok: false, code: result.code, error: result.error });
      emitRoomState(result.room);
      reply(ack, { ok: true, state: store.serializeRoom(result.room, ctx.participant.id) });
    });

    on('room:vote-skip', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(voteSkipSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });
      const result = store.voteSkip(ctx.room.code, ctx.participant.id, v.data.trackVersion);
      if (result.error) return reply(ack, { ok: false, code: result.code, error: result.error });
      const state = store.serializeRoom(result.room, ctx.participant.id);
      if (result.skipped) io.to(ctx.room.code).emit('playback:state', state.playback);
      emitRoomState(result.room);
      reply(ack, { ok: true, state, skipped: result.skipped });
    });

    const stageLimit = createSlidingWindowLimiter(90);
    on('karaoke:update', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      if (!stageLimit()) return rateLimited(ack, 'karaoke updates');
      const v = validate(karaokeSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });
      const previousTrack = ctx.room.playback.trackVersion;
      const result = store.updateKaraoke(ctx.room, ctx.participant, v.data);
      if (result.error) return reply(ack, { ok: false, error: result.error });
      if (!result.skipped) {
        if (previousTrack !== ctx.room.playback.trackVersion) {
          const state = store.serializeRoom(ctx.room, ctx.participant.id);
          io.to(ctx.room.code).emit('playback:state', state.playback);
          io.to(ctx.room.code).emit('queue:updated', { queue: state.queue, currentQueueItemId: state.currentQueueItemId });
        }
        emitRoomState(ctx.room);
      }
      reply(ack, { ok: true, state: store.serializeRoom(ctx.room, ctx.participant.id) });
    });

    on('player:play', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(playerPlaySchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.play(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (!res.skipped) {
        if (res.scheduled) {
          io.to(ctx.room.code).emit('playback:scheduled', serialized.playback);
        } else {
          io.to(ctx.room.code).emit('playback:state', serialized.playback);
        }
        emitRoomState(res.room);
      }
      reply(ack, { ok: true, playback: serialized.playback, skipped: res.skipped });
    });

    on('player:pause', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(playerPauseSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.pause(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (!res.skipped) {
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        emitRoomState(res.room);
      }
      reply(ack, { ok: true, playback: serialized.playback, skipped: res.skipped });
    });

    on('player:seek', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      // N-06/M5: scrubber drags can spam seeks — 60/min per participant
      // (debounced client sends at most ~4/s in a drag; keyboard seeks are
      // one per press). Server-level limiter, survives reconnects (N-12).
      if (!checkParticipantLimit(ctx.participant.id, 'seek', 60)) {
        return rateLimited(ack, 'seeks');
      }
      const v = validate(playerSeekSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.seek(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (!res.skipped) {
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        emitRoomState(res.room);
      }
      reply(ack, { ok: true, playback: serialized.playback, skipped: res.skipped });
    });

    on('player:next', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(playerStepSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });
      const res = store.stepTrack(ctx.room.code, ctx.participant.id, 1, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (!res.skipped) {
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        io.to(ctx.room.code).emit('queue:updated', {
          queue: serialized.queue,
          currentQueueItemId: serialized.currentQueueItemId,
        });
        emitRoomState(res.room);
      }
      reply(ack, { ok: true, state: serialized, skipped: res.skipped });
    });

    on('player:previous', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(playerStepSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });
      const res = store.stepTrack(ctx.room.code, ctx.participant.id, -1, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (!res.skipped) {
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        io.to(ctx.room.code).emit('queue:updated', {
          queue: serialized.queue,
          currentQueueItemId: serialized.currentQueueItemId,
        });
        emitRoomState(res.room);
      }
      reply(ack, { ok: true, state: serialized, skipped: res.skipped });
    });

    // ——— Queue Management ———
    on('queue:add', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(queueAddSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.addToQueue(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (res.addedItem) {
        io.to(ctx.room.code).emit('queue:updated', {
          queue: serialized.queue,
          currentQueueItemId: serialized.currentQueueItemId,
        });
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        emitRoomState(res.room);
      }
      reply(ack, {
        ok: true,
        state: serialized,
        addedItem: res.addedItem,
        skipped: res.skipped,
        ...(res.alreadyInQueue ? { alreadyInQueue: true } : {}),
      });
    });

    on('queue:import', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(queueImportSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });
      const failures = [];
      let added = 0;
      for (const track of v.data.tracks) {
        const result = store.addToQueue(ctx.room.code, ctx.participant.id, { track });
        if (result.addedItem) added++;
        else failures.push({
          title: track.title,
          reason: result.error || 'Already in the queue.',
          code: result.alreadyInQueue ? 'ALREADY_IN_QUEUE' : result.code,
        });
      }
      if (added) emitRoomState(ctx.room);
      // Guest adds off (or DJ-only queue): say so plainly instead of a
      // misleading ok:true with zero added.
      if (!added && failures.length && failures.every((failure) => failure.code === 'UNAUTHORIZED')) {
        return reply(ack, {
          ok: false, code: 'GUEST_QUEUE_DISABLED', added, failures,
          error: 'Guest queue additions are disabled by the host',
        });
      }
      reply(ack, { ok: true, added, failures });
    });

    on('queue:upvote', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(queueUpvoteSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });
      const result = store.upvoteQueueItem(ctx.room.code, ctx.participant.id, v.data);
      if (result.error) return reply(ack, { ok: false, code: result.code, error: result.error });

      if (!result.skipped) emitRoomState(result.room);
      reply(ack, { ok: true, state: store.serializeRoom(result.room, ctx.participant.id), skipped: result.skipped });
    });

    on('queue:remove', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(queueRemoveSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.removeFromQueue(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (!res.skipped) {
        io.to(ctx.room.code).emit('queue:updated', {
          queue: serialized.queue,
          currentQueueItemId: serialized.currentQueueItemId,
        });
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        emitRoomState(res.room);
      }
      reply(ack, { ok: true, state: serialized, skipped: res.skipped });
    });

    on('queue:reorder', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(queueReorderSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.reorderQueue(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (!res.skipped) {
        io.to(ctx.room.code).emit('queue:updated', {
          queue: serialized.queue,
          currentQueueItemId: serialized.currentQueueItemId,
        });
        emitRoomState(res.room);
      }
      reply(ack, { ok: true, state: serialized, skipped: res.skipped });
    });

    on('queue:select', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(queueSelectSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.selectQueueItem(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (!res.skipped) {
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        io.to(ctx.room.code).emit('queue:updated', {
          queue: serialized.queue,
          currentQueueItemId: serialized.currentQueueItemId,
        });
        emitRoomState(res.room);
      }
      reply(ack, { ok: true, state: serialized, skipped: res.skipped });
    });

    // ——— Typing Indicators ———
    on('chat:typing', (_raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      // N-11/M5: typing indicators are rate-limited at 40/min per
      // participant — above the client's once-per-2s (30/min) send rate so
      // normal typing never trips it. Server-level limiter (N-12).
      if (!checkParticipantLimit(ctx.participant.id, 'typing', 40) || !ipLimiters.typing()) {
        return rateLimited(ack, 'typing indicators');
      }
      socket.to(ctx.room.code).emit('chat:typing', {
        participantId: ctx.participant.id,
        participantName: ctx.participant.name,
      });
      reply(ack, { ok: true });
    });

    // ——— Queue Clear ———
    on('queue:clear', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const v = validate(commandSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.clearQueue(ctx.room.code, ctx.participant.id, v.data);
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      const serialized = store.serializeRoom(res.room, ctx.participant.id);
      if (!res.skipped) {
        io.to(ctx.room.code).emit('queue:updated', {
          queue: serialized.queue,
          currentQueueItemId: serialized.currentQueueItemId,
        });
        io.to(ctx.room.code).emit('playback:state', serialized.playback);
        emitRoomState(res.room);
      }
      reply(ack, { ok: true, state: serialized, skipped: res.skipped });
    });

    // ——— Social Features (Chat & Live Reactions) ———
    on('chat:send', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      if (!checkParticipantLimit(ctx.participant.id, 'chat', 30) || !ipLimiters.chat()) {
        return rateLimited(ack, 'chat messages');
      }
      const v = validate(chatSendSchema, raw);
      if (!v.ok) return reply(ack, { ok: false, error: v.error });

      const res = store.addChatMessage(ctx.room.code, ctx.participant.id, v.data.text, v.data.clientMsgId, {
        replyToId: v.data.replyToId,
        mediaId: v.data.mediaId,
      });
      if (res.error) return reply(ack, { ok: false, code: res.code, error: res.error });

      // D3: a retry with the same clientMsgId returns the first
      // message without rebroadcasting or re-running song requests.
      if (!res.deduplicated) io.to(ctx.room.code).emit('chat:message', res.message);
      reply(ack, { ok: true, message: res.message, ...(res.deduplicated && { deduplicated: true }) });
      if (res.deduplicated) return;
      const query = /^(?:!song|\/request)\s+(.+)$/i.exec(res.message.text)?.[1]?.trim().slice(0, 120);
      if (!query || ctx.room.settings.allowSongRequests === false ||
          !checkParticipantLimit(ctx.participant.id, 'songRequest', 1, 60000) ||
          !ipLimiters.songRequest()) return;

      const { message, room } = res;
      const requests = room.songRequests ??= new Map();
      for (const [id, card] of requests) if (card.expiresAt <= Date.now()) requests.delete(id);
      const card = { status: 'searching', requestedByName: message.senderName, expiresAt: Date.now() + 120000 };
      requests.set(message.id, card);
      emitRoomState(room);
      void Promise.resolve().then(() => searchSongRequests(query, 1)).catch(() => null).then((found) => {
        if (store.getRoom(room.code) !== room || requests.get(message.id) !== card || card.expiresAt <= Date.now()) return;
        const track = found?.items?.[0];
        card.status = track?.youtubeId ? 'ready' : 'missing';
        if (card.status === 'ready') card.track = track;
        emitRoomState(room);
      });
    });

    on('chat:request-add', (raw, ack) => {
      const ctx = requireMembership(ack);
      if (!ctx) return;
      const { room, participant } = ctx;
      const request = room.songRequests?.get(raw?.messageId);
      if (room.settings.allowSongRequests === false || request?.status !== 'ready' || request.expiresAt <= Date.now()) {
        return reply(ack, { ok: false, error: 'This song request is no longer available.' });
      }
      // Bug 6: same DJ model as queue control — while a DJ is active only
      // the DJ approves song requests into the queue.
      const canApproveRequest = room.karaoke
        ? participant.role === 'host'
        : room.currentDjId
          ? participant.id === room.currentDjId
          : participant.role === 'host' || room.settings.allowGuestControl;
      if (!canApproveRequest) {
        return reply(ack, { ok: false, error: 'Only the host or DJ can add this request.' });
      }
      const result = store.addToQueue(room.code, participant.id, { track: request.track }, { request });
      if (result.error || result.alreadyInQueue) {
        return reply(ack, { ok: false, error: result.error || 'Already in the queue' });
      }
      request.status = 'added';
      request.addedBy = participant.name;
      emitRoomState(room);
      reply(ack, { ok: true });
    });

    on('room:reaction', (raw) => {
      const ctx = requireMembership();
      if (!ctx) return;
      const v = validate(reactionSendSchema, raw);
      if (!v.ok || !checkParticipantLimit(ctx.participant.id, 'reaction', 1, 1000) || !ipLimiters.reaction()) return;

      socket.to(ctx.room.code).emit('room:reaction', {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        roomCode: ctx.room.code,
        senderId: ctx.participant.id,
        emoji: v.data.emoji,
      });
    });


    // E-01/I-04: send a leave signal when the tab closes. The browser fires
    // `beforeunload`/`pagehide` and Socket.IO may send a close frame.
    // Handling this immediately starts the disconnect grace timer so host
    // vanishing takes exactly the grace period (30s) instead of waiting for
    // socket ping timeouts (~15s) first.
    on('room:tab-close', (_raw, ack) => {
      const { roomCode, participantId } = socket.data;
      if (!roomCode || !participantId) return reply(ack, { ok: true });
      // S2: only the socket currently attached to the participant may
      // disconnect them; a stale duplicate tab closing must not.
      handleDisconnect(roomCode, participantId, true, socket.id);
      reply(ack, { ok: true });
      try {
        socket.disconnect(true);
      } catch {
        // ignore
      }
    });

    // ——— Disconnect ———
    on('disconnect', (reason) => {
      const pendingRooms = store.removePendingSocket(socket.id);
      for (const pendingRoom of pendingRooms) {
        emitRoomState(pendingRoom);
      }

      const { roomCode, participantId } = socket.data;
      if (!roomCode || !participantId) return;

      handleDisconnect(roomCode, participantId, reason !== 'server shutting down', socket.id);
    });
  });
}
