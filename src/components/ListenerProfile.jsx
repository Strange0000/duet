import SignupProgress from './SignupProgress';
import React, { useEffect, useId, useRef, useState } from 'react';
import { listenerColours, loadListenerProfile, saveListenerProfile } from '../utils/listenerProfile';
import { supabaseUrl } from '../services/accountClient';
import AvatarCrop from './AvatarCrop';

const presets = Array.from({ length: 8 }, (_, index) => `preset-${index + 1}`);
const avatarLimit = 2 * 1024 * 1024;
const uploadError = 'Choose a JPG, PNG, or WebP photo under 2 MB.';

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

export default function ListenerProfile({ available = Object.keys(listenerColours), initial, onSave, onCancel, joining, onboarding, onboardingId, saveOnDevice = true, canUpload, social = false, editor = false }) {
  const showPreview = editor || social || onboarding;
  const draft = onboarding && history.state?.duetSetup?.id === onboardingId ? history.state.duetSetup : null;
  const [photoStep, setPhotoStep] = useState(Boolean(draft && location.hash === '#photo'));
  const stepHeading = useRef(null);
  const [showPresets, setShowPresets] = useState(false);
  useEffect(() => {
    if (!onboarding) return;
    const restore = () => setPhotoStep(location.hash === '#photo' && history.state?.duetSetup?.id === onboardingId);
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [onboarding, onboardingId]);
  useEffect(() => {
    if (onboarding) stepHeading.current?.focus();
  }, [onboarding, photoStep]);
  const [profile, setProfile] = useState(() => draft?.profile ?? initial ?? loadListenerProfile() ?? {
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
  const [genresInput, setGenresInput] = useState(() => draft?.genresInput ?? (initial?.genres?.join(', ') || ''));
  const genres = genresInput.split(',').map(value => value.trim()).filter(Boolean)
    .filter((value, index, all) => all.findIndex(other => other.toLowerCase() === value.toLowerCase()) === index);
  const username = (profile.username ?? '').trim().toLowerCase();
  const usernameInvalid = (onboarding || (social && (username || initial?.username))) && !/^[a-z0-9][a-z0-9_]{2,23}$/.test(username);
  const reason = busy ? (joining ? 'Joining the room…' : 'Saving your profile…')
    : !profile.name.trim() ? 'Enter a display name.' : !color ? 'Choose an available colour.'
    : usernameInvalid ? 'Choose a username with 3 to 24 letters, numbers or underscores.'
    : (social || onboarding) && (genres.length > 6 || genres.some((genre) => genre.length > 24)) ? 'Use up to six genres, 24 characters each.'
    : (social || onboarding) && (profile.bio ?? '').split('\n').length > 2 ? 'Keep your bio to two lines.' : '';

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

  return <><form className="listener-profile space-y-4" data-setup={onboarding ? (photoStep ? 'photo' : 'profile') : undefined} data-editor={showPreview || undefined} aria-busy={busy} onSubmit={async (event) => {
    event.preventDefault();
    if (reason) return;
    if (onboarding && !photoStep) {
      const state = { ...history.state, duetSetup: { id: onboardingId, profile, genresInput } };
      history.replaceState(state, '');
      history.pushState(state, '', '#photo');
      setFeedback('');
      setPhotoStep(true);
      return;
    }
    const next = { name: profile.name.trim(), color, ...(profile.avatar !== undefined ? { avatar: profile.avatar } : {}),
      ...((social || onboarding) && { genres, ...(username && { username }), bio: profile.bio ?? '' }) };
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
    } catch (failure) {
      setFeedback(failure.message);
      if (onboarding && photoStep && /username/i.test(failure.message)) history.back();
    }
    finally { setBusy(false); }
  }}>
    {!social && !editor && !onboarding && <h2 className="text-2xl font-bold">{joining ? 'Set up your room profile' : 'Listener profile'}</h2>}
    {onboarding && <>
      <SignupProgress step={photoStep ? 3 : 2} />
      <h2 ref={stepHeading} tabIndex={-1}>{photoStep ? 'Add a profile photo' : 'Set up your profile'}</h2>
      <p className="setup-intro">{photoStep ? 'Upload a photo, pick an avatar or keep your initial.' : 'Your name and music taste appear on your public profile.'}</p>
      {photoStep && <div className="setup-portrait" role="group" aria-label="Profile preview">
        {preview ? <img src={preview} alt="Selected profile photo" /> : profile.avatar ? <ListenerAvatar avatar={profile.avatar} /> : profile.name.trim()[0]?.toUpperCase()}
      </div>}
      {photoStep && <div className="setup-identity"><strong>{profile.name.trim()}</strong><span>@{username}</span></div>}
    </>}
    {showPreview && !onboarding && <div className="listener-preview" role="group" aria-label="Profile preview">
      <span className="listener-preview-picture">{preview ? <img src={preview} alt="" /> : profile.avatar
        ? <ListenerAvatar avatar={profile.avatar} /> : (profile.name.trim()[0] || '♪')}</span>
      <div><strong><ListenerDot color={color} />{profile.name.trim() || 'Your name'}</strong>
        {social && username && <span className="preview-handle">@{username}</span>}
        {social && profile.bio?.trim() && <p>{profile.bio}</p>}
        {social && genres.length > 0 && <small>{genres.join(' · ')}</small>}
      </div>
    </div>}
    {(!onboarding || photoStep) && <fieldset className="listener-picture-field space-y-2" disabled={busy}>
      <legend className={onboarding ? 'sr-only' : undefined}>Profile picture</legend>
      {onboarding && <button type="button" className="setup-presets-toggle" aria-expanded={showPresets} onClick={() => setShowPresets(!showPresets)}>Choose an avatar</button>}
      {(!onboarding || showPresets) && <div className="listener-avatar-options">
        {presets.map((avatar, index) => <button type="button" key={avatar}
          aria-label={`Picture ${index + 1}`} aria-pressed={!picture && profile.avatar === avatar}
          onClick={() => selectAvatar(avatar)}>
          <ListenerAvatar avatar={avatar} />
        </button>)}
        <button type="button" aria-pressed={!picture && !profile.avatar} onClick={() => selectAvatar(null)}>None</button>
      </div>}
      {!showPreview && (picture ? <div className="flex items-center gap-2">
        {preview && <img className="listener-avatar" src={preview} alt="" />} <span>Selected picture</span>
      </div> : profile.avatar?.startsWith('upload:') && <div className="flex items-center gap-2"><ListenerAvatar avatar={profile.avatar} /> Your uploaded picture</div>)}
      {canUpload && <label className="listener-upload">
        <span>{onboarding ? (picture ? 'Change photo' : 'Upload photo') : 'Choose a profile photo'}</span>
        <span id={pictureHint} className="listener-upload-hint">JPG, PNG or WebP · under 2 MB · crop to a square before saving</span>
        <input ref={pictureInput} type="file" accept="image/jpeg,image/png,image/webp" aria-describedby={pictureHint}
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            if (!file) return;
            if (!file.size || file.size >= avatarLimit || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
              input.value = '';
              setFeedback(uploadError);
              return;
            }
            setFeedback('');
            setCropSource(file);
          }} />
      </label>}
    </fieldset>}
    {(!onboarding || !photoStep) && <div className="listener-editor-details"><label className="block">{social || onboarding ? 'Display name' : 'Name'}<input className="listener-name"
      required maxLength={32} value={profile.name} autoComplete="nickname" disabled={busy}
      onChange={(event) => setProfile({ ...profile, name: event.target.value })} /></label>
    {(social || onboarding) && <>
      <label className="block">Username<input className="listener-name" name="username" disabled={busy}
        autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={24}
        value={profile.username ?? ''} onChange={event => { setFeedback(''); setProfile({ ...profile, username: event.target.value.replace(/^@/, '').toLowerCase() }); }} /></label>
      <small className="profile-help">Use 3–24 letters, numbers or underscores. Start with a letter or number.</small>
      <label className="block">Bio (optional)<textarea aria-label="Bio" className="listener-name" rows={2} maxLength={160}
        disabled={busy} value={profile.bio ?? ''} onChange={(event) => setProfile({ ...profile, bio: event.target.value })} />
        <small className="profile-help">Two lines max · {(profile.bio || '').length}/160</small></label>
      <label className="block">Favourite genres<input className="listener-name" disabled={busy} maxLength={150}
        value={genresInput} onChange={(event) => setGenresInput(event.target.value)} placeholder="Soul, indie, jazz" /></label>
      <p className="social-muted">Pick up to six or type your own, separated by commas.</p>
      <div className="genre-suggestions" role="group" aria-label="Suggested genres">
        {['Soul', 'Indie', 'Jazz', 'Hip-hop', 'Electronic', 'Rock', 'Pop', 'R&B', 'Bollywood'].map(genre => {
          const selected = genres.some(item => item.toLowerCase() === genre.toLowerCase());
          return <button type="button" key={genre} aria-pressed={selected} disabled={busy || (!selected && genres.length >= 6)}
            onClick={() => setGenresInput((selected ? genres.filter(item => item.toLowerCase() !== genre.toLowerCase()) : [...genres, genre]).join(', '))}>
            {genre}
          </button>;
        })}
      </div>
    </>}
    {!onboarding && <fieldset disabled={busy}>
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
    </fieldset>}
    </div>}
    {!available.length && <p role="status">All colours are taken. The room may be full.</p>}
    {feedback && <p role="status">{feedback}</p>}
    {reason && <p id={reasonId} role="status">{reason}</p>}
    <div className={showPreview ? 'social-edit-actions listener-editor-actions' : 'flex flex-wrap gap-3'}>
      {onboarding && photoStep && <button type="button" disabled={busy} onClick={() => { setFeedback(''); history.back(); }}>Back</button>}
      {!social && <button type="submit" data-tone="primary" aria-busy={busy} aria-describedby={reason ? reasonId : undefined}
        disabled={Boolean(reason)}>{busy ? (joining ? 'Joining…' : 'Saving…') : joining ? 'Join' : onboarding ? (photoStep ? 'Finish setup' : 'Next') : 'Save profile'}</button>}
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
