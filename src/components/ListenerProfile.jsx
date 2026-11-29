import { ErrorNotice } from './Errors';
import React, { useState } from 'react';
import { listenerColours, loadListenerProfile, saveListenerProfile } from '../utils/listenerProfile';

export function ListenerDot({ color }) {
  const fill = Object.hasOwn(listenerColours, color) ? listenerColours[color] : null;
  return fill && <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full align-middle [margin-inline-end:0.35rem]"
    style={{ backgroundColor: fill }} aria-hidden="true" />;
}

export default function ListenerProfile({ available = Object.keys(listenerColours), initial, onSave, onCancel, joining }) {
  const [profile, setProfile] = useState(() => (initial?.name ? initial : loadListenerProfile()) ?? {
    name: `Guest ${Math.floor(Math.random() * 90) + 10}`, color: available[0],
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const color = available.includes(profile.color) ? profile.color : available[0];

  return <form className="space-y-4" onSubmit={async (event) => {
    event.preventDefault();
    const next = { name: profile.name.trim(), color };
    if (!next.name || !color) return;
    setBusy(true);
    setFeedback(null);
    try {
      await onSave?.(next);
      saveListenerProfile(next);
      if (!joining) setFeedback({ saved: true });
    } catch (failure) { setFeedback({ error: failure.message }); }
    finally { setBusy(false); }
  }}>
    <h2 className="text-2xl font-bold text-green-900">Pick your name and colour</h2>
    <label className="block">Name<input className="mt-1 block min-h-12 w-full rounded-xl border border-green-200 px-3"
      required maxLength={32} value={profile.name}
      onChange={(event) => setProfile({ ...profile, name: event.target.value })} /></label>
    <fieldset>
      <legend>Colour</legend>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {Object.entries(listenerColours).map(([name, fill]) => (
          <button type="button" key={name} aria-pressed={color === name} disabled={!available.includes(name)}
            className="flex min-h-12 min-w-11 flex-col items-center gap-1 rounded-lg border border-transparent p-1 capitalize aria-pressed:border-green-800 disabled:opacity-45"
            onClick={() => setProfile({ ...profile, color: name })}>
            <span className="h-11 w-11 rounded-full" style={{ backgroundColor: fill }} aria-hidden="true" />
            {name}{!available.includes(name) && <small>Unavailable</small>}
          </button>
        ))}
      </div>
    </fieldset>
    {!available.length && <p role="status">All colours are taken. The room may be full.</p>}
    {feedback?.saved && <p role="status">Saved.</p>}
    {feedback?.error && <ErrorNotice>{feedback.error}</ErrorNotice>}
    <div className="flex flex-wrap gap-3">
      <button type="submit" className="min-h-12 rounded-xl bg-green-800 px-4 font-bold text-white disabled:opacity-50"
        disabled={busy || !color || !profile.name.trim()}>{joining ? 'Join' : 'Save profile'}</button>
      {onCancel && <button type="button" className="min-h-12 px-4" onClick={onCancel}>Cancel</button>}
    </div>
  </form>;
}
