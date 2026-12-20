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
export const GLASS_INTENSITY_KEY = 'duet_glass_intensity';
export const DEFAULT_GLASS_INTENSITY = 68;

export function clampGlassIntensity(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_GLASS_INTENSITY;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function getGlassIntensity() {
  try {
    const raw = localStorage.getItem(GLASS_INTENSITY_KEY);
    if (raw !== null && raw !== '') return clampGlassIntensity(raw);
    return localStorage.getItem(GLASS_APPEARANCE_KEY) === 'off' ? 0 : DEFAULT_GLASS_INTENSITY;
  } catch {
    return DEFAULT_GLASS_INTENSITY;
  }
}

export function applyGlassIntensity(value) {
  if (typeof document === 'undefined') return;
  const clamped = clampGlassIntensity(value);
  const ratio = clamped / 100;
  const root = document.documentElement;
  root.style.setProperty('--glass-intensity', String(ratio));
  root.style.setProperty('--glass-blur-px', `${Math.round(ratio * 42)}px`);
  root.style.setProperty('--glass-sat', `${Math.round(100 + ratio * 120)}%`);
  root.dataset.glassLevel = clamped === 0 ? 'off' : 'on';
}

export function saveGlassIntensity(value) {
  const clamped = clampGlassIntensity(value);
  try {
    localStorage.setItem(GLASS_INTENSITY_KEY, String(clamped));
    localStorage.setItem(GLASS_APPEARANCE_KEY, clamped > 0 ? 'on' : 'off');
  } catch { /* Keep the in-memory preference. */ }
  applyGlassIntensity(clamped);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('duet:glass-change', { detail: clamped }));
  }
  return clamped;
}

export function getGlassAppearance() {
  return getGlassIntensity() > 0;
}

export function saveGlassAppearance(enabled) {
  if (!enabled) {
    saveGlassIntensity(0);
    return;
  }
  const current = getGlassIntensity();
  saveGlassIntensity(current > 0 ? current : DEFAULT_GLASS_INTENSITY);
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

// Initialize CSS variable immediately on module load
if (typeof document !== 'undefined') {
  applyGlassIntensity(getGlassIntensity());
}
