import React from 'react';
import { MicVocal } from 'lucide-react';
import './AppSettingsSections.css';

export const KARAOKE_INTENT_KEY = 'duet-karaoke-intent';

/**
 * Karaoke entry (/studio/karaoke) — the long-press app-icon Karaoke
 * shortcut lands here. Karaoke itself lives inside a room (the host
 * starts it for everyone), so this page is the honest front door:
 * create a room and karaoke opens by itself once you are host inside
 * (RoomView consumes the intent flag), or join a room by code and
 * karaoke opens when the host starts it.
 */
export default function KaraokeEntry() {
  const rememberIntent = () => {
    try { sessionStorage.setItem(KARAOKE_INTENT_KEY, '1'); } catch { /* ignore */ }
  };
  return (
    <main className="duet-karaoke-entry" aria-label="Karaoke">
      <h1><MicVocal size={26} aria-hidden="true" /> Karaoke</h1>
      <p>
        Karaoke happens inside a room, with synced lyrics and turns for
        everyone. Create a room and karaoke will open by itself once
        you are in — or join a friend&apos;s room with their code and
        sing when the host starts it.
      </p>
      <div className="duet-karaoke-entry-actions">
        <a className="duet-karaoke-entry-primary" href="/studio/create" onClick={rememberIntent}>
          Create a room &amp; sing
        </a>
        <a className="duet-karaoke-entry-secondary" href="/studio/join" onClick={rememberIntent}>
          Join with a code
        </a>
      </div>
    </main>
  );
}
