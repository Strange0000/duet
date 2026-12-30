// Backend proxy for the JioSaavn catalog API.
//
// Why: every Duet client used to call the third-party catalog deployment
// (saavn.sumit.co — not Sumit's domain) directly. When it rate-limited
// (HTTP 429 / Cloudflare 1027, 2026-12-29) every phone burned its own
// requests against the limit and JioSaavn search/playback broke for all.
// Routing through the Duet backend means:
//  - one shared cache + in-flight dedupe for all clients (far fewer
//    upstream requests for the same song/search),
//  - one 429 circuit breaker: stop calling a rate-limited upstream and
//    answer honestly instead of multiplying retries,
//  - the upstream is swappable server-side via JIOSAAVN_API_URL (point it
//    at a self-hosted catalog later) with no frontend redeploy.
//
// Only the two read routes Duet actually uses are proxied; this is not an
// open proxy. No credentials are involved and the upstream URL is never
// echoed to clients or logs.

export const JIOSAAVN_DEFAULT_UPSTREAM = 'https://saavn.sumit.co/api';

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_COOLDOWN_MS = 60 * 60 * 1000;

export class JiosaavnRateLimitError extends Error {
  constructor(retryAfterMs) {
    super('JioSaavn limit reached. Try YouTube or Audius, or retry in a few minutes.');
    this.name = 'JiosaavnRateLimitError';
    this.code = 'SAAVN_RATE_LIMITED';
    this.retryAfterMs = retryAfterMs;
  }
}

function retryAfterMs(response, now) {
  const header = response.headers?.get?.('retry-after');
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, MAX_COOLDOWN_MS);
  const when = Date.parse(header || '');
  if (Number.isFinite(when)) return Math.max(0, Math.min(when - now, MAX_COOLDOWN_MS));
  return null;
}

// Normalize an incoming proxy path to an allowlisted upstream path, or
// null when the route/params are not something Duet uses. The returned
// string doubles as the cache key, so equivalent searches share an entry.
export function jiosaavnUpstreamPath(pathname, searchParams) {
  if (pathname === '/search/songs') {
    const query = String(searchParams.get('query') || '').trim().replace(/\s+/g, ' ');
    if (!query || query.length > 200) return null;
    const rawLimit = searchParams.get('limit');
    const parsedLimit = rawLimit == null || rawLimit === '' ? NaN : Number(rawLimit);
    const limit = Number.isFinite(parsedLimit) ? Math.min(40, Math.max(1, Math.trunc(parsedLimit))) : 10;
    return `/search/songs?limit=${limit}&query=${encodeURIComponent(query)}`;
  }
  const song = pathname.match(/^\/songs\/([\w-]{1,64})$/);
  if (song) return `/songs/${song[1]}`;
  return null;
}

export function createJiosaavnProxy({
  upstream = process.env.JIOSAAVN_API_URL || JIOSAAVN_DEFAULT_UPSTREAM,
  fetcher = fetch,
  ttlMs = CACHE_TTL_MS,
  maxEntries = MAX_CACHE_ENTRIES,
  timeoutMs = 12000,
  cooldownMs = DEFAULT_COOLDOWN_MS,
  now = Date.now,
} = {}) {
  const base = String(upstream).replace(/\/+$/, '');
  const cache = new Map(); // upstream path -> { at, json }
  const inFlight = new Map(); // upstream path -> Promise<json>
  let blockedUntil = 0;

  async function get(pathname, searchParams) {
    const path = jiosaavnUpstreamPath(pathname, searchParams);
    if (!path) {
      const error = new Error('Unknown JioSaavn route.');
      error.code = 'SAAVN_UNKNOWN_ROUTE';
      throw error;
    }
    const hit = cache.get(path);
    if (hit && now() - hit.at < ttlMs) return hit.json;
    if (hit) cache.delete(path);

    if (now() < blockedUntil) throw new JiosaavnRateLimitError(blockedUntil - now());

    if (!inFlight.has(path)) {
      const request = (async () => {
        let response;
        try {
          response = await fetcher(base + path, {
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch {
          throw new Error('JioSaavn is unavailable. Try again later.');
        }
        if (response.status === 429) {
          const wait = retryAfterMs(response, now()) ?? cooldownMs;
          blockedUntil = now() + wait;
          throw new JiosaavnRateLimitError(wait);
        }
        if (!response.ok) throw new Error('JioSaavn is unavailable. Try again later.');
        let json;
        try {
          json = await response.json();
        } catch {
          throw new Error('JioSaavn is unavailable. Try again later.');
        }
        if (!json || typeof json !== 'object') {
          throw new Error('JioSaavn is unavailable. Try again later.');
        }
        while (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
        cache.set(path, { at: now(), json });
        return json;
      })().finally(() => inFlight.delete(path));
      inFlight.set(path, request);
    }
    return inFlight.get(path);
  }

  // Express handler mounted at /api/jiosaavn. ENABLE_JIOSAAVN=false is the
  // kill switch (same flag that gates room tracks); unset/true serves.
  async function handler(req, res) {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
    if (process.env.ENABLE_JIOSAAVN === 'false') {
      return res.status(503).json({ error: 'JioSaavn is disabled on this server.' });
    }
    try {
      const params = new URL(req.originalUrl || req.url || '/', 'http://duet.local').searchParams;
      const json = await get(req.path, params);
      res.set('Cache-Control', 'public, max-age=60');
      return res.json(json);
    } catch (error) {
      if (error instanceof JiosaavnRateLimitError) {
        res.set('Retry-After', String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))));
        return res.status(429).json({ error: error.message, code: error.code });
      }
      if (error.code === 'SAAVN_UNKNOWN_ROUTE') {
        return res.status(404).json({ error: 'Unknown JioSaavn route.' });
      }
      return res.status(502).json({ error: 'JioSaavn is unavailable. Try again later.' });
    }
  }

  return { get, handler, cacheSize: () => cache.size };
}
