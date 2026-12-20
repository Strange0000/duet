const endpoint = value => value?.trim().replace(/\/+$/, '');
export const API_URL = endpoint(import.meta.env.VITE_API_URL) || endpoint(import.meta.env.VITE_SOCKET_URL)
  || (import.meta.env.PROD ? '' : 'http://localhost:3001');
export const SOCKET_URL = endpoint(import.meta.env.VITE_SOCKET_URL) || API_URL || undefined;
export const localPreview = import.meta.env.DEV && typeof window !== 'undefined'
  && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
  && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(API_URL);

export async function getLiveRooms(signal) {
  const response = await fetch(`${API_URL}/api/rooms/live`, { signal });
  if (!response.ok) throw new Error('Live rooms are unavailable.');
  return (await response.json()).rooms;
}

export async function searchMusicBackend(query, signal) {
  const res = await fetch(`${API_URL}/api/search?q=${encodeURIComponent(query)}`, { signal });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Search failed');
  }
  return res.json();
}

export async function getSyncedLyrics({ title, artist, duration }, signal) {
  const query = new URLSearchParams({ title, artist, duration: String(duration) });
  const response = await fetch(`${API_URL}/api/lyrics?${query}`, { signal });
  if (!response.ok) return null;
  const { lrc } = await response.json();
  return lrc;
}
