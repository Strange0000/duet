// Single entry point for the JioSaavn catalog API.
//
// Why: saavn.sumit.co is a small self-hosted deployment. On 2026-12-29 it
// returned HTTP 429 (Cloudflare error 1027) for every request, which broke
// JioSaavn search and playback in Duet. Four modules each hardcoded the
// endpoint and fetched independently, multiplying quota use and ignoring
// VITE_JIOSAAVN_API_URL. This client fixes that:
//  - one configurable base URL for every caller,
//  - in-flight dedupe + a short response cache (fewer upstream requests),
//  - a circuit breaker on 429: stop calling a rate-limited API (retries only
//    burn more quota) and surface a clear, actionable error instead.

export const SAAVN_DEFAULT_API = 'https://saavn.sumit.co/api';

export function saavnApiBase() {
  const configured = import.meta.env?.VITE_JIOSAAVN_API_URL?.replace(/\/+$/, '');
  return configured || SAAVN_DEFAULT_API;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 60;
const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000;

const cache = new Map(); // url -> { at, json }
const inFlight = new Map(); // url -> Promise<json>
const blockedUntil = new Map(); // base -> timestamp

export class SaavnRateLimitError extends Error {
  constructor(retryAfterMs) {
    super('JioSaavn limit reached. Try YouTube or Audius, or retry in a few minutes.');
    this.name = 'SaavnRateLimitError';
    this.code = 'SAAVN_RATE_LIMITED';
    this.retryAfterMs = retryAfterMs;
  }
}

function retryAfterMs(response) {
  const header = response.headers?.get?.('retry-after');
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 60 * 60 * 1000);
  const when = Date.parse(header || '');
  if (Number.isFinite(when)) return Math.max(0, Math.min(when - Date.now(), 60 * 60 * 1000));
  return DEFAULT_COOLDOWN_MS;
}

/**
 * GET JSON from the catalog. `path` starts with '/'. Throws
 * SaavnRateLimitError on (or during cooldown after) an upstream 429.
 * A caller signal aborts only that caller's wait, not the shared request.
 */
export async function fetchSaavnJson(path, { base = saavnApiBase(), signal } = {}) {
  const url = base + path;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.json;

  const blocked = blockedUntil.get(base) || 0;
  if (Date.now() < blocked) throw new SaavnRateLimitError(blocked - Date.now());

  if (!inFlight.has(url)) {
    const request = (async () => {
      const response = await fetch(url, {
        credentials: 'omit',
        signal: AbortSignal.timeout(12000),
      });
      if (response.status === 429) {
        const wait = retryAfterMs(response);
        blockedUntil.set(base, Date.now() + wait);
        throw new SaavnRateLimitError(wait);
      }
      if (!response.ok) throw new Error('JioSaavn is unavailable. Try again later.');
      const json = await response.json();
      if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
      cache.set(url, { at: Date.now(), json });
      return json;
    })().finally(() => inFlight.delete(url));
    inFlight.set(url, request);
  }

  const shared = inFlight.get(url);
  if (!signal) return shared;
  return Promise.race([
    shared,
    new Promise((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  ]);
}

// Test hook: module state must not leak between test cases.
export function resetSaavnApiState() {
  cache.clear();
  inFlight.clear();
  blockedUntil.clear();
}
