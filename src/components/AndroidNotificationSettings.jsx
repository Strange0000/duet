import React, { useState } from 'react';
import {
  NOTIFICATION_TOGGLES,
  loadNotificationPrefs,
  saveNotificationPrefs,
  notificationPermissionState,
  openAndroidNotificationSettings,
  playDuetChime,
} from '../services/androidNotifications';
import { isAndroidApp } from '../utils/androidApp';
import './AndroidNotifications.css';

function Switch({ label, checked, disabled, onToggle }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="duet-notif-switch"
      data-on={checked ? 'true' : 'false'}
      onClick={onToggle}
    >
      <span aria-hidden="true" />
    </button>
  );
}

function Row({ label, detail, checked, disabled, onToggle, children }) {
  return (
    <div className="duet-notif-toggle-row" data-disabled={disabled || undefined}>
      <span className="duet-notif-row-copy">
        <strong>{label}</strong>
        {detail && <small>{detail}</small>}
        {children}
      </span>
      <Switch label={label} checked={checked} disabled={disabled} onToggle={onToggle} />
    </div>
  );
}

/**
 * Separate Notification Settings screen (Sumit, 2026-12-30):
 * Settings -> Notifications. The bell panel is the notifications
 * list only; every enable/disable control lives here. Toggles gate
 * in-app/socket notifications in JS and killed-app FCM pushes via
 * the native SharedPreferences mirror.
 */
const TAB_KEYS = {
  social: ['messages', 'followers', 'likes', 'comments'],
  rooms: ['chat', 'join', 'karaoke', 'invites', 'events'],
};

export default function AndroidNotificationSettings({ tab, embedded = false } = {}) {
  const [prefs, setPrefs] = useState(loadNotificationPrefs);
  const permission = notificationPermissionState();
  const toggle = (key) => {
    setPrefs((current) => saveNotificationPrefs({ ...current, [key]: !current[key] }));
  };
  const masterOff = prefs.all === false;
  const visibleToggles = tab && TAB_KEYS[tab]
    ? NOTIFICATION_TOGGLES.filter(({ key }) => TAB_KEYS[tab].includes(key))
    : NOTIFICATION_TOGGLES;
  const sections = [...new Set(visibleToggles.map(({ section }) => section))];

  return (
    <main className="duet-notif-settings-page" aria-label="Notification settings">
      {!embedded && <a className="duet-notif-back" href="/settings">← Settings</a>}
      {!embedded && <h1>Notification settings</h1>}
      <p className="duet-notif-settings-sub">
        Choose what Duet can notify you about. Changes apply straight away,
        including when the app is closed.
      </p>

      {isAndroidApp() && permission === 'denied' && (
        <div className="duet-notif-permission" role="alert">
          <p>Notifications are off for Duet in Android settings, so nothing will show on your lock screen or notification bar.</p>
          <button type="button" onClick={openAndroidNotificationSettings}>Open Android settings</button>
        </div>
      )}

      {(!tab || tab === 'general') && <section className="duet-notif-settings" aria-label="General">
        <Row
          label="All notifications"
          detail="Master switch for every Duet notification"
          checked={!masterOff}
          onToggle={() => toggle('all')}
        />
        <Row
          label="Notification sound"
          detail="Signature Duet chime (A4 → C#5 → E5)"
          checked={prefs.sound !== false}
          disabled={masterOff}
          onToggle={() => toggle('sound')}
        >
          <button
            type="button"
            className="duet-notif-play"
            onClick={() => playDuetChime()}
          >
            ▶ Play sound
          </button>
        </Row>
        <Row
          label="Vibration"
          detail="Short buzz with each notification"
          checked={prefs.vibration !== false}
          disabled={masterOff}
          onToggle={() => toggle('vibration')}
        />
        <Row
          label="Update available"
          detail="Tell me when a new Duet version is ready"
          checked={prefs.updates !== false}
          disabled={masterOff}
          onToggle={() => toggle('updates')}
        />
      </section>}

      {tab === 'social' && (
        <section className="duet-notif-settings" aria-label="Coming soon">
          <div className="duet-notif-toggle-row" data-disabled="true">
            <span><strong>Mentions</strong><small>Coming soon — @mentions are not sent yet</small></span>
          </div>
        </section>
      )}
      {sections.map((section) => (
        <section key={section} className="duet-notif-settings" aria-label={section}>
          <h2 className="duet-notif-section-title">{section}</h2>
          {visibleToggles.filter((item) => item.section === section)
            .map(({ key, label, detail }) => (
              <Row
                key={key}
                label={label}
                detail={detail}
                checked={prefs[key] !== false}
                disabled={masterOff}
                onToggle={() => toggle(key)}
              />
            ))}
        </section>
      ))}

      {isAndroidApp() && (!tab || tab === 'general') && <section className="duet-notif-settings" aria-label="Android system">
        <h2 className="duet-notif-section-title">Android system</h2>
        <div className="duet-notif-toggle-row">
          <span className="duet-notif-row-copy">
            <strong>Lock screen &amp; heads-up</strong>
            <small>Android controls lock-screen detail, heads-up banners and Do Not Disturb per channel.</small>
          </span>
          <button
            type="button"
            className="duet-notif-play"
            onClick={openAndroidNotificationSettings}
          >
            Android settings
          </button>
        </div>
      </section>}
    </main>
  );
}
