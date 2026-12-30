import React, { useState } from 'react';
import {
  NOTIFICATION_TOGGLES,
  loadNotificationPrefs,
  saveNotificationPrefs,
  notificationPermissionState,
  openAndroidNotificationSettings,
} from '../services/androidNotifications';
import './AndroidNotifications.css';

/** Per-type notification switches (design screen 5) + permission help. */
export default function AndroidNotificationSettings() {
  const [prefs, setPrefs] = useState(loadNotificationPrefs);
  const permission = notificationPermissionState();
  const toggle = (key) => {
    setPrefs((current) => saveNotificationPrefs({ ...current, [key]: !current[key] }));
  };
  return (
    <section className="duet-notif-settings" aria-label="Notification settings">
      {permission === 'denied' && (
        <div className="duet-notif-permission" role="alert">
          <p>Notifications are off for Duet, so nothing will show on your lock screen or notification bar.</p>
          <button type="button" onClick={openAndroidNotificationSettings}>Open Android settings</button>
        </div>
      )}
      {NOTIFICATION_TOGGLES.map(({ key, label, detail }) => (
        <div key={key} className="duet-notif-toggle-row">
          <span>
            <strong>{label}</strong>
            <small>{detail}</small>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={prefs[key]}
            aria-label={label}
            className="duet-notif-switch"
            data-on={prefs[key] ? 'true' : 'false'}
            onClick={() => toggle(key)}
          >
            <span aria-hidden="true" />
          </button>
        </div>
      ))}
    </section>
  );
}
