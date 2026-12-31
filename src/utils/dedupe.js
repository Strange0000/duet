// R2/F (1.0.34): one row per id. Cache + fetch + socket merges used to
// render the same post/friend/room twice; dedupe at the data layer,
// first occurrence wins so order stays stable (no flicker/reorder).
export function dedupeBy(list, keyOf) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = keyOf(item);
    if (key == null || key === '') { out.push(item); continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export const dedupeById = (list) => dedupeBy(list, (item) => item?.id);
