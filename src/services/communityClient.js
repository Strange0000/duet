import { adoptWarm } from './nextScreen';
import { scopedRead } from './scopedRead';
import { pollSignal, visiblePoll } from './visiblePoll';
import { CommunityScope, remember } from './communityScope';
import { useContext, useEffect, useMemo, useState } from 'react';
import { accountClient, accountsAvailable, mayHaveSession } from './accountClient';
import { API_URL } from './apiClient';

export function useCommunitySession({ deferGuest = false } = {}) {
  const scope = useContext(CommunityScope);
  const [session, setSession] = useState(() => accountsAvailable ? undefined : null);
  useEffect(() => {
    if (scope || !accountsAvailable) return;
    let active = true;
    let subscription;
    function subscribe() {
      if (deferGuest && !mayHaveSession()) {
        setSession(null);
        window.addEventListener('storage', subscribe);
        return;
      }
      window.removeEventListener('storage', subscribe);
      accountClient().then(({ auth }) => {
        if (!active) return;
        subscription = auth.onAuthStateChange((_event, session) => setSession(session)).data.subscription;
      }).catch(() => { if (active) setSession(null); });
    }
    subscribe();
    return () => {
      active = false;
      window.removeEventListener('storage', subscribe);
      subscription?.unsubscribe();
    };
  }, [deferGuest, scope]);
  return scope ? scope.session : session;
}

export const communityPhoto = (id) => API_URL + '/api/community/posts/' + encodeURIComponent(id) + '/photo';

export async function communityRequest(path, token, { method = 'GET', body, signal } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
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
    // Instant screen: last cached copy shows immediately, refresh in background.
    try {
      const cached = JSON.parse(localStorage.getItem('duet-cache-' + path) || 'null');
      return cached ? { path, token, revision: 0, data: cached } : null;
    } catch { return null; }
  });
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
      const signal = pollMs ? pollSignal(controller.signal) : controller.signal;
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
        try { localStorage.setItem('duet-cache-' + path, JSON.stringify(data)); } catch { /* storage full */ }
        setResult({ path, token, revision, data });
      }).catch((error) => {
        if (controller.signal.aborted || version !== changes.version) return;
        const denied = [401, 403, 404].includes(error.status);
        if (denied) cache?.delete(path);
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
        return existing ? { path, token, revision, data: change(existing) } : previous;
      });
    },
  };
}

export async function shareCommunityPath(path) {
  const url = new URL(path, window.location.origin).href;
  if (navigator.share) {
    try { await navigator.share({ url }); return null; } catch (error) { if (error.name === 'AbortError') return null; }
  }
  try { await navigator.clipboard.writeText(url); return ''; } catch { return url; }
}
