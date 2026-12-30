// Accessibility preferences (improvements A, 2026-12-30): reduce motion
// + font size. Applied on Android AND web consistently (same stored
// prefs, same CSS gates) so behaviour never differs by platform.
//
// Reduce motion: stored as null (follow the system
// prefers-reduced-motion setting — the default), true (always reduce)
// or false (always full motion, even if the system asks to reduce).
// Font size: 's' | 'm' | 'l' scaling the root font-size. Sizes are
// deliberately modest (15/16/17px) so rem-based room layout grows a
// little without pushing the Android Listen tab off one screen; the
// room stage video height is px-based and does not change.

export const ACCESSIBILITY_KEY = 'duet-accessibility-prefs';
export const FONT_SIZES = { s: '15px', m: '16px', l: '17px' };
export const FONT_SCALE = { s: 0.9375, m: 1, l: 1.0625 };

export function normalizeAccessibilityPrefs(raw) {
  const prefs = raw && typeof raw === 'object' ? raw : {};
  return {
    reduceMotion: prefs.reduceMotion === true || prefs.reduceMotion === false
      ? prefs.reduceMotion
      : null,
    fontSize: Object.hasOwn(FONT_SIZES, prefs.fontSize) ? prefs.fontSize : 'm',
  };
}

export function loadAccessibilityPrefs(storage = globalThis.localStorage) {
  try {
    return normalizeAccessibilityPrefs(JSON.parse(storage?.getItem(ACCESSIBILITY_KEY) || 'null'));
  } catch {
    return normalizeAccessibilityPrefs(null);
  }
}

export function saveAccessibilityPrefs(prefs, storage = globalThis.localStorage) {
  const normalized = normalizeAccessibilityPrefs(prefs);
  try { storage?.setItem(ACCESSIBILITY_KEY, JSON.stringify(normalized)); } catch { /* storage unavailable */ }
  return normalized;
}

export function systemPrefersReducedMotion(win = globalThis.window) {
  try {
    return Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

/** Effective reduce-motion: explicit choice wins, else the system. */
export function effectiveReduceMotion(prefs, win = globalThis.window) {
  const { reduceMotion } = normalizeAccessibilityPrefs(prefs);
  return reduceMotion ?? systemPrefersReducedMotion(win);
}

/**
 * Apply prefs to <html>: class + data attributes drive the CSS in
 * index.css (animation/transition kill-switch, root font-size).
 * Returns the effective state so callers/tests can assert it.
 */
export function applyAccessibilityPrefs(prefs, doc = globalThis.document, win = globalThis.window) {
  const normalized = normalizeAccessibilityPrefs(prefs);
  const reduce = effectiveReduceMotion(normalized, win);
  const root = doc?.documentElement;
  if (root) {
    root.classList?.toggle('duet-reduce-motion', reduce);
    root.dataset.duetReduceMotion = reduce ? 'true' : 'false';
    root.dataset.duetFontSize = normalized.fontSize;
    root.style?.setProperty('--duet-font-scale', String(FONT_SCALE[normalized.fontSize]));
    if (root.style) root.style.fontSize = FONT_SIZES[normalized.fontSize];
  }
  return { ...normalized, reduceMotionEffective: reduce };
}

/** Load + apply once at startup; re-apply if the system setting flips
 *  while the user is still following it. Returns a cleanup function. */
export function initAccessibilityPrefs(win = globalThis.window, doc = globalThis.document) {
  applyAccessibilityPrefs(loadAccessibilityPrefs(), doc, win);
  let media = null;
  try { media = win?.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null; } catch { media = null; }
  if (!media?.addEventListener) return () => {};
  const onChange = () => applyAccessibilityPrefs(loadAccessibilityPrefs(), doc, win);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener?.('change', onChange);
}
