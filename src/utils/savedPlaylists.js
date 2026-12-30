// Saved queue playlists (improvement 6).
//
// A saved playlist is a named, ordered list of queue tracks that can be
// added to a later room in one tap. Signed-in listeners keep them on
// their account (see /api/account/playlists); guests — and signed-in
// listeners whose account save failed — keep them in localStorage on
// this device. Both shapes are normalised here so the room UI treats
// them identically.
//
// Only tracks that can actually be re-added to a *different* room are
// saved: uploads belong to the room they were uploaded to and local
// fixtures belong to the demo, so both are excluded (and counted, so
// the UI can say so honestly instead of silently dropping songs).

export const SAVED_PLAYLISTS_KEY = 'duet-saved-playlists-v1';
export const MAX_SAVED_PLAYLISTS = 50;
export const MAX_PLAYLIST_TRACKS = 100;
// queue:import batches stay well under the socket buffer limit.
export const PLAYLIST_ADD_BATCH = 25;

const PLAYABLE_IDS = ['youtubeId', 'saavnId', 'audiusId', 'spotifyUri'];

/** Identity used for dedupe — mirrors the server's isSameQueuedTrack. */
export function trackIdentity(track) {
  if (!track) return null;
  for (const field of [...PLAYABLE_IDS, 'uploadId', 'localFixtureId']) {
    if (track[field]) return `${field}:${track[field]}`;
  }
  return track.id ? `id:${track.id}` : null;
}

export function isReusableTrack(track) {
  return Boolean(track?.title && track?.artist
    && PLAYABLE_IDS.some((field) => track[field])
    && !track.uploadId && !track.localFixtureId);
}

/**
 * Strip a queue track down to what a later room needs to re-add it.
 * Dedications, requesters, Auto-DJ flags and votes are room-local and
 * never travel with the playlist. Returns null for tracks that cannot
 * be reused in another room.
 */
export function playlistTrack(track) {
  if (!isReusableTrack(track)) return null;
  const clean = {
    id: String(track.id || trackIdentity(track)).slice(0, 128),
    title: String(track.title).trim().slice(0, 200),
    artist: String(track.artist).trim().slice(0, 200),
    album: String(track.album || 'Single').trim().slice(0, 200) || 'Single',
    durationSec: track.durationSec > 0 ? Math.min(track.durationSec, 43200) : null,
  };
  if (track.coverImage) clean.coverImage = String(track.coverImage).slice(0, 500);
  if (track.coverGradient) clean.coverGradient = String(track.coverGradient).slice(0, 120);
  // Keep exactly one playable id — the first in dedupe priority order.
  // The account API rejects tracks carrying several, and a second id
  // adds nothing when re-adding: the room plays from the one id.
  const playableField = PLAYABLE_IDS.find((field) => track[field]);
  clean[playableField] = String(track[playableField]).slice(0, 64);
  if (track.sourceAttribution) clean.sourceAttribution = String(track.sourceAttribution).slice(0, 120);
  if (track.attributionUrl) clean.attributionUrl = String(track.attributionUrl).slice(0, 500);
  return clean;
}

/**
 * Build the savable track list from a room queue (queue items or bare
 * tracks), deduped in queue order. `skipped` counts songs that cannot
 * be reused elsewhere (uploads, demo fixtures, duplicates beyond the
 * first, and anything past the playlist size cap).
 */
export function tracksFromQueue(queue) {
  const seen = new Set();
  const tracks = [];
  let skipped = 0;
  for (const item of queue ?? []) {
    const track = playlistTrack(item?.track ?? item);
    if (!track) { skipped += 1; continue; }
    const identity = trackIdentity(track);
    if (seen.has(identity) || tracks.length >= MAX_PLAYLIST_TRACKS) { skipped += 1; continue; }
    seen.add(identity);
    tracks.push(track);
  }
  return { tracks, skipped };
}

export function normalizePlaylist(raw, source = 'local') {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name ?? '').trim().slice(0, 60);
  const { tracks } = tracksFromQueue(raw.tracks ?? []);
  if (!name || !tracks.length) return null;
  return {
    id: String(raw.id || `local-${raw.createdAt ?? name}`),
    name,
    tracks,
    source: raw.source === 'account' ? 'account' : source,
    createdAt: raw.createdAt ?? null,
    updatedAt: raw.updatedAt ?? raw.createdAt ?? null,
  };
}

export function readLocalPlaylists(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(SAVED_PLAYLISTS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.map((entry) => normalizePlaylist(entry, 'local')).filter(Boolean)
      .slice(0, MAX_SAVED_PLAYLISTS);
  } catch {
    return [];
  }
}

export function writeLocalPlaylists(playlists, storage = globalThis.localStorage) {
  const local = (playlists ?? []).filter((playlist) => playlist.source !== 'account')
    .slice(0, MAX_SAVED_PLAYLISTS);
  try {
    storage?.setItem(SAVED_PLAYLISTS_KEY, JSON.stringify(local));
    return true;
  } catch {
    return false;
  }
}

export function makeLocalPlaylist(name, tracks, now = Date.now()) {
  return normalizePlaylist({
    id: `local-${now}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    tracks,
    createdAt: new Date(now).toISOString(),
  }, 'local');
}

/** Account playlists first (they follow the listener), then local ones. */
export function mergePlaylists(account, local) {
  const seen = new Set();
  const merged = [];
  for (const playlist of [...(account ?? []), ...(local ?? [])]) {
    const normalized = normalizePlaylist(playlist, playlist?.source);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    merged.push(normalized);
  }
  return merged.slice(0, MAX_SAVED_PLAYLISTS);
}

/**
 * The tracks from `playlist` that are not already in `queue`, in
 * playlist order. The server dedupes again on add, so a race with
 * another listener adding the same song still cannot double-add.
 */
export function tracksToAdd(playlist, queue) {
  const inQueue = new Set((queue ?? []).map((item) => trackIdentity(item?.track ?? item)).filter(Boolean));
  return (playlist?.tracks ?? []).filter((track) => !inQueue.has(trackIdentity(track)));
}

export function defaultPlaylistName(roomCode, date = new Date()) {
  const day = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return roomCode && roomCode !== '------' ? `Room ${roomCode} · ${day}` : `My queue · ${day}`;
}
