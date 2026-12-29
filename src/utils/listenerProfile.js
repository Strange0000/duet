import { API_URL } from '../services/apiClient';

export const listenerColours = {
  purple: '#8150c3', gold: '#a97714', blue: '#3568ce',
  pink: '#cc4e8d', orange: '#ce611a', green: '#8b5ca8',
};
export const DEFAULT_LISTENER_COLOR = 'purple';
const KEY = 'duet_listener_profile';

const UPLOADED_DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_LOCAL_AVATAR_LEN = 180000;

function validLocalAvatar(avatar) {
  if (typeof avatar !== 'string') return false;
  if (/^preset-[1-8]$/.test(avatar)) return true;
  return avatar.length <= MAX_LOCAL_AVATAR_LEN && UPLOADED_DATA_URL.test(avatar);
}

const BIDI_AND_CONTROL_RE = /[<>\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
export const cleanDisplayName = (value) =>
  String(value ?? '').replace(/<[^>]*>/g, '').replace(BIDI_AND_CONTROL_RE, '').trim().slice(0, 32);

export function loadListenerProfile() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (typeof saved?.name === 'string') {
      const color = Object.hasOwn(listenerColours, saved.color) && saved.color !== 'green'
        ? saved.color
        : DEFAULT_LISTENER_COLOR;
      const next = { ...saved, name: cleanDisplayName(saved.name) || 'Listener', color };
      if (next.avatar && !validLocalAvatar(next.avatar)) delete next.avatar;
      return next;
    }
  } catch { /* Device storage may be unavailable. */ }
  return null;
}

export function saveListenerProfile(profile) {
  const { name, color, avatar, username, bio } = profile;
  const safeAvatar = validLocalAvatar(avatar) ? avatar : undefined;
  const safeColor = Object.hasOwn(listenerColours, color) && color !== 'green' ? color : DEFAULT_LISTENER_COLOR;
  const record = {
    name: cleanDisplayName(name) || 'Listener',
    color: safeColor,
    ...(safeAvatar ? { avatar: safeAvatar } : {}),
    ...(username ? { username: String(username).trim().replace(/^@/, '').toLowerCase() } : {}),
    ...(typeof bio === 'string' && bio.trim() ? { bio: bio.trim().slice(0, 160) } : {}),
  };
  try { localStorage.setItem(KEY, JSON.stringify(record)); } catch { /* Device storage may be unavailable. */ }
  return record;
}

export const LOCAL_PROFILE_STORAGE = {
  posts: 'duet_local_posts',
  saved: 'duet_local_saved',
  drafts: 'duet_local_drafts',
};

export function loadLocalCollection(kind) {
  const storageKey = LOCAL_PROFILE_STORAGE[kind];
  if (!storageKey) return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalCollection(kind, items) {
  const storageKey = LOCAL_PROFILE_STORAGE[kind];
  if (!storageKey) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(items));
  } catch { /* Ignore storage quota errors. */ }
}

export function resizeAvatarToDataUrl(file, size = 200) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Please choose a valid JPG, PNG, or WebP photo.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const side = Math.min(img.width, img.height);
        const sx = Math.max(0, (img.width - side) / 2);
        const sy = Math.max(0, (img.height - side) / 2);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export async function availableListenerColours(roomCode, signal) {
  const response = await fetch(`${API_URL}/api/rooms/${encodeURIComponent(roomCode)}`, { signal });
  if (!response.ok) throw new Error(response.status === 404 ? 'Room not found or expired.' : 'Could not check room colours.');
  return (await response.json()).availableColors ?? Object.keys(listenerColours);
}
