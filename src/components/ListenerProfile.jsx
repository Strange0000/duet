import React, { useState } from 'react';
import { listenerColours, loadListenerProfile, saveListenerProfile } from '../utils/listenerProfile';
import { supabaseUrl } from '../services/accountClient';

const presets = Array.from({ length: 8 }, (_, index) => `preset-${index + 1}`);
const uploadError = 'Please choose a square JPG, PNG, or WebP image under 2 MB.';

export function ListenerAvatar({ avatar }) {
  const upload = /^upload:([a-f\d-]{36}):(\d+)$/i.exec(avatar ?? '');
  if (upload && supabaseUrl) {
    return <img className="listener-avatar" src={`${supabaseUrl}/storage/v1/object/public/avatars/${upload[1]}/avatar.webp?v=${upload[2]}`} alt="" />;
  }
  if (!presets.includes(avatar)) return null;
  return <span className="listener-avatar listener-avatar-preset" data-preset={avatar} aria-hidden="true" />;
}

export function ListenerDot({ color }) {
  const fill = Object.hasOwn(listenerColours, color) ? listenerColours[color] : null;
  return fill && <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full align-middle [margin-inline-end:0.35rem]"
    style={{ backgroundColor: fill }} aria-hidden="true" />;
}

export default function ListenerProfile({ available = Object.keys(listenerColours), initial, onSave, onCancel, joining, saveOnDevice = true, onUpload }) {
  const [profile, setProfile] = useState(() => (initial?.name ? initial : loadListenerProfile()) ?? {
    name: `Guest ${Math.floor(Math.random() * 90) + 10}`, color: available[0],
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const color = available.includes(profile.color) ? profile.color : available[0];

  return <form className="space-y-4" onSubmit={async (event) => {
    event.preventDefault();
    const next = { name: profile.name.trim(), color, ...(profile.avatar !== undefined ? { avatar: profile.avatar } : {}) };
    if (!next.name || !color) return;
    setBusy(true);
    setFeedback('');
    try {
      const saveGuestProfile = await onSave?.(next);
      if (saveOnDevice && saveGuestProfile !== false) saveListenerProfile(next);
      if (!joining) setFeedback('Saved.');
    } catch (failure) { setFeedback(failure.message); }
    finally { setBusy(false); }
  }}>
    <h2 className="text-2xl font-bold text-green-900">{joining ? 'Set up your room profile' : 'Listener profile'}</h2>
    <fieldset className="space-y-2">
      <legend>Profile picture</legend>
      <div className="listener-avatar-options">
        {presets.map((avatar, index) => <button type="button" key={avatar}
          aria-label={`Picture ${index + 1}`} aria-pressed={profile.avatar === avatar}
          onClick={() => setProfile({ ...profile, avatar })}>
          <ListenerAvatar avatar={avatar} />
        </button>)}
        <button type="button" aria-pressed={!profile.avatar} onClick={() => setProfile({ ...profile, avatar: null })}>None</button>
      </div>
      {profile.avatar?.startsWith('upload:') && <div className="flex items-center gap-2"><ListenerAvatar avatar={profile.avatar} /> Your uploaded picture</div>}
      {onUpload && <label className="block">Upload a square picture
        <input type="file" className="block max-w-full" accept="image/jpeg,image/png,image/webp" disabled={busy}
          onChange={async (event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            input.value = '';
            if (!file) return;
            if (file.size >= 2 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
              setFeedback(uploadError);
              return;
            }
            setBusy(true);
            setFeedback('');
            try {
              const avatar = await onUpload(file);
              setProfile((previous) => ({ ...previous, avatar }));
              setFeedback('Picture saved.');
            } catch (failure) { setFeedback(failure.message); }
            finally { setBusy(false); }
          }} />
      </label>}
    </fieldset>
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
    {feedback && <p role="status">{feedback}</p>}
    <div className="flex flex-wrap gap-3">
      <button type="submit" className="min-h-12 rounded-xl bg-green-800 px-4 font-bold text-white disabled:opacity-50"
        disabled={busy || !color || !profile.name.trim()}>{joining ? 'Join' : 'Save profile'}</button>
      {onCancel && <button type="button" className="min-h-12 px-4" onClick={onCancel}>Cancel</button>}
    </div>
  </form>;
}
