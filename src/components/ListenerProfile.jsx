import React, { useEffect, useId, useRef, useState } from 'react';
import { listenerColours, loadListenerProfile, saveListenerProfile } from '../utils/listenerProfile';
import { supabaseUrl } from '../services/accountClient';
import AvatarCrop from './AvatarCrop';

const presets = Array.from({ length: 8 }, (_, index) => `preset-${index + 1}`);
const uploadError = 'Choose a JPG, PNG, or WebP photo under 12 MB.';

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

export default function ListenerProfile({ available = Object.keys(listenerColours), initial, onSave, onCancel, joining, onboarding, saveOnDevice = true, canUpload, social = false }) {
  const [profile, setProfile] = useState(() => initial ?? loadListenerProfile() ?? {
    name: `Guest ${Math.floor(Math.random() * 90) + 10}`, color: available[0],
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [picture, setPicture] = useState(null);
  const [cropSource, setCropSource] = useState(null);
  const [preview, setPreview] = useState('');
  const pictureInput = useRef(null);
  const pictureHint = useId();
  const reasonId = useId();
  const color = available.includes(profile.color) ? profile.color : available[0];
  const [genresInput, setGenresInput] = useState(() => initial?.genres?.join(', ') || '');
  const genres = [...new Set(genresInput.split(',').map((value) => value.trim()).filter(Boolean))];
  const limitMb = social ? 2 : 12;
  const reason = busy ? (joining ? 'Joining the room…' : 'Saving your profile…')
    : !profile.name.trim() ? 'Enter a display name.' : !color ? 'Choose an available colour.'
    : social && (genres.length > 6 || genres.some((genre) => genre.length > 24)) ? 'Use up to six genres, 24 characters each.'
    : social && (profile.bio ?? '').split('\n').length > 2 ? 'Keep your bio to two lines.' : '';

  useEffect(() => {
    if (!picture) { setPreview(''); return; }
    const url = URL.createObjectURL(picture);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);

  function selectAvatar(avatar) {
    if (pictureInput.current) pictureInput.current.value = '';
    setPicture(null);
    setFeedback('');
    setProfile((previous) => ({ ...previous, avatar }));
  }

  return <><form className="listener-profile space-y-4" aria-busy={busy} onSubmit={async (event) => {
    event.preventDefault();
    if (reason) return;
    const next = { name: profile.name.trim(), color, ...(profile.avatar !== undefined ? { avatar: profile.avatar } : {}),
      ...(social && { bio: profile.bio ?? '', genres }) };
    if (!next.name || !color) {
      setFeedback('Enter a name and choose an available colour.');
      return;
    }
    setBusy(true);
    setFeedback('');
    try {
      const saved = await onSave?.(next, picture);
      if (saveOnDevice && saved !== false) saveListenerProfile(next);
      if (saved?.name) setProfile(saved);
      if (pictureInput.current) pictureInput.current.value = '';
      setPicture(null);
      if (!joining) setFeedback('Saved.');
    } catch (failure) { setFeedback(failure.message); }
    finally { setBusy(false); }
  }}>
    {!social && <h2 className="text-2xl font-bold">{joining ? 'Set up your room profile' : onboarding ? 'Set up your listener profile' : 'Listener profile'}</h2>}
    {onboarding && <p>Choose a picture and colour, then save your profile. You can change these in Settings.</p>}
    <fieldset className="space-y-2" disabled={busy}>
      <legend>Profile picture</legend>
      <div className="listener-avatar-options">
        {presets.map((avatar, index) => <button type="button" key={avatar}
          aria-label={`Picture ${index + 1}`} aria-pressed={!picture && profile.avatar === avatar}
          onClick={() => selectAvatar(avatar)}>
          <ListenerAvatar avatar={avatar} />
        </button>)}
        <button type="button" aria-pressed={!picture && !profile.avatar} onClick={() => selectAvatar(null)}>None</button>
      </div>
      {picture ? <div className="flex items-center gap-2">
        {preview && <img className="listener-avatar" src={preview} alt="" />} <span>Selected picture</span>
      </div> : profile.avatar?.startsWith('upload:') && <div className="flex items-center gap-2"><ListenerAvatar avatar={profile.avatar} /> Your uploaded picture</div>}
      {canUpload && <label className="listener-upload">
        <span>Choose a profile photo</span>
        <span id={pictureHint} className="listener-upload-hint">JPG, PNG or WebP · under {limitMb} MB · crop before saving</span>
        <input ref={pictureInput} type="file" accept="image/jpeg,image/png,image/webp" aria-describedby={pictureHint}
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            if (!file) return;
            if (!file.size || file.size >= limitMb * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
              input.value = '';
              setFeedback(social ? 'Choose a JPG, PNG, or WebP photo under 2 MB.' : uploadError);
              return;
            }
            setFeedback('');
            setCropSource(file);
          }} />
      </label>}
    </fieldset>
    <label className="block">{social ? 'Display name' : 'Name'}<input className="listener-name"
      required maxLength={32} value={profile.name} autoComplete="nickname" disabled={busy}
      onChange={(event) => setProfile({ ...profile, name: event.target.value })} /></label>
    {social && <>
      <label className="block">Bio<textarea className="listener-name" rows={2} maxLength={160}
        disabled={busy} value={profile.bio ?? ''} onChange={(event) => setProfile({ ...profile, bio: event.target.value })} /></label>
      <label className="block">Favourite genres<input className="listener-name" disabled={busy} maxLength={150}
        value={genresInput} onChange={(event) => setGenresInput(event.target.value)} placeholder="Soul, indie, jazz" /></label>
      <p className="social-muted">Separate genres with commas.</p>
    </>}
    <fieldset disabled={busy}>
      <legend>Colour</legend>
      <div className="listener-colour-options">
        {Object.entries(listenerColours).map(([name, fill]) => (
          <button type="button" key={name} aria-pressed={color === name} disabled={!available.includes(name)}
            className="listener-colour"
            onClick={() => setProfile({ ...profile, color: name })}>
            <span className="listener-colour-swatch" style={{ backgroundColor: fill }} aria-hidden="true" />
            {name}{!available.includes(name) && <small>Unavailable</small>}
          </button>
        ))}
      </div>
    </fieldset>
    {!available.length && <p role="status">All colours are taken. The room may be full.</p>}
    {feedback && <p role="status">{feedback}</p>}
    {reason && <p id={reasonId} role="status">{reason}</p>}
    <div className={social ? 'social-edit-actions' : 'flex flex-wrap gap-3'}>
      {!social && <button type="submit" data-tone="primary" aria-busy={busy} aria-describedby={reason ? reasonId : undefined}
        disabled={Boolean(reason)}>{busy ? (joining ? 'Joining…' : 'Saving…') : joining ? 'Join' : 'Save profile'}</button>}
      {onCancel && <button type="button" disabled={busy} onClick={onCancel}>Cancel</button>}
      {social && <button type="submit" data-tone="primary" disabled={Boolean(reason)} aria-describedby={reason ? reasonId : undefined}>
        {busy ? 'Saving…' : 'Save'}</button>}
    </div>
  </form>
    {cropSource && <AvatarCrop file={cropSource}
      onCancel={() => {
        if (pictureInput.current) pictureInput.current.value = '';
        setCropSource(null);
      }}
      onApply={(cropped) => { setPicture(cropped); setCropSource(null); }} />}
  </>;
}
