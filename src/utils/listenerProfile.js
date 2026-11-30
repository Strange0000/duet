import { API_URL } from '../services/apiClient';

export const listenerColours = {
  green: '#147442', gold: '#a97714', blue: '#3568ce',
  pink: '#cc4e8d', purple: '#8150c3', orange: '#ce611a',
};
const KEY = 'duet_listener_profile';

export function loadListenerProfile() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (typeof saved?.name === 'string' && Object.hasOwn(listenerColours, saved.color)) {
      if (saved.avatar && !/^preset-[1-8]$/.test(saved.avatar)) delete saved.avatar;
      return saved;
    }
  } catch { /* Device storage may be unavailable. */ }
  return null;
}

export function saveListenerProfile(profile) {
  const { name, color, avatar } = profile;
  const guestAvatar = /^preset-[1-8]$/.test(avatar ?? '') ? avatar : undefined;
  try { localStorage.setItem(KEY, JSON.stringify({ name, color, avatar: guestAvatar })); } catch { /* Device storage may be unavailable. */ }
}

export async function availableListenerColours(roomCode, signal) {
  const response = await fetch(`${API_URL}/api/rooms/${encodeURIComponent(roomCode)}`, { signal });
  if (!response.ok) throw new Error(response.status === 404 ? 'Room not found or expired.' : 'Could not check room colours.');
  return (await response.json()).availableColors ?? Object.keys(listenerColours);
}
