import { pollSignal, visiblePoll } from './visiblePoll';
import { useEffect, useMemo, useState } from 'react';
import { accountClient, accountsAvailable, mayHaveSession } from './accountClient';
import { API_URL } from './apiClient';

export function useCommunitySession({ deferGuest = false } = {}) {
  const [session, setSession] = useState(() => accountsAvailable ? undefined : null);
  useEffect(() => {
    if (!accountsAvailable) return;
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
  }, [deferGuest]);
  return session;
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
  if (!response.ok) throw new Error(data.error || 'Community is unavailable right now. Try again.');
  return data;
}

export function useCommunityData(path, token, { pollMs } = {}) {
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  const changes = useMemo(() => ({ version: 0 }), [path, token, revision]);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    function load() {
      const version = changes.version;
      return communityRequest(path, token, { signal: pollMs ? pollSignal(controller.signal) : controller.signal }).then((data) => {
        if (controller.signal.aborted || version !== changes.version) return;
        setResult({ path, token, revision, data });
      }).catch((error) => {
        if (!controller.signal.aborted) setResult((current) =>
          pollMs && current?.data && current.path === path && current.token === token && current.revision === revision
            ? current : { path, token, revision, error: error.message });
      });
    }
    const stop = pollMs ? visiblePoll(load, pollMs) : null;
    if (!pollMs) load();
    return () => {
      controller.abort();
      stop?.();
    };
  }, [path, token, revision, pollMs, changes]);
  const current = result?.path === path && result?.token === token && result?.revision === revision ? result : null;
  return {
    data: current?.data, error: current?.error,
    refresh: () => setRevision((value) => value + 1),
    update(change) {
      // An earlier poll may still contain the pre-edit conversation.
      if (current?.data) changes.version++;
      setResult(previous => previous?.data && previous.path === path && previous.token === token && previous.revision === revision
        ? { ...previous, data: change(previous.data) } : previous);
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
