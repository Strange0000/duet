import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { RefreshCw, WifiOff } from 'lucide-react';
import './AppSettingsSections.css';

/**
 * Calm, Android-only system chrome overlays:
 *  - Offline indicator bar when disconnected (one-tap retry)
 *  - Double-back-to-exit hint toast at the root screen
 * Renders nothing when online and idle.
 */
export default function AndroidOfflineBar() {
  const isAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [checking, setChecking] = useState(false);
  const [exitHint, setExitHint] = useState(false);
  const exitTimer = useRef(null);
  const retryTimer = useRef(null);

  useEffect(() => {
    if (!isAndroid || typeof window === 'undefined') return undefined;
    const onOffline = () => setOnline(false);
    const onOnline = () => {
      if (retryTimer.current) window.clearTimeout(retryTimer.current);
      setChecking(false);
      setOnline(true);
      window.dispatchEvent(new CustomEvent('duet:app-resume'));
    };
    const onExitHint = () => {
      setExitHint(true);
      if (exitTimer.current) window.clearTimeout(exitTimer.current);
      exitTimer.current = window.setTimeout(() => setExitHint(false), 1900);
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('duet:native-exit-hint', onExitHint);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('duet:native-exit-hint', onExitHint);
      if (exitTimer.current) window.clearTimeout(exitTimer.current);
      if (retryTimer.current) window.clearTimeout(retryTimer.current);
    };
  }, [isAndroid]);

  if (!isAndroid) return null;

  const retry = () => {
    setChecking(true);
    window.dispatchEvent(new CustomEvent('duet:app-resume'));
    if (retryTimer.current) window.clearTimeout(retryTimer.current);
    retryTimer.current = window.setTimeout(() => {
      const stillOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      setOnline(stillOnline);
      setChecking(false);
      retryTimer.current = null;
    }, 350);
  };

  return (
    <>
      {!online && (
        <div className="duet-offline-bar" role="status" aria-live="polite" aria-label="Connection status">
          <span className="duet-offline-icon" aria-hidden="true">
            <WifiOff size={16} />
          </span>
          <span className="duet-offline-copy">
            <strong>You&apos;re offline</strong>
            <small>Check your connection — Duet will sync when you&apos;re back.</small>
          </span>
          <button type="button" className="duet-offline-retry" onClick={retry} disabled={checking}>
            <RefreshCw size={14} className={checking ? 'motion-safe:animate-spin' : undefined} aria-hidden="true" />
            {checking ? 'Checking' : 'Retry'}
          </button>
        </div>
      )}
      {exitHint && (
        <div className="duet-exit-toast" role="status" aria-live="polite">
          Press back again to exit Duet
        </div>
      )}
    </>
  );
}
