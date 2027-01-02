import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { FeatureProvider } from './services/features';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';

// Self-hosted fonts (F-15): no Google Fonts request at runtime.
// Manrope (body) 400–700, Bricolage Grotesque (display) 500–800.
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/bricolage-grotesque/500.css';
import '@fontsource/bricolage-grotesque/600.css';
import '@fontsource/bricolage-grotesque/700.css';
import '@fontsource/bricolage-grotesque/800.css';
import './index.css';
import './buttons.css';
import './studio.css';
import './atlantic.css';
import './glass.css';
import './account.css';
import './editorial.css';
import './glass-themes.css';
import './desktop/desktop.css';
import './android1022.css';
import './android1023.css';
import './android-redesign.css';
import './android1033.css';
import './android1034.css';
import { initDesktopExperience, isDesktopApp } from './desktop/desktop.js';
import { initQuickWins } from './quickWins.js';
import { initAccessibilityPrefs } from './services/accessibility.js';
import { initEdgeCases } from './services/edgeCases.js';
import { isAndroidApp } from './utils/androidApp.js';

if (typeof document !== 'undefined' && isAndroidApp()) {
  document.documentElement.dataset.androidApp = 'true';
}

// Reduce-motion + font-size prefs (Settings -> Accessibility), applied
// before first paint on Android and web alike.
initAccessibilityPrefs();
initEdgeCases();

// Cursor-reactive hover fill origin for buttons (pure CSS var update, zero re-renders).
if (typeof document !== 'undefined') {
  const finePointer = window.matchMedia?.('(hover: hover) and (pointer: fine)');
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let hoverFrame = 0;
  let hoverEvent = null;
  document.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch' || reducedMotion?.matches || (finePointer && !finePointer.matches)) return;
    hoverEvent = event;
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      const e = hoverEvent;
      const button = e?.target?.closest?.('button, [role="button"]');
      if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
      const rect = button.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      button.style.setProperty('--btn-mx', `${(((e.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
      button.style.setProperty('--btn-my', `${(((e.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
    });
  }, { passive: true });
}

// Native app: listen for the Google sign-in deep link
// (in.sumitjaiswal.duet://auth-callback) and store the session it carries.
if (Capacitor.isNativePlatform()) {
  import('./services/nativeAuth.js')
    .then(({ registerNativeAuthDeepLinks }) => registerNativeAuthDeepLinks())
    .catch(() => {});
  import('./services/nativePlatform.js')
    .then(({ registerNativePlatform }) => registerNativePlatform())
    .catch(() => {});
}

// The native (Capacitor) app serves bundled assets, so a service worker
// would only risk serving a stale shell after an app update.
if ('serviceWorker' in navigator && import.meta.env.PROD && !Capacitor.isNativePlatform() && !isDesktopApp) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Previously sent emails may still use Netlify. Keep the original room or
// activity path, and let Studio handle account callbacks on the canonical site.
const legacyEmail = location.hostname === 'duet-music.netlify.app' && (
  /^\/(notifications|messages|scheduled|settings|room|party)(\/|$)/.test(location.pathname)
  || (/^\/(profile\/?|studio\/?)?$/.test(location.pathname) && /[?#&](code|access_token|error|error_code)=/.test(location.search + location.hash))
);
if (legacyEmail || location.hostname === 'duet-music.pages.dev') {
  const destination = new URL(window.location.href);
  destination.hostname = 'duet-music-app.pages.dev';
  if (legacyEmail && destination.pathname === '/') destination.pathname = '/studio';
  window.location.replace(destination.href);
} else {
  initDesktopExperience();
  initQuickWins();
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <ErrorBoundary scope="app">
        <FeatureProvider><App /></FeatureProvider>
      </ErrorBoundary>
    </React.StrictMode>
  );
}
