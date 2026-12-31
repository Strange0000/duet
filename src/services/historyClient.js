import { API_URL } from './apiClient';

const STORAGE_KEY = 'duet_history_device';

export function getDeviceKey(storageKey) {
  try {
    const saved = localStorage.getItem(storageKey);
    if (/^[a-f0-9]{64}$/.test(saved ?? '')) return saved;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(storageKey, key);
    return key;
  } catch {
    return null;
  }
}

export const getHistoryKey = () => getDeviceKey(STORAGE_KEY);

// Batch D (D6): the API returns a capped page ({ sessions, hasMore,
// offset, limit }); requestHistory keeps returning just the sessions
// array for existing callers, requestHistoryPage exposes paging.
export async function requestHistoryPage({ offset = 0, limit = 50, signal } = {}) {
  const key = getHistoryKey();
  if (!key) return { sessions: [], hasMore: false, offset, limit };
  const response = await fetch(`${API_URL}/api/history?offset=${offset}&limit=${limit}`, {
    signal, headers: { Authorization: `Bearer ${key}` },
  });
  if (!response.ok) throw new Error('History is unavailable right now.');
  const data = await response.json();
  return { sessions: data.sessions ?? [], hasMore: Boolean(data.hasMore), offset: data.offset ?? offset, limit: data.limit ?? limit };
}

export async function requestHistory({ method = 'GET', signal } = {}) {
  if (method === 'DELETE') {
    const key = getHistoryKey();
    if (!key) return [];
    const response = await fetch(`${API_URL}/api/history`, {
      method, signal, headers: { Authorization: `Bearer ${key}` },
    });
    if (!response.ok) throw new Error('History is unavailable right now.');
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* Storage may be blocked. */ }
    return [];
  }
  return (await requestHistoryPage({ signal })).sessions;
}

export function groupHistory(sessions, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const week = new Date(today);
  week.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const groups = { Today: [], 'This week': [], Earlier: [] };
  for (const session of [...sessions].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))) {
    const started = new Date(session.startedAt);
    groups[started >= today ? 'Today' : started >= week ? 'This week' : 'Earlier'].push(session);
  }
  return groups;
}

export function previousMonth(now = new Date()) {
  const date = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return { value: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
    label: date.toLocaleDateString(undefined, { month: 'long' }) };
}

export async function requestRecap(month, signal) {
  return (await requestRecapDetails(month, signal)).recap;
}

export async function requestRecapDetails(month, signal) {
  const key = getHistoryKey();
  if (!key) return { recap: null };
  const response = await fetch(`${API_URL}/api/recap?month=${encodeURIComponent(month)}`, {
    signal, headers: { Authorization: `Bearer ${key}` },
  });
  if (!response.ok) throw new Error('Recap is unavailable right now.');
  return response.json();
}
