const includeRoomState = {
  members: { orderBy: { joinedAt: 'asc' } },
  queue: { orderBy: { position: 'asc' } },
};

function snapshot(room, positionMs, now) {
  const members = Array.from(room.participants.values(), (member) => ({
    id: member.id,
    displayName: member.name,
    color: member.color ?? null,
    avatar: member.avatar ?? null,
    role: member.role,
    sessionHash: member.sessionHash,
    banKeys: Array.isArray(member.banKeys) ? member.banKeys.slice(0, 8) : [],
    source: member.source,
    joinedAt: new Date(member.joinedAtMs),
  }));
  const queue = room.queue.map((item, position) => ({
    id: item.queueItemId,
    position,
    source: item.track.youtubeId ? 'youtube'
      : item.track.spotifyUri ? 'spotify'
      : item.track.localFixtureId ? 'local' : 'audio',
    trackId: item.track.id,
    title: item.track.title,
    artist: item.track.artist,
    durationSec: item.track.durationSec ?? null,
    thumbnail: item.track.coverImage ?? null,
    addedBy: item.addedBy,
    addedByName: item.addedByName,
    addedByColor: item.addedByColor ?? null,
    addedAt: new Date(item.addedAtMs),
    addedOrder: item.addedOrder,
    votes: [...item.votes],
    trackDetails: JSON.parse(JSON.stringify(item.track)),
  }));

  return {
    members,
    queue,
    room: {
      code: room.code,
      name: room.name,
      hostId: members.find((member) => member.role === 'host')?.id ?? null,
      currentDjId: room.currentDjId,
      settings: { ...room.settings },
      playback: { ...room.playback, anchorPositionMs: positionMs, anchorServerTimeMs: now },
      currentQueueItemId: room.currentQueueItemId,
      roomVersion: room.roomVersion,
      processedCommands: Array.from(room.processedCommands),
      // D2/D11: hashed ban keys + hashed creator key (see schema).
      bannedKeys: Array.from(room.bannedKeys ?? []).slice(0, 500),
      creatorKey: room.creatorKey ?? null,
      chat: room.chat.map((message) => ({ ...message })),
      stats: { ...room.stats },
      lastPlayedTrackVersion: room.lastPlayedTrackVersion,
      createdAt: new Date(room.createdAtMs),
      updatedAt: new Date(room.updatedAtMs),
      emptySince: room.emptySinceMs == null ? null : new Date(room.emptySinceMs),
    },
  };
}

export class RoomPersistence {
  constructor(prisma, { retryBaseMs = 1000, retryMaxMs = 30000 } = {}) {
    this.prisma = prisma;
    this.pending = new Map();
    this.writing = null;
    this.writeFailed = false;
    // D5: failed writes retry on their own with backoff instead of
    // stalling the queue until some unrelated save happened to land.
    this.retryBaseMs = retryBaseMs;
    this.retryMaxMs = retryMaxMs;
    this.retryTimer = null;
    this.failureStreak = 0;
  }

  async isReady(timeoutMs = 3000) {
    let timer;
    try {
      // /ready must answer fast even when Postgres is unreachable; a hung
      // probe would otherwise stall health checks behind the DB timeout.
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Database probe timed out')), timeoutMs); }),
      ]);
      return !this.writeFailed;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async load() {
    await this.prisma.room.deleteMany({
      where: { emptySince: { lte: new Date(Date.now() - 2 * 60 * 60 * 1000) } },
    });
    return this.prisma.room.findMany({ include: includeRoomState });
  }

  async createRoom(room, { party } = {}) {
    const saved = snapshot(room, room.playback.anchorPositionMs, room.createdAtMs);
    // A new room must be durable before its code is sent, but must never wait
    // for unrelated rooms in the background write queue.
    await this.prisma.$transaction(async (transaction) => {
      await transaction.room.create({
        data: {
          ...saved.room,
          members: { create: saved.members },
          ...(saved.queue.length ? { queue: { createMany: { data: saved.queue } } } : {}),
          ...(party ? { scheduledParty: { create: party } } : {}),
        },
      });
    }, { maxWait: 3000, timeout: 8000 });
  }

  save(room, positionMs, now) {
    this.pending.set(room.code, snapshot(room, positionMs, now));
    this.schedule();
  }

  savePlayback(room, positionMs, now) {
    const pending = this.pending.get(room.code);
    // Never replace an uncommitted full snapshot or revive a deleted room.
    if (pending === null) return;
    if (pending?.room) return this.save(room, positionMs, now);
    this.pending.set(room.code, {
      playbackOnly: true,
      roomVersion: room.roomVersion,
      playback: { ...room.playback, anchorPositionMs: positionMs, anchorServerTimeMs: now },
    });
    this.schedule();
  }

  remove(code) {
    this.pending.set(code, null);
    this.schedule();
  }

  schedule() {
    if (this.writing) return;
    void this.flush();
  }

  scheduleRetry() {
    if (this.retryTimer || !this.pending.size) return;
    const delay = Math.min(this.retryMaxMs, this.retryBaseMs * 2 ** Math.min(this.failureStreak - 1, 10));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.schedule();
    }, delay);
    this.retryTimer.unref?.();
  }

  async flush() {
    if (this.writing) return this.writing;
    this.writing = this.writePending();
    try {
      await this.writing;
    } finally {
      this.writing = null;
      // A snapshot that arrived mid-write (or a failed one awaiting
      // its backoff) must not sit unscheduled.
      if (this.pending.size && !this.writeFailed) this.schedule();
    }
  }

  async writePending() {
    let failures = 0;
    // One attempt per pending room per pass: a failing room keeps its
    // snapshot for the retry timer and never blocks other rooms (D5).
    // Rooms saved while this pass runs are picked up in the same pass
    // instead of waiting behind another room's backoff.
    const attempted = new Set();
    for (;;) {
      const next = [...this.pending].find(([code]) => !attempted.has(code));
      if (!next) break;
      const [code, state] = next;
      attempted.add(code);
      try {
        if (state?.playbackOnly) {
          await this.prisma.room.updateMany({
            where: { code, roomVersion: state.roomVersion },
            data: { playback: state.playback },
          });
        } else if (state) {
          const { room, members, queue } = state;
          await this.prisma.$transaction([
            this.prisma.room.upsert({ where: { code }, create: room, update: room }),
            this.prisma.roomMember.deleteMany({ where: { roomId: code } }),
            this.prisma.queueItem.deleteMany({ where: { roomId: code } }),
            this.prisma.roomMember.createMany({ data: members.map((member) => ({ ...member, roomId: code })) }),
            this.prisma.queueItem.createMany({ data: queue.map((item) => ({ ...item, roomId: code })) }),
          ]);
        } else {
          await this.prisma.room.deleteMany({ where: { code } });
        }
        if (this.pending.get(code) === state) this.pending.delete(code);
        // else: a newer snapshot replaced it mid-write; it stays
        // pending and flush() reschedules it after this pass.
      } catch {
        failures += 1;
        // Keep the failed snapshot (unless a newer one replaced it)
        // so the backoff retry writes the latest state, not a loss.
      }
    }
    if (failures) {
      this.failureStreak += 1;
      if (!this.writeFailed) {
        console.error('Duet could not save a room to Postgres. Retrying with backoff.');
      }
      this.writeFailed = true;
      this.scheduleRetry();
    } else {
      this.failureStreak = 0;
      this.writeFailed = false;
    }
  }
}
