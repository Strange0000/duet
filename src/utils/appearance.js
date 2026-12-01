export const HOME_THEME_KEY = 'duet_home_theme';
export const LANDING_THEME_KEY = 'duet_landing_theme';

export function getHomeTheme() {
  try {
    const saved = localStorage.getItem(LANDING_THEME_KEY) || localStorage.getItem(HOME_THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Use the studio default when storage is unavailable.
  }
  return 'dark';
}

export const GLASS_APPEARANCE_KEY = 'duet_room_glass';

export function getGlassAppearance() {
  try {
    return localStorage.getItem(GLASS_APPEARANCE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function saveGlassAppearance(enabled) {
  try { localStorage.setItem(GLASS_APPEARANCE_KEY, enabled ? 'on' : 'off'); } catch { /* Keep the in-memory preference. */ }
}

export const ROOM_APPEARANCE_KEY = 'duet_room_appearance';

export function getRoomAppearance() {
  try {
    const saved = localStorage.getItem(ROOM_APPEARANCE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : null;
  } catch {
    return null;
  }
}
