import { adoptWarm } from './nextScreen';
import { scopedRead } from './scopedRead';
import { pollSignal, visiblePoll } from './visiblePoll';
import { CommunityScope, remember } from './communityScope';
import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { accountClient, accountsAvailable, mayHaveSession } from './accountClient';
import { API_URL } from './apiClient';
import { getPublicOrigin } from '../desktop/desktop.js';

// --- Persistent community cache -------------------------------------------
// Keyed by account id (JWT `sub`) so one account's cached feed/inbox/profile
// is never served to another account on the same device, wrapped with a
// timestamp and expired after 10 minutes. Entries are deleted on
// 401/403/404 and purged wholesale on sign-out.
const COMMUNITY_CACHE_TTL_MS = 10 * 60 * 1000;
const COMMUNITY_CACHE_PREFIX = 'duet-cache-';

function userIdFromToken(token) {
  if (!token) return 'guest';
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const sub = JSON.parse(json)?.sub;
    return typeof sub === 'string' && sub ? sub : null;
  } catch { return null; }
}

// Null when a token is present but undecodable: never read/write cache then,
// rather than risk serving another account's copy.
function communityCacheKey(path, token) {
  const userId = userIdFromToken(token);
  return userId ? `${COMMUNITY_CACHE_PREFIX}${userId}:${path}` : null;
}

function readCommunityCache(path, token) {
  const key = communityCacheKey(path, token);
  try {
    // Legacy unkeyed entries (duet-cache-<path>) could belong to any account.
    localStorage.removeItem(COMMUNITY_CACHE_PREFIX + path);
    if (!key) return null;
    const wrapper = JSON.parse(localStorage.getItem(key) || 'null');
    if (!wrapper || typeof wrapper.t !== 'number' || !('data' in wrapper)) return null;
    if (Date.now() - wrapper.t >= COMMUNITY_CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return wrapper.data;
  } catch { return null; }
}

function writeCommunityCache(path, token, data) {
  const key = communityCacheKey(path, token);
  if (!key || data == null) return;
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), data })); } catch { /* storage full */ }
}

function deleteCommunityCache(path, token) {
  const key = communityCacheKey(path, token);
  try {
    localStorage.removeItem(COMMUNITY_CACHE_PREFIX + path);
    if (key) localStorage.removeItem(key);
  } catch { /* storage unavailable */ }
}

export function purgeCommunityCache() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(COMMUNITY_CACHE_PREFIX)) localStorage.removeItem(key);
    }
  } catch { /* storage unavailable */ }
}

let signOutPurgeInstalled = false;
let authPurgeInstalled = false;
function installSignOutPurge() {
  if (typeof window === 'undefined') return;
  if (!signOutPurgeInstalled) {
    signOutPurgeInstalled = true;
    // Another tab signed out: Supabase removes its auth-token entry.
    window.addEventListener('storage', (event) => {
      if (/^sb-.*-auth-token$/.test(event.key || '') && !event.newValue) purgeCommunityCache();
    });
  }
  // This tab signed out. Only load the auth SDK when a session may exist,
  // so guest pages keep deferring it; retried when a token appears.
  if (accountsAvailable && !authPurgeInstalled && mayHaveSession()) {
    authPurgeInstalled = true;
    accountClient()
      .then(({ auth }) => auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT') purgeCommunityCache();
      }))
      .catch(() => {
        authPurgeInstalled = false;
        /* purge still covered by storage/token-change paths */
      });
  }
}

// Session-load failure is kept apart from "signed out" (M9): a hung or
// failed Supabase restore used to leave screens loading forever, then
// masquerade as a guest. The load state lives in a tiny external store so
// screens under CommunityScope (whose session comes from the scope owner)
// can still show a distinct error + retry.
export const SESSION_LOAD_TIMEOUT_MS = 12000;
let sessionLoad = { error: '', retry: null };
const sessionLoadListeners = new Set();
function setSessionLoad(next) {
  if (sessionLoad.error === next.error && sessionLoad.retry === next.retry) return;
  sessionLoad = next;
  for (const listener of sessionLoadListeners) listener();
}
export function useCommunitySessionLoad() {
  return useSyncExternalStore(
    (listener) => { sessionLoadListeners.add(listener); return () => sessionLoadListeners.delete(listener); },
    () => sessionLoad,
    () => sessionLoad,
  );
}

