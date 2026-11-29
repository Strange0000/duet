const STORAGE_KEY = 'duet_history_device';
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

export function getHistoryKey() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (/^[a-f0-9]{64}$/.test(saved ?? '')) return saved;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(STORAGE_KEY, key);
    return key;
  } catch {
    return null;
  }
}

export async function requestHistory({ method = 'GET', signal } = {}) {
  const key = getHistoryKey();
  if (!key) return [];
  const response = await fetch(`${API_URL}/api/history`, {
    method, signal, headers: { Authorization: `Bearer ${key}` },
  });
  if (!response.ok) throw new Error('History is unavailable right now.');
  if (method === 'DELETE') {
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* Storage may be blocked. */ }
    return [];
  }
  return (await response.json()).sessions;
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
