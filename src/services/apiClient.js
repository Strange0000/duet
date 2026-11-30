export const API_URL = (import.meta.env.VITE_API_URL || import.meta.env.VITE_SOCKET_URL || 'http://localhost:3001').replace(/\/$/, '');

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
