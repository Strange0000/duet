import React, { useCallback, useEffect, useState } from 'react';
import { Accessibility, Download, RefreshCw, Type } from 'lucide-react';
import RoomSwitch from './RoomSwitch';
import {
  applyAccessibilityPrefs,
  effectiveReduceMotion,
  loadAccessibilityPrefs,
  saveAccessibilityPrefs,
  systemPrefersReducedMotion,
} from '../services/accessibility';
import {
  checkAndroidUpdateStatus,
  getNativeAppInfo,
} from '../services/nativePlatform';
import './AppSettingsSections.css';

/**
 * Settings sections for improvements A (2026-12-30), rendered inside
 * the existing Instagram-style Settings list (ListeningHistory):
 *  - Accessibility: Reduce motion toggle + Font size S/M/L.
 *    Applied on Android and web alike (services/accessibility.js).
 *  - App updates: current vs latest Android version with an honest
 *    state (update / up to date / offline / unpublished) and a
 *    Download button that only opens the APK link — Android shows
 *    its own install prompt, nothing installs silently.
 */

const FONT_OPTIONS = [
  { value: 's', label: 'S', detail: 'Small' },
  { value: 'm', label: 'M', detail: 'Medium (default)' },
  { value: 'l', label: 'L', detail: 'Large' },
];

export function AccessibilitySettingsSection() {
  const [prefs, setPrefs] = useState(loadAccessibilityPrefs);
  const reduceEffective = effectiveReduceMotion(prefs);
  const followingSystem = prefs.reduceMotion === null;

  const update = (next) => {
    const saved = saveAccessibilityPrefs(next);
    applyAccessibilityPrefs(saved);
    setPrefs(saved);
  };

  return (
    <section className="ig-settings-group" aria-labelledby="studio-settings-accessibility">
      <h2 id="studio-settings-accessibility">Accessibility</h2>
      <div className="ig-settings-card">
        <div className="ig-settings-row ig-settings-row-toggle">
          <span className="ig-settings-row-icon" aria-hidden="true">
            <Accessibility size={18} />
          </span>
          <span className="ig-settings-row-text">
            <strong>Reduce motion</strong>
            <small>
              {followingSystem
                ? `Following your device setting (${systemPrefersReducedMotion() ? 'reduced' : 'full motion'})`
                : reduceEffective
                  ? 'Animations and transitions are calmed everywhere in Duet'
                  : 'Full animations, even if your device asks to reduce them'}
            </small>
            {!followingSystem && (
              <button
                type="button"
                className="duet-a11y-reset"
                onClick={() => update({ ...prefs, reduceMotion: null })}
              >
                Follow device setting instead
              </button>
            )}
          </span>
          <RoomSwitch
            className="ig-settings-switch"
            checked={reduceEffective}
            onChange={() => update({ ...prefs, reduceMotion: !reduceEffective })}
          >
            <span className="sr-only">Reduce motion</span>
          </RoomSwitch>
        </div>
        <div className="ig-settings-row duet-a11y-font-row">
          <span className="ig-settings-row-icon" aria-hidden="true">
            <Type size={18} />
          </span>
          <span className="ig-settings-row-text">
            <strong>Font size</strong>
            <small>Text size across Duet — {FONT_OPTIONS.find((o) => o.value === prefs.fontSize)?.detail}</small>
          </span>
          <div className="duet-a11y-font-options" role="radiogroup" aria-label="Font size">
            {FONT_OPTIONS.map(({ value, label, detail }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={prefs.fontSize === value}
                aria-label={detail}
                data-font-size-option={value}
                data-selected={prefs.fontSize === value || undefined}
                onClick={() => update({ ...prefs, fontSize: value })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function updateCopy(status) {
  switch (status?.state) {
    case 'checking':
      return { title: 'Checking for updates…', detail: 'Asking duet-music-app.pages.dev for the latest Android version.' };
    case 'update-available':
      return {
        title: `Update available: v${status.latestVersion}`,
        detail: `You are on v${status.currentVersion}. Download the new APK and install it over this one — your sign-in stays.`,
      };
    case 'up-to-date':
      return {
        title: 'You are up to date',
        detail: `Duet v${status.currentVersion} is the latest Android version.`,
      };
    case 'latest-known':
      return {
        title: `Latest Android version: v${status.latestVersion}`,
        detail: 'You are using Duet on the web, so there is nothing to update here. Get the Android app below.',
      };
    case 'unavailable':
      return {
        title: 'Latest version not published yet',
        detail: status.currentVersion
          ? `You are on v${status.currentVersion}. The download page has no newer Android version listed right now.`
          : 'The download page has no Android version listed right now.',
      };
    case 'offline':
    default:
      return {
        title: 'Could not check for updates',
        detail: 'No connection to the download page. Check your internet and try again.',
      };
  }
}

export function AppUpdateSettingsSection({ checkStatus = checkAndroidUpdateStatus } = {}) {
  const [status, setStatus] = useState({ state: 'checking' });
  const currentVersion = getNativeAppInfo()?.versionName ?? null;

  const runCheck = useCallback(async () => {
    setStatus({ state: 'checking' });
    // Test trigger: also run the native background worker now.
    try { window.DuetNative?.checkUpdateNow?.(); } catch { /* web */ }
    // On the web, ask this site's own manifest (same-origin); in the
    // Android app the default absolute URL is used.
    const manifestUrl = currentVersion ? undefined : '/downloads/manifest.json';
    const result = await checkStatus({ currentVersion, manifestUrl });
    setStatus(result);
  }, [checkStatus, currentVersion]);

  useEffect(() => { void runCheck(); }, [runCheck]);

  const copy = updateCopy(status);
  const showDownload = ['update-available', 'latest-known'].includes(status.state) && status.downloadUrl;

  return (
    <section className="ig-settings-group" aria-labelledby="studio-settings-updates">
      <h2 id="studio-settings-updates">App updates</h2>
      <div className="ig-settings-card">
        <div className="ig-settings-row duet-update-row" data-update-state={status.state}>
          <span className="ig-settings-row-icon" aria-hidden="true">
            <Download size={18} />
          </span>
          <span className="ig-settings-row-text">
            <strong>{copy.title}</strong>
            <small role="status">{copy.detail}</small>
            <span className="duet-update-versions">
              <span>Current: {currentVersion ? `v${currentVersion}` : 'Web version'}</span>
              <span>Latest: {status.latestVersion ? `v${status.latestVersion}` : '—'}</span>
            </span>
            <span className="duet-update-actions">
              {showDownload && (
                <a className="duet-update-download" href={status.downloadUrl}>
                  <Download size={15} aria-hidden="true" />
                  Download v{status.latestVersion} APK
                </a>
              )}
              <button
                type="button"
                className="duet-update-recheck"
                disabled={status.state === 'checking'}
                onClick={() => void runCheck()}
              >
                <RefreshCw size={14} aria-hidden="true" />
                {status.state === 'checking' ? 'Checking…' : 'Check again'}
              </button>
            </span>
          </span>
        </div>
      </div>
    </section>
  );
}
