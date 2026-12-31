// 1.0.23 edge-case hardening (Android + web, same behaviour):
// - Slow network: API fetches time out instead of hanging forever.
// - Double-tap spam / offline retry: identical in-flight mutations are
//   deduped, so a DM/post/comment sent twice by a double tap (or a retry
//   while the first attempt is still in flight) reaches the server once.
// - Airplane mode: mutations fail fast with a clear offline error instead
//   of queueing silently and landing later as a surprise duplicate.
// - Keyboard: visualViewport height is published as --duet-kb-height so
//   composers stay above the keyboard (see android1023.css).
// - Battery saver / background: a `duet-hidden` class pauses CSS
//   animation while the app is backgrounded/locked.
// Batch D (D4): Render cold starts take 30-60s, so the old 25s
// mutation timeout fired while the server was still waking up — the
// user retried and the (landed) first attempt duplicated. Mutations
// now wait out a cold start; DM/post/comment/playlist/room-chat
// retries also carry an idempotency key (services/idempotency.js),
// so even a retry after this timeout cannot duplicate.
export const MUTATION_TIMEOUT_MS = 75000;
export const READ_TIMEOUT_MS = 45000;

export function isMutation(method) {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method || 'GET').toUpperCase());
}

export function dedupeKey(url, method, body) {
  if (!isMutation(method) || typeof body !== 'string') return null;
  return `${String(method).toUpperCase()} ${url} ${body}`;
}

let installed = false;
export function initEdgeCases(win = globalThis.window) {
  if (installed || !win?.document) return () => {};
  installed = true;
  const doc = win.document;
  const root = doc.documentElement;

  // --- fetch hardening -------------------------------------------------
  const originalFetch = win.fetch?.bind(win);
  const inFlight = new Map();
  if (originalFetch) {
    win.fetch = (input, init = {}) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      const method = init.method || input?.method || 'GET';
      const isApi = /\/api\//.test(url);
      const upload = typeof FormData !== 'undefined' && init.body instanceof FormData;
      if (!isApi || upload) return originalFetch(input, init);
      if (isMutation(method) && win.navigator && win.navigator.onLine === false) {
        return Promise.reject(Object.assign(
          new Error("You're offline — reconnect and try again. Nothing was sent."),
          { code: 'OFFLINE' },
        ));
      }
      const key = dedupeKey(url, method, init.body);
      if (key && inFlight.has(key)) {
        return inFlight.get(key).then((res) => res.clone());
      }
      let signal = init.signal;
      try {
        const timeout = AbortSignal.timeout(isMutation(method) ? MUTATION_TIMEOUT_MS : READ_TIMEOUT_MS);
        signal = signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout;
      } catch { /* older WebView: keep caller signal */ }
      const pending = originalFetch(input, { ...init, signal }).catch((error) => {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
          // Caller aborts stay aborts; our timeout becomes a clear error.
          if (init.signal?.aborted) throw error;
          throw Object.assign(
            new Error(isMutation(method)
              ? 'Duet took too long to answer — it may have been waking up. Trying again is safe; it will not send twice.'
              : 'Connection is too slow — check your network and try again.'),
            { code: 'TIMEOUT' },
          );
        }
        throw error;
      });
      if (key) {
        inFlight.set(key, pending);
        pending.then(
          () => inFlight.delete(key),
          () => inFlight.delete(key),
        );
        return pending.then((res) => res.clone());
      }
      return pending;
    };
  }

  // --- keyboard height ---------------------------------------------------
  const viewport = win.visualViewport;
  const syncKeyboard = () => {
    if (!viewport) return;
    const kb = Math.max(0, win.innerHeight - viewport.height - viewport.offsetTop);
    root.style.setProperty('--duet-kb-height', `${Math.round(kb)}px`);
    root.classList.toggle('duet-keyboard-open', kb > 80);
  };
  viewport?.addEventListener?.('resize', syncKeyboard);
  viewport?.addEventListener?.('scroll', syncKeyboard);
  syncKeyboard();

  // --- online / hidden state ---------------------------------------------
  const syncOnline = () => root.classList.toggle('duet-offline', win.navigator?.onLine === false);
  const syncHidden = () => root.classList.toggle('duet-hidden', Boolean(doc.hidden));
  win.addEventListener?.('online', syncOnline);
  win.addEventListener?.('offline', syncOnline);
  doc.addEventListener?.('visibilitychange', syncHidden);
  syncOnline();
  syncHidden();

  // --- double-submit guard -------------------------------------------------
  // A second submit of the same form within 1.5s is a double tap, not a
  // new intent. React handlers still run for the first submit.
  const lastSubmit = new WeakMap();
  const onSubmit = (event) => {
    const now = Date.now();
    const previous = lastSubmit.get(event.target) || 0;
    if (now - previous < 1500) {
      event.preventDefault();
      event.stopImmediatePropagation?.();
      return;
    }
    lastSubmit.set(event.target, now);
  };
  doc.addEventListener?.('submit', onSubmit, true);

  return () => {
    viewport?.removeEventListener?.('resize', syncKeyboard);
    viewport?.removeEventListener?.('scroll', syncKeyboard);
    win.removeEventListener?.('online', syncOnline);
    win.removeEventListener?.('offline', syncOnline);
    doc.removeEventListener?.('visibilitychange', syncHidden);
    doc.removeEventListener?.('submit', onSubmit, true);
    if (originalFetch) win.fetch = originalFetch;
    installed = false;
  };
}
