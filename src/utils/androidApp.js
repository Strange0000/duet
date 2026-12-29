import { Capacitor } from '@capacitor/core';

// True only inside the Android (Capacitor) app. The website and the
// Windows/Tauri build must never match, so room redesigns gated on this
// cannot change them. In local dev only, ?androidRoom=1 forces it on so
// the Android room can be screenshot-checked in a desktop browser; the
// query is ignored in production builds.
export function isAndroidApp() {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') return true;
  if (import.meta.env?.DEV && typeof window !== 'undefined') {
    return new URLSearchParams(window.location.search).get('androidRoom') === '1';
  }
  return false;
}
