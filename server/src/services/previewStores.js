import { hashHistoryKey, summarizeRecap } from './listeningHistory.js';
import { createScheduledParties, PARTY_JOIN_WINDOW_MS, PARTY_LIST_LIMIT } from './scheduledParties.js';

export function createPreviewHistory() {
  const devices = new Map();
  return {
    async record(session, play) {
      for (const key of new Set(session.deviceKeys)) {
        if (!devices.has(key)) devices.set(key, new Map());
        const sessions = devices.get(key);
        const { id, roomName, startedAt, endedAt, memberNames, memberColors } = session;
        const row = sessions.get(id) || { id, roomName, startedAt, plays: [] };
        Object.assign(row, { endedAt, memberNames, memberColors });
        if (!row.plays.some(item => item.id === play.id)) {
          const { deviceKeys, ...safe } = play;
          row.plays.push({ ...safe, listenerCount: play.listenerCount ?? session.deviceKeys.length });
        }
        sessions.set(id, row);
      }
    },
    async listPage(key, { offset = 0, limit = 50 } = {}) {
      const all = [...(devices.get(hashHistoryKey(key))?.values() ?? [])]
        .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
      const safeLimit = Math.max(1, Math.min(100, Math.floor(limit) || 50));
      const safeOffset = Math.max(0, Math.floor(offset) || 0);
      return {
        sessions: all.slice(safeOffset, safeOffset + safeLimit)
          .map((row) => ({ ...row, plays: row.plays.slice(0, 200) })),
        hasMore: all.length > safeOffset + safeLimit,
        offset: safeOffset,
        limit: safeLimit,
      };
    },
    async list(key, page) {
      return (await this.listPage(key, page)).sessions;
    },
    async clear(key) { devices.delete(hashHistoryKey(key)); },
    async recap(key, start, end) {
      return summarizeRecap((await this.list(key)).map(row => ({
        ...row, plays: row.plays.filter(p => new Date(p.playedAt) >= start && new Date(p.playedAt) < end),
      })));
    },
  };
}

export function createPreviewParties() {
  const rows = new Map();
  const persistence = {
    async createRoom(room, { party }) {
      rows.set(room.code, { room, party, devices: new Set([party.createdBy]), reminders: new Set() });
    },
  };
  const { create } = createScheduledParties({ persistence, config: {} });
  function view(code, key) {
    const row = rows.get(code);
    if (!row) return null;
    const { title, note, startsAt } = row.party;
    const remaining = startsAt.getTime() - Date.now();
    const reminded = Boolean(key && row.reminders.has(hashHistoryKey(key)));
    const expiresAt = row.room.emptySinceMs == null ? null
      : new Date(row.room.emptySinceMs + PARTY_JOIN_WINDOW_MS);
    const expired = Boolean(expiresAt && Date.now() >= expiresAt);
    return { roomId: code, title, note, startsAt, expiresAt, expired,
      joinOpen: remaining <= 0 && !expired, reminded,
      everJoined: row.room.emptySinceMs !== startsAt.getTime(),
      reminder: reminded && Math.abs(remaining) <= 900000
        ? (remaining > 0 ? 'Your listening party starts soon.' : 'Your listening party is starting now.') : null };
  }
  return {
    create, publicKey: null,
    async list(key) {
      const cutoff = Date.now() - PARTY_JOIN_WINDOW_MS;
      return [...rows.keys()].filter(code => rows.get(code).devices.has(hashHistoryKey(key)))
        .map(code => view(code, key))
        .filter(party => !party.expired && party.startsAt.getTime() >= cutoff)
        .sort((a, b) => a.startsAt - b.startsAt)
        .slice(0, PARTY_LIST_LIMIT);
    },
    async byCode(code, key) { return view(code, key); },
    async invite(code, key) { rows.get(code)?.devices.add(hashHistoryKey(key)); },
    async remind(code, key) {
      await this.invite(code, key);
      rows.get(code)?.reminders.add(hashHistoryKey(key));
    },
  };
}
