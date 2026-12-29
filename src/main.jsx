import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { FeatureProvider } from './services/features';
import App from './App.jsx';

/* N-08: ErrorBoundary — a render exception shows a friendly screen with a
   Reload button instead of a white screen. */
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('Duet render error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="duet-system-screen flex min-h-screen flex-col items-center justify-center gap-4 px-5 text-center">
          <h1 className="font-display text-2xl font-bold">Something went wrong</h1>
          <p className="max-w-sm text-sm text-zinc-400">
            Duet hit an unexpected error. Your room may still be active — reloading
            will take you back to the start.
          </p>
          <button
            onClick={() => window.location.reload()}
            data-tone="primary"
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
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
import { initDesktopExperience, isDesktopApp } from './desktop/desktop.js';
import { initQuickWins } from './quickWins.js';

// Cursor-reactive hover fill origin for buttons (pure CSS var update, zero re-renders).
if (typeof document !== 'undefined') {
  const finePointer = window.matchMedia?.('(hover: hover) and (pointer: fine)');
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  document.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch' || reducedMotion?.matches || (finePointer && !finePointer.matches)) return;
    const button = event.target?.closest?.('button, [role="button"]');
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
    const rect = button.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    button.style.setProperty('--btn-mx', `${(((event.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
    button.style.setProperty('--btn-my', `${(((event.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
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
      <ErrorBoundary>
        <FeatureProvider><App /></FeatureProvider>
      </ErrorBoundary>
    </React.StrictMode>
  );
}
