import React, { useEffect, useState } from 'react';
import { accountSessionToken, requestAccount } from '../services/accountClient';
import RoomSwitch from './RoomSwitch';

export default function OfflineEmailSetting() {
  const [enabled, setEnabled] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    accountSessionToken().then(token => token && requestAccount(token, 'email-alerts'))
      .then(result => { if (current && result) setEnabled(result.enabled); })
      .catch(() => { if (current) setError('Could not load email preferences.'); });
    return () => { current = false; };
  }, []);
  async function change(next) {
    setBusy(true);
    setError('');
    try {
      const token = await accountSessionToken();
      const result = await requestAccount(token, 'email-alerts', { method: 'PUT', body: { enabled: next } });
      setEnabled(result.enabled);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <>
    {enabled !== null && <RoomSwitch checked={enabled} disabled={busy} onChange={change}>Email me notifications while I’m offline</RoomSwitch>}
    {error && <p role="alert">{error}</p>}
  </>;
}
