import { API_URL } from './apiClient';

/* Crash reporting for ErrorBoundary.
   Sends render errors to the existing POST /api/error-reports endpoint
   (server/src/services/errorReports.js). Payload limits there:
   description <= 2000, version/platform <= 32, page <= 200,
   errors[] <= 30 with message <= 500, stack <= 1000, path <= 256,
   kind <= 40. Rate limit: 10 reports/hour/IP.
   Never send query strings or hashes: auth callbacks carry tokens there. */

const MAX_REPORTS_PER_SESSION = 5;
const DEDUPE_WINDOW_MS = 60_000;
const sent = new Map(); // fingerprint -> last sent timestamp
let sentCount = 0;

const clip = (value, max) => String(value ?? '').slice(0, max);

/* Route without query/hash so tokens never leave the device. */
export function safeRoute(pathname) {
  const path = String(pathname || '/').split(/[?#]/)[0];
  return clip(path.startsWith('/') ? path : `/${path}`, 200);
}

export function detectPlatform() {
  try {
    const native = globalThis.Capacitor?.getPlatform?.();
    if (native && native !== 'web') return clip(native, 32);
  } catch { /* not native */ }
  if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '')) return 'android-web';
  return 'web';
}

export function buildCrashReport(error, info = {}, context = {}) {
  const message = clip(error?.message || error || 'Unknown render error', 500);
  const stack = clip(
    [info.componentStack, error?.stack].filter(Boolean).join('\n').trim(),
    1000,
  );
  const scope = clip(context.scope || 'app', 40);
  const route = safeRoute(context.route
    ?? (typeof location !== 'undefined' ? location.pathname : '/'));
  const version = clip(context.version || import.meta.env?.VITE_APP_VERSION || '', 32);
  return {
    description: clip(`[crash:${scope}] ${message}`, 2000),
    version,
    platform: clip(context.platform || detectPlatform(), 32),
    page: route,
    errors: [{
      at: new Date(context.now ?? Date.now()).toISOString(),
      kind: clip(`render:${scope}`, 40),
      message,
      stack,
      path: clip(route, 256),
      version,
    }],
  };
}

/* Fire-and-forget: deduped, capped per session, never throws. */
export function reportCrash(error, info = {}, context = {}) {
  try {
    const now = context.now ?? Date.now();
    const payload = buildCrashReport(error, info, { ...context, now });
    const fingerprint = `${payload.errors[0].kind}|${payload.page}|${payload.errors[0].message}`;
    if (sentCount >= MAX_REPORTS_PER_SESSION) return false;
    if (now - (sent.get(fingerprint) ?? -Infinity) < DEDUPE_WINDOW_MS) return false;
    sent.set(fingerprint, now);
    sentCount += 1;
    const fetcher = context.fetcher || globalThis.fetch;
    if (typeof fetcher !== 'function') return false;
    const base = context.apiBase ?? API_URL;
    Promise.resolve(fetcher(`${base}/api/error-reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    })).catch(() => { /* offline / backend down: crash screen still shows */ });
    return true;
  } catch {
    return false;
  }
}

export function resetCrashReportingForTests() {
  sent.clear();
  sentCount = 0;
}
