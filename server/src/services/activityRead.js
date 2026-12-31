// Per-entry activity read state. Activity entries are synthesised from
// follows/likes/comments/invites/dedications/notices, so there is no
// row to stamp readAt on; the profile keeps a bounded list of
// "entryId@entryCreatedAt" keys for entries tapped individually.
// The timestamp matters: ids recur (follow-<handle> after a refollow,
// like-<post>-<handle> after a re-like), and a newer occurrence must
// be unread again. An entry counts as read when a stored key for its
// id is at or after the entry's own createdAt — FCM taps supply the
// push time (just after the entry was created), inbox taps supply the
// exact entry time.
export const ACTIVITY_READ_KEY_LIMIT = 1000;

export function activityReadKey(entryId, createdAt) {
  const at = new Date(createdAt);
  if (typeof entryId !== 'string' || !entryId || entryId.length > 200
      || !Number.isFinite(at.getTime())) return null;
  return `${entryId}@${at.toISOString()}`;
}

function parseReadKey(key) {
  if (typeof key !== 'string') return null;
  const split = key.lastIndexOf('@');
  if (split <= 0) return null;
  const at = Date.parse(key.slice(split + 1));
  if (!Number.isFinite(at)) return null;
  return { entryId: key.slice(0, split), at };
}

/** Map of entryId -> latest read timestamp (ms) from stored keys. */
export function activityReadMap(keys) {
  const map = new Map();
  for (const key of Array.isArray(keys) ? keys : []) {
    const parsed = parseReadKey(key);
    if (!parsed) continue;
    if (parsed.at > (map.get(parsed.entryId) ?? -Infinity)) {
      map.set(parsed.entryId, parsed.at);
    }
  }
  return map;
}

export function isActivityEntryRead(entry, readMap) {
  const readAt = readMap?.get(entry?.id);
  return readAt != null && readAt >= new Date(entry.createdAt).getTime();
}

/** Append one key, deduped and bounded (oldest keys drop first). */
export function appendActivityReadKey(keys, key) {
  const existing = (Array.isArray(keys) ? keys : []).filter((item) => parseReadKey(item));
  if (!key || existing.includes(key)) return existing.slice(-ACTIVITY_READ_KEY_LIMIT);
  return [...existing, key].slice(-ACTIVITY_READ_KEY_LIMIT);
}
