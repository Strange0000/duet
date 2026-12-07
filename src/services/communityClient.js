import { useEffect, useState } from 'react';
import { accountClient, accountsAvailable } from './accountClient';
import { API_URL } from './apiClient';

export function useCommunitySession() {
  const [session, setSession] = useState(() => accountsAvailable ? undefined : null);
  useEffect(() => {
    const client = accountClient();
    if (!client) return;
    let active = true;
    let subscription;
    client.then(({ auth }) => {
      if (!active) return;
      subscription = auth.onAuthStateChange((_event, session) => setSession(session)).data.subscription;
    }).catch(() => { if (active) setSession(null); });
    return () => { active = false; subscription?.unsubscribe(); };
  }, []);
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
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let pending = false;
    function load() {
      if (pending) return;
      pending = true;
      communityRequest(path, token, { signal: controller.signal }).then((data) => {
        if (!controller.signal.aborted) setResult({ path, token, revision, data });
      }).catch((error) => {
        if (!controller.signal.aborted) setResult((current) =>
          pollMs && current?.data && current.path === path && current.token === token && current.revision === revision
            ? current : { path, token, revision, error: error.message });
      }).finally(() => { pending = false; });
    }
    load();
    const loadVisible = () => { if (!document.hidden) load(); };
    const timer = pollMs ? setInterval(loadVisible, pollMs) : null;
    if (pollMs) document.addEventListener('visibilitychange', loadVisible);
    return () => {
      controller.abort();
      if (timer !== null) {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', loadVisible);
      }
    };
  }, [path, token, revision, pollMs]);
  const current = result?.path === path && result?.token === token && result?.revision === revision ? result : null;
  return {
    data: current?.data, error: current?.error,
    refresh: () => setRevision((value) => value + 1),
    update: (change) => setResult((previous) => previous?.data ? { ...previous, data: change(previous.data) } : previous),
  };
}

export async function shareCommunityPath(path) {
  const url = new URL(path, window.location.origin).href;
  if (navigator.share) {
    try { await navigator.share({ url }); return null; } catch (error) { if (error.name === 'AbortError') return null; }
  }
  try { await navigator.clipboard.writeText(url); return ''; } catch { return url; }
}
