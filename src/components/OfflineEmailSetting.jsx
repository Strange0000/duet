import React, { useEffect, useState } from 'react';
import { requestAccount } from '../services/accountClient';
import { useCommunitySession } from '../services/communityClient';
import RoomSwitch from './RoomSwitch';

export default function OfflineEmailSetting() {
  const session = useCommunitySession();
  if (!session) return null;
  return <EmailPreference key={session.user.id} token={session.access_token} />;
}

function EmailPreference({ token }) {
  const [attempt, setAttempt] = useState(0);
  const [enabled, setEnabled] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    requestAccount(token, 'email-alerts', { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setEnabled(result.enabled); })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load email preferences.'); });
    return () => controller.abort();
  }, [token, attempt]);
  async function change(next) {
    setBusy(true);
    setError('');
    try {
      const result = await requestAccount(token, 'email-alerts', { method: 'PUT', body: { enabled: next } });
      setEnabled(result.enabled);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <>
    {enabled !== null && <RoomSwitch checked={enabled} disabled={busy} onChange={change}>Email notifications</RoomSwitch>}
    {enabled !== null && <p>Get invitations, reminders, unread messages, comments, dedications and announcements even while online. Likes and follows arrive by email only when you’re offline.</p>}
    {error && <p role="alert">{error}</p>}
    {error && enabled === null && <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry email settings</button>}
  </>;
}
