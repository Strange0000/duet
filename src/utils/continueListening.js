// Continue listening (improvement 7): recent rooms + recent songs on
// the home/lobby, from real data only —
//   * rooms this device was actually in (recorded while in the room),
//   * listening-history sessions recorded by the server for this device,
//   * songs this device actually added/played (duet-recent-songs).
// Nothing here invents a room or a song; with no data the UI shows an
// honest empty state.

import { trackIdentity } from './savedPlaylists';

export const RECENT_ROOMS_KEY = 'duet-recent-rooms-v1';
export const RECENT_SONGS_KEY = 'duet-recent-songs';
export const MAX_RECENT_ROOMS = 5;

const ROOM_CODE = /^[A-Z2-9]{6}$/;

export function normalizeRecentRoom(raw) {
  const code = String(raw?.code ?? raw?.roomCode ?? '').trim().toUpperCase();
  if (!ROOM_CODE.test(code)) return null;
  const at = Number(raw?.at ?? (raw?.startedAt ? Date.parse(raw.startedAt) : NaN));
  return {
    code,
    name: String(raw?.name ?? raw?.roomName ?? '').trim().slice(0, 60) || null,
    trackTitle: String(raw?.trackTitle ?? '').trim().slice(0, 200) || null,
    trackArtist: String(raw?.trackArtist ?? '').trim().slice(0, 200) || null,
    coverImage: raw?.coverImage ? String(raw.coverImage).slice(0, 500) : null,
    people: Array.isArray(raw?.people)
      ? raw.people.map((name) => String(name).trim()).filter(Boolean).slice(0, 6)
      : [],
    at: Number.isFinite(at) ? at : 0,
  };
}

export function readRecentRooms(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(RECENT_ROOMS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    return parsed.map(normalizeRecentRoom).filter((room) => {
      if (!room || seen.has(room.code)) return false;
      seen.add(room.code);
      return true;
    }).sort((a, b) => b.at - a.at).slice(0, MAX_RECENT_ROOMS);
  } catch {
    return [];
  }
}

/** Record (or refresh) a room this device is in, newest first. */
export function recordRecentRoom(entry, storage = globalThis.localStorage) {
  const room = normalizeRecentRoom({ ...entry, at: entry?.at ?? Date.now() });
  if (!room) return readRecentRooms(storage);
  const next = [room, ...readRecentRooms(storage).filter((existing) => existing.code !== room.code)]
    .slice(0, MAX_RECENT_ROOMS);
  try { storage?.setItem(RECENT_ROOMS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  return next;
}

/** History sessions -> recent rooms (server now returns the room code). */
export function roomsFromHistory(sessions) {
  return (sessions ?? []).map((session) => {
    const lastPlay = [...(session.plays ?? [])].at(-1);
    return normalizeRecentRoom({
      code: session.roomCode,
      name: session.roomName,
      trackTitle: lastPlay?.title,
      trackArtist: lastPlay?.artist,
      coverImage: lastPlay?.track?.coverImage,
      people: session.memberNames,
      at: session.endedAt ? Date.parse(session.endedAt) : Date.parse(session.startedAt),
    });
  }).filter(Boolean);
}

/**
 * Merge every real recent-room source, newest first, one entry per
 * code. `lastRoomCode` (the room open right now / most recent) is kept
 * even before history knows about it.
 */
export function mergeRecentRooms({ local = [], history = [], lastRoomCode = '' } = {}) {
  const byCode = new Map();
  const consider = (raw) => {
    const room = normalizeRecentRoom(raw);
    if (!room) return;
    const existing = byCode.get(room.code);
    if (!existing) { byCode.set(room.code, room); return; }
    // Keep the newest timestamp and fill gaps from the richer record.
    byCode.set(room.code, {
      ...existing,
      name: existing.name || room.name,
      trackTitle: existing.trackTitle || room.trackTitle,
      trackArtist: existing.trackArtist || room.trackArtist,
      coverImage: existing.coverImage || room.coverImage,
      people: existing.people.length ? existing.people : room.people,
      at: Math.max(existing.at, room.at),
    });
  };
  local.forEach(consider);
  history.forEach(consider);
  const last = normalizeRecentRoom({ code: lastRoomCode, at: Date.now() });
  if (last && !byCode.has(last.code)) byCode.set(last.code, last);
  return [...byCode.values()].sort((a, b) => b.at - a.at).slice(0, MAX_RECENT_ROOMS);
}

export function readRecentSongs(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(RECENT_SONGS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((track) => track?.title) : [];
  } catch {
    return [];
  }
}

/** Recent songs from history plays, newest first. */
export function songsFromHistory(sessions) {
  const plays = (sessions ?? []).flatMap((session) => session.plays ?? [])
    .filter((play) => play?.track?.title)
    .sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt));
  return plays.map((play) => play.track);
}

/** Local recents first (freshest on this device), then history plays. */
export function mergeRecentSongs(local = [], history = [], limit = 6) {
  const seen = new Set();
  const songs = [];
  for (const track of [...local, ...history]) {
    if (!track?.title) continue;
    const identity = trackIdentity(track) || `${track.title}|${track.artist ?? ''}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    songs.push(track);
    if (songs.length >= limit) break;
  }
  return songs;
}

export function relativeTime(at, now = Date.now()) {
  if (!at) return '';
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
