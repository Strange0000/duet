// Shared offset/limit parsing for community list endpoints (M8).
// Defaults preserve each endpoint's historical cap so older clients that
// send no paging params get exactly the page they used to get; the only
// addition is a `hasMore` flag (plus offset/limit echoes) in responses.
const MAX_OFFSET = 10_000;

function parseCount(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

// Returns { offset, limit } or null when a supplied param is invalid.
// `limit` is clamped to maxLimit (never below 1); offset is capped so a
// hostile offset cannot force an unbounded scan window.
export function parsePage(query = {}, defaultLimit, maxLimit = 100) {
  const offset = parseCount(query.offset);
  const limit = parseCount(query.limit);
  if (offset === null || limit === null) return null;
  if (limit !== undefined && limit < 1) return null;
  return {
    offset: Math.min(offset ?? 0, MAX_OFFSET),
    limit: Math.min(limit ?? defaultLimit, maxLimit),
  };
}

// Slice a limit+1 probe row set into the page plus its hasMore flag.
export function pageResult(rows, { offset, limit }) {
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit, offset, limit };
}