export function useCommunitySession({ deferGuest = false } = {}) {
  const scope = useContext(CommunityScope);
  const [session, setSession] = useState(() => accountsAvailable ? undefined : null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { installSignOutPurge(); }, []);
  useEffect(() => {
    if (scope || !accountsAvailable) return;
    let active = true;
    let subscription;
    let settled = false;
    let timer;
    function succeed(next) {
      if (!active) return;
      settled = true;
      clearTimeout(timer);
      setSessionLoad({ error: '', retry: null });
      setSession(next);
    }
    function fail(message) {
      if (!active || settled) return;
      settled = true;
      clearTimeout(timer);
      // Resolve as no-session so nothing loads forever, but keep the
      // failure visible (and retryable) instead of posing as signed out.
      // A late auth callback still lands via succeed() and clears this.
      setSession(null);
      setSessionLoad({
        error: message,
        retry: () => {
          if (!active) return;
          setSessionLoad({ error: '', retry: null });
          setSession(undefined);
          setAttempt((value) => value + 1);
        },
      });
    }
    let watching = false;
    let started = false;
    let watchTimer;
    function stopWatching() {
      if (!watching) return;
      watching = false;
      clearInterval(watchTimer);
      window.removeEventListener('storage', subscribe);
      window.removeEventListener('focus', subscribe);
      document.removeEventListener('visibilitychange', subscribe);
    }
    function subscribe() {
      if (!active || started) return;
      if (deferGuest && !mayHaveSession()) {
        if (watching) return;
        watching = true;
        settled = true;
        setSessionLoad({ error: '', retry: null });
        setSession(null);
        // Same-tab sign-in (Android first screen, email form, deep-link
        // callback) writes the Supabase token to localStorage without a
        // `storage` event in this tab, so the deferred owner (StudioActivity,
        // which feeds Inbox its session through CommunityScope) used to stay
        // signed-out forever and Inbox showed "Sign in to open messages"
        // right after signing in. Poll the cheap storage hint and re-check
        // on focus/visibility until a session may exist, then subscribe.
        window.addEventListener('storage', subscribe);
        window.addEventListener('focus', subscribe);
        document.addEventListener('visibilitychange', subscribe);
        watchTimer = setInterval(subscribe, 1000);
        return;
      }
      started = true;
      stopWatching();
      settled = false;
      clearTimeout(timer);
      timer = setTimeout(
        () => fail('Loading your account took too long. Check your connection and try again.'),
        SESSION_LOAD_TIMEOUT_MS,
      );
      accountClient().then(({ auth }) => {
        if (!active) return;
        subscription?.unsubscribe();
        subscription = auth.onAuthStateChange((_event, next) => succeed(next)).data.subscription;
      }).catch(() => fail('Sign-in is unavailable right now. Check your connection and try again.'));
    }
    subscribe();
    return () => {
      active = false;
      clearTimeout(timer);
      stopWatching();
      subscription?.unsubscribe();
    };
  }, [deferGuest, scope, attempt]);
  return scope ? scope.session : session;
}

export const communityPhoto = (id) => API_URL + '/api/community/posts/' + encodeURIComponent(id) + '/photo';

export async function communityRequest(path, token, { method = 'GET', body, signal, clientKey } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (clientKey) headers['Idempotency-Key'] = clientKey;
  const upload = body instanceof FormData;
  if (body && !upload) headers['Content-Type'] = 'application/json';
  const response = await fetch(API_URL + '/api/community' + path, { method, headers, signal,
    body: upload ? body : body && JSON.stringify(body),
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'Community is unavailable right now. Try again.'), { status: response.status });
  return data;
}

