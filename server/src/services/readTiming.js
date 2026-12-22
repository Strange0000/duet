import { randomUUID } from 'node:crypto';

// Staging only. No request parameters, account identifiers, bodies or tokens.
export function readTiming(req, res, next) {
  if (process.env.DUET_READ_TIMING !== '1' || req.method !== 'GET') return next();
  const route = /^\/api\/community\/inbox\/[^/]+\/?$/.test(req.path) ? 'thread'
    : ({ '/api/community/posts': 'feed', '/api/community/inbox': 'inbox',
      '/api/features': 'features', '/health': 'health' })[req.path];
  if (!route) return next();
  const start = performance.now();
  const id = randomUUID();
  const spans = Object.create(null);
  res.set('X-Duet-Trace', id);
  const send = res.send;
  res.send = function (...args) {
    if (!res.headersSent) {
      spans.app = +(performance.now() - start).toFixed(1);
      res.set('Server-Timing', Object.entries(spans).map(([key, ms]) => key + ';dur=' + ms).join(', '));
    }
    return send.apply(this, args);
  };
  res.once('finish', () => console.info(JSON.stringify({
    event: 'duet-read', id, route, status: res.statusCode, spans,
    finishMs: +(performance.now() - start).toFixed(1),
  })));
  req.readSpans = spans;
  next();
}

export async function timed(req, key, work) {
  if (!req.readSpans) return work();
  const start = performance.now();
  try { return await work(); }
  finally { req.readSpans[key] = +(performance.now() - start).toFixed(1); }
}
