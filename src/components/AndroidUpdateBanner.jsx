import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Download } from 'lucide-react';
import { checkAndroidUpdate } from '../services/nativePlatform';
import './AppSettingsSections.css';

const DISMISSED_KEY = 'duet-update-banner-dismissed';

/**
 * Gentle in-app update banner (improvements A). Android app only:
 * shows once per newer version, Download opens the APK link (Android
 * shows its own install prompt — nothing installs silently) without
 * dismissing: cancelling the download/install must not lose the
 * banner. It goes away when that version is installed (the check then
 * finds no newer version), a newer version replaces it, or Later
 * dismisses that version for good. Settings -> App updates always
 * shows the full current-vs-latest state regardless of dismissal.
 */
export default function AndroidUpdateBanner() {
  const [update, setUpdate] = useState(null);

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return undefined;
    let active = true;
    const consider = (candidate) => {
      if (!active || !candidate?.latestVersion || !candidate?.downloadUrl) return;
      // Settings -> Notifications -> Update available / App -> Wi-Fi only.
      try {
        const prefs = JSON.parse(localStorage.getItem('duet-notification-prefs') || '{}');
        if (prefs.all === false || prefs.updates === false) return;
        if (localStorage.getItem('duet-download-wifi-only') === '1'
          && navigator.connection?.type && navigator.connection.type !== 'wifi') return;
      } catch { /* show the banner */ }
      let dismissed = '';
      try { dismissed = localStorage.getItem(DISMISSED_KEY) || ''; } catch { /* ignore */ }
      if (dismissed !== candidate.latestVersion) setUpdate(candidate);
    };
    const onEvent = (event) => consider(event?.detail);
    window.addEventListener('duet:android-update', onEvent);
    // The launch check in registerNativePlatform may fire before this
    // mounts, so also check directly (one small manifest fetch).
    checkAndroidUpdate().then(consider).catch(() => {});
    return () => {
      active = false;
      window.removeEventListener('duet:android-update', onEvent);
    };
  }, []);

  if (!update) return null;

  const dismiss = () => {
    try { localStorage.setItem(DISMISSED_KEY, update.latestVersion); } catch { /* ignore */ }
    setUpdate(null);
  };

  return (
    <div className="duet-update-banner" role="status" aria-label="Duet update available">
      <span className="duet-update-banner-copy">
        <strong>Update available: Duet v{update.latestVersion}</strong>
        <small>
          You are on v{update.currentVersion}. Download the new APK and install it
          over this one — your sign-in stays.
        </small>
      </span>
      <a className="duet-update-download" href={update.downloadUrl}>
        <Download size={15} aria-hidden="true" />
        Download
      </a>
      <button type="button" className="duet-update-banner-dismiss" onClick={dismiss}>
        Later
      </button>
    </div>
  );
}