export function useCommunityData(path, token, { pollMs, change } = {}) {
  const scope = useContext(CommunityScope);
  const cache = scope?.session?.access_token === token ? scope?.cache : null;
  const [result, setResult] = useState(() => {
    // Instant screen: this account's fresh (<10min) cached copy shows
    // immediately, refresh in background. Never another account's copy.
    const cached = path ? readCommunityCache(path, token) : null;
    return cached != null ? { path, token, revision: 0, data: cached } : null;
  });
  useEffect(() => { installSignOutPurge(); }, [token]);
  // Token dropped (sign-out in this tab): purge so nothing account-scoped
  // remains for the next account/guest session.
  const previousToken = useMemo(() => ({ value: token }), []);
  useEffect(() => {
    if (previousToken.value && !token) purgeCommunityCache();
    previousToken.value = token;
  }, [token, previousToken]);
  const [revision, setRevision] = useState(0);
  const latest = useMemo(() => ({ active: true }), [path, token]);
  useEffect(() => { latest.active = true; return () => { latest.active = false; }; }, [latest]);
  const changes = useMemo(() => ({ version: 0 }), [path, token, revision]);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let first = true;
    function load() {
      const version = changes.version;
      const signal = pollSignal(controller.signal);
      const share = !revision && !change && /^\/(me$|posts\?feed=|inbox(?:$|\/))/.test(path);
      const pending = first && !revision && adoptWarm(cache, path);
      first = false;
      const fetchNow = () => scopedRead(share ? cache : null, path, signal,
        sharedSignal => communityRequest(path, token, { signal: sharedSignal }));
      // Failed or cancelled speculation must never strand the visible screen.
      const read = pending ? pending.then(data => {
        if (controller.signal.aborted) return;
        return data ?? fetchNow();
      }) : fetchNow();
      return read.then((data) => {
        if (controller.signal.aborted || version !== changes.version) return;
        remember(cache, path, data);
        writeCommunityCache(path, token, data);
        // Poll equality gate: identical payloads keep the previous object,
        // so lists never flicker/reorder on a no-change poll.
        setResult((previous) => {
          if (previous?.path === path && previous?.token === token
            && JSON.stringify(previous.data) === JSON.stringify(data)) return previous;
          return { path, token, revision, data };
        });
      }).catch((error) => {
        if (controller.signal.aborted || version !== changes.version) return;
        const denied = [401, 403, 404].includes(error.status);
        if (denied) { cache?.delete(path); deleteCommunityCache(path, token); }
        setResult((current) =>
          !denied && pollMs && current?.data && current.path === path && current.token === token && current.revision === revision
            ? current : { path, token, revision, error: error.message });
      });
    }
    const stop = pollMs ? visiblePoll(load, pollMs) : null;
    if (!pollMs) load();
    return () => {
      controller.abort();
      stop?.();
    };
  }, [path, token, revision, pollMs, changes, cache, change]);
  // Revalidate immediately on return, but paint the previous result during the request.
  const cached = cache?.get(path);
  const same = result?.path === path && result?.token === token;
  const current = same && (result.revision === revision || result.data) ? result :
    cached && Date.now() - cached.time < (path === '/inbox' ? 60000 : 20000) ? cached : null;
  useEffect(() => {
    if (same && result?.data) remember(cache, path, result.data);
  }, [cache, same, path, result]);
  return {
    data: current?.data, error: current?.error,
    refresh: () => setRevision((value) => value + 1),
    update(change) {
      if (!latest.active) return;
      // An earlier poll may still contain the pre-edit conversation.
      if (current?.data) changes.version++;
      setResult(previous => {
        const existing = previous?.path === path && previous.token === token ? previous.data : current?.data;
        if (!existing) return previous;
        const data = change(existing);
        writeCommunityCache(path, token, data);
        return { path, token, revision, data };
      });
    },
  };
}

export async function shareCommunityPath(path) {
  // Android/desktop shells have no shareable origin (https://localhost in
  // the WebView): always share the public website link there.
  const url = new URL(path, getPublicOrigin()).href;
  // Android app: native chooser (Messages/Instagram/Facebook/WhatsApp…)
  try {
    if (window.DuetNative?.shareText) { window.DuetNative.shareText('Duet', 'Listen together on Duet', url); return null; }
  } catch { /* fall through */ }
  if (navigator.share) {
    try { await navigator.share({ url }); return null; } catch (error) { if (error.name === 'AbortError') return null; }
  }
  try { await navigator.clipboard.writeText(url); return ''; } catch { return url; }
}
