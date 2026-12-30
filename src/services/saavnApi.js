// Single entry point for the JioSaavn catalog API.
//
// Clients talk to the Duet backend proxy (/api/jiosaavn on the Render
// backend), never to the third-party catalog deployment directly — that
// host is not Sumit's domain and rate-limited every client at once
// (HTTP 429 / Cloudflare 1027, 2026-12-29). The backend shares one
// cache/dedupe/429-breaker across all clients and can swap upstream via
// its JIOSAAVN_API_URL env with no frontend redeploy. This client keeps
// its own short cache/dedupe/breaker on top so repeat searches in one
// tab still cost nothing. VITE_JIOSAAVN_API_URL remains an explicit
// override for pointing a build at a different catalog base.

import { API_URL } from './apiClient.js';

export const SAAVN_PROXY_PATH = '/api/jiosaavn';

// Pure resolution, exported for tests: explicit override wins, otherwise
// the backend proxy under VITE_API_URL (relative when same-origin).
export function resolveSaavnApiBase({ override, apiUrl } = {}) {
  const configured = override?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  const backend = apiUrl?.trim().replace(/\/+$/, '');
  return (backend || '') + SAAVN_PROXY_PATH;
}

export function saavnApiBase() {
  return resolveSaavnApiBase({
    override: import.meta.env?.VITE_JIOSAAVN_API_URL,
    apiUrl: API_URL,
  });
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
