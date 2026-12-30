// Recent searches must never be typing junk ("Dil hi", "Dil hi th",
// "Dil hi tho"...). Only submitted/selected searches are saved, and
// the list is cleaned on every read/write: case-insensitive dedupe,
// entries that are a prefix of a newer/longer entry dropped, cap 8.
export const RECENT_SEARCH_LIMIT = 8;

export function cleanRecentSearches(list, limit = RECENT_SEARCH_LIMIT) {
  const seen = new Set();
  const cleaned = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const query = String(raw || '').trim().replace(/\s+/g, ' ');
    if (query.length < 3 || /^https?:\/\//i.test(query)) continue;
    const key = query.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(query);
  }
  // Drop partial-typing entries: an entry that is a strict prefix of
  // another kept entry (case-insensitive) is junk from typing.
  const kept = cleaned.filter((query) => !cleaned.some((other) => (
    other !== query
    && other.length > query.length
    && other.toLowerCase().startsWith(query.toLowerCase())
  )));
  return kept.slice(0, limit);
}

export function addRecentSearch(list, query, limit = RECENT_SEARCH_LIMIT) {
  const clean = String(query || '').trim().replace(/\s+/g, ' ');
  if (clean.length < 3 || /^https?:\/\//i.test(clean)) {
    return cleanRecentSearches(list, limit);
  }
  return cleanRecentSearches([clean, ...(Array.isArray(list) ? list : [])], limit);
}
