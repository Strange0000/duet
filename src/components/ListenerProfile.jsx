import SignupProgress from './SignupProgress';
import React, { useEffect, useId, useRef, useState } from 'react';
import { Camera, Trash2 } from 'lucide-react';
import {
  DEFAULT_LISTENER_COLOR,
  listenerColours,
  loadListenerProfile,
  resizeAvatarToDataUrl,
  saveListenerProfile,
} from '../utils/listenerProfile';
import { supabaseUrl } from '../services/accountClient';
import AvatarCrop from './AvatarCrop';

const avatarLimit = 2 * 1024 * 1024;
const uploadError = 'Choose a JPG, PNG, or WebP photo under 2 MB.';

export function ListenerAvatar({ avatar }) {
  if (typeof avatar === 'string' && /^https:\/\//.test(avatar)) return <img className="listener-avatar" src={avatar} alt="" referrerPolicy="no-referrer" />;
  const upload = /^upload:([a-f\d-]{36}):(\d+)$/i.exec(avatar ?? '');
  if (upload && supabaseUrl) {
    return <img className="listener-avatar" src={`${supabaseUrl}/storage/v1/object/public/avatars/${upload[1]}/avatar.webp?v=${upload[2]}`} alt="" />;
  }
  if (typeof avatar === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(avatar)) {
    return <img className="listener-avatar" src={avatar} alt="" />;
  }
  return null;
}

export function ListenerDot({ color }) {
  const fill = Object.hasOwn(listenerColours, color) ? listenerColours[color] : null;
  return fill && <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full align-middle [margin-inline-end:0.35rem]"
    style={{ backgroundColor: fill }} aria-hidden="true" />;
}

export default function ListenerProfile({
  available = Object.keys(listenerColours),
  initial,
  onSave,
  onCancel,
  joining,
  onboarding,
  onboardingId,
  saveOnDevice = true,
  canUpload,
  social = false,
  editor = false,
}) {
  const showInstagramEditor = editor || social;
  const draft = onboarding && history.state?.duetSetup?.id === onboardingId ? history.state.duetSetup : null;
  const [photoStep, setPhotoStep] = useState(Boolean(draft && location.hash === '#photo'));
  const stepHeading = useRef(null);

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
    name: `Guest ${Math.floor(Math.random() * 90) + 10}`,
    color: available.includes(DEFAULT_LISTENER_COLOR) ? DEFAULT_LISTENER_COLOR : available[0] || DEFAULT_LISTENER_COLOR,
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [picture, setPicture] = useState(null);
  const [cropSource, setCropSource] = useState(null);
  const [preview, setPreview] = useState('');
  const pictureInput = useRef(null);
  const pictureHint = useId();
  const reasonId = useId();

  const color = (available.includes(profile.color) ? profile.color : (available.includes(DEFAULT_LISTENER_COLOR) ? DEFAULT_LISTENER_COLOR : available[0])) || DEFAULT_LISTENER_COLOR;
  const [genresInput, setGenresInput] = useState(() => draft?.genresInput ?? (initial?.genres?.join(', ') || ''));
  const genres = genresInput.split(',').map((value) => value.trim()).filter(Boolean)
    .filter((value, index, all) => all.findIndex((other) => other.toLowerCase() === value.toLowerCase()) === index);
  const username = (profile.username ?? '').trim().replace(/^@/, '').toLowerCase();
  const usernameInvalid = (onboarding || ((social || editor) && username)) && !/^[a-z0-9][a-z0-9_]{2,23}$/.test(username);

  const reason = busy ? (joining ? 'Joining the room…' : 'Saving your profile…')
    : !profile.name.trim() ? 'Enter a display name.'
      : usernameInvalid ? 'Choose a username with 3 to 24 letters, numbers, or underscores.'
        : (social || onboarding) && (genres.length > 6 || genres.some((genre) => genre.length > 24)) ? 'Use up to six genres, 24 characters each.'
          : (profile.bio ?? '').split('\n').length > 3 ? 'Keep your bio to three lines.' : '';

  useEffect(() => {
    if (!picture) { setPreview(''); return; }
    const url = URL.createObjectURL(picture);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);

  async function handleFileSelect(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (!file.size || file.size >= avatarLimit || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      input.value = '';
      setFeedback(uploadError);
      return;
    }
    setFeedback('');
    if (canUpload) {
      setCropSource(file);
      return;
    }
    try {
      const dataUrl = await resizeAvatarToDataUrl(file, 200);
      setPicture(null);
      setProfile((previous) => ({ ...previous, avatar: dataUrl }));
      input.value = '';
    } catch (error) {
      setFeedback(error.message || uploadError);
      input.value = '';
    }
  }

  function removePhoto() {
    if (pictureInput.current) pictureInput.current.value = '';
    setPicture(null);
    setFeedback('');
    setProfile((previous) => ({ ...previous, avatar: null }));
  }

  const avatarSrc = preview || (typeof profile.avatar === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(profile.avatar) ? profile.avatar : null);
  const hasPhoto = Boolean(preview || profile.avatar);

  // Clean Instagram-style Edit Profile form for local & cloud editors
  if (showInstagramEditor && !onboarding) {
    return <>
      <form className="ig-edit-form" aria-busy={busy} onSubmit={async (event) => {
        event.preventDefault();
        if (reason) return;
        const next = {
          name: profile.name.trim(),
          color,
          ...(profile.avatar !== undefined ? { avatar: profile.avatar } : {}),
          ...(username ? { username } : {}),
          bio: (profile.bio ?? '').trim(),
          ...(social ? { genres } : {}),
        };
        setBusy(true);
        setFeedback('');
        try {
          const saved = await onSave?.(next, picture);
          if (saveOnDevice && saved !== false) saveListenerProfile(next);
          if (saved?.name) setProfile(saved);
          if (pictureInput.current) pictureInput.current.value = '';
          setPicture(null);
          setFeedback('Profile saved.');
        } catch (failure) {
          setFeedback(failure.message);
        } finally {
          setBusy(false);
        }
      }}>
        <div className="ig-edit-photo-card">
          <div className="ig-edit-avatar-wrap">
            {avatarSrc ? <img className="ig-edit-avatar" src={avatarSrc} alt="Profile preview" />
              : profile.avatar?.startsWith('upload:') ? <span className="ig-edit-avatar"><ListenerAvatar avatar={profile.avatar} /></span>
                : <span className="ig-edit-avatar ig-edit-avatar-fallback">{(profile.name.trim()[0] || 'D').toUpperCase()}</span>}
          </div>
          <div className="ig-edit-photo-meta">
            <strong>{profile.name.trim() || 'Your name'}</strong>
            <span>{username ? `@${username}` : 'Add a @username below'}</span>
          </div>
          <div className="ig-edit-photo-actions">
            <label className="ig-photo-upload-btn">
              <Camera size={15} aria-hidden="true" />
              <span>{hasPhoto ? 'Change photo' : 'Upload photo'}</span>
              <input ref={pictureInput} type="file" accept="image/jpeg,image/png,image/webp" aria-describedby={pictureHint} onChange={handleFileSelect} disabled={busy} />
            </label>
            {hasPhoto && (
              <button type="button" className="ig-photo-remove-btn" onClick={removePhoto} disabled={busy}>
                <Trash2 size={14} aria-hidden="true" />
                Remove photo
              </button>
            )}
          </div>
          <span id={pictureHint} className="sr-only">JPG, PNG, or WebP under 2 MB.</span>
        </div>

        <div className="ig-edit-fields">
          <label className="ig-field">
            <span>Name</span>
            <input
              type="text"
              required
              maxLength={32}
              value={profile.name}
              autoComplete="nickname"
              placeholder="Your display name"
              disabled={busy}
              onChange={(event) => setProfile({ ...profile, name: event.target.value })}
            />
          </label>

          <label className="ig-field">
            <span>Username</span>
            <div className="ig-handle-input">
              <span aria-hidden="true">@</span>
              <input
                type="text"
                name="username"
                maxLength={24}
                value={profile.username ?? ''}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="your_username"
                disabled={busy}
                onChange={(event) => {
                  setFeedback('');
                  setProfile({ ...profile, username: event.target.value.replace(/^@/, '').toLowerCase() });
                }}
              />
            </div>
            <small>3–24 letters, numbers, or underscores.</small>
          </label>

          <label className="ig-field">
            <span>Bio</span>
            <textarea
              aria-label="Bio"
              rows={3}
              maxLength={160}
              placeholder="What are you listening to lately?"
              disabled={busy}
              value={profile.bio ?? ''}
              onChange={(event) => setProfile({ ...profile, bio: event.target.value })}
            />
            <small>{(profile.bio || '').length}/160</small>
          </label>

          {social && (
            <label className="ig-field">
              <span>Favourite genres</span>
              <input
                type="text"
                maxLength={150}
                value={genresInput}
                disabled={busy}
                onChange={(event) => setGenresInput(event.target.value)}
                placeholder="Soul, indie, jazz"
              />
              <small>Up to six genres, separated by commas.</small>
            </label>
          )}
        </div>

        {feedback && <p className="ig-edit-feedback" role="status">{feedback}</p>}
        {reason && <p id={reasonId} className="ig-edit-reason" role="status">{reason}</p>}

        <div className="ig-edit-actions">
          {onCancel && <button type="button" className="ig-btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>}
          <button
            type="submit"
            className="ig-btn-primary"
            aria-busy={busy}
            aria-describedby={reason ? reasonId : undefined}
            disabled={Boolean(reason)}
          >
            {busy ? 'Saving…' : 'Save changes'}
          </button>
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

  return <>
    <form className="listener-profile space-y-4" data-setup={onboarding ? (photoStep ? 'photo' : 'profile') : undefined} aria-busy={busy} onSubmit={async (event) => {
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
      const next = {
        name: profile.name.trim(),
        color,
        ...(profile.avatar !== undefined ? { avatar: profile.avatar } : {}),
        ...(onboarding && { genres, ...(username && { username }), bio: profile.bio ?? '' }),
      };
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
      } finally {
        setBusy(false);
      }
    }}>
      {!onboarding && <h2 className="text-2xl font-bold">{joining ? 'Set up your room profile' : 'Listener profile'}</h2>}
      {onboarding && <>
        <SignupProgress step={photoStep ? 3 : 2} />
        <h2 ref={stepHeading} tabIndex={-1}>{photoStep ? 'Add a profile photo' : 'Set up your profile'}</h2>
        <p className="setup-intro">{photoStep ? 'Upload a photo or keep your initial.' : 'Your name and music taste appear on your public profile.'}</p>
        {photoStep && <div className="setup-portrait" role="group" aria-label="Profile preview">
          {preview ? <img src={preview} alt="Selected profile photo" /> : profile.avatar ? <ListenerAvatar avatar={profile.avatar} /> : profile.name.trim()[0]?.toUpperCase()}
        </div>}
        {photoStep && <div className="setup-identity"><strong>{profile.name.trim()}</strong><span>@{username}</span></div>}
      </>}

      {(!onboarding || photoStep) && canUpload && (
        <fieldset className="listener-picture-field space-y-2" disabled={busy}>
          <legend className="sr-only">Profile picture</legend>
          <label className="listener-upload">
            <span>{picture ? 'Change photo' : 'Upload photo'}</span>
            <span id={pictureHint} className="listener-upload-hint">JPG, PNG or WebP · under 2 MB</span>
            <input ref={pictureInput} type="file" accept="image/jpeg,image/png,image/webp" aria-describedby={pictureHint} onChange={handleFileSelect} />
          </label>
          {hasPhoto && <button type="button" onClick={removePhoto}>Remove photo</button>}
        </fieldset>
      )}

      {(!onboarding || !photoStep) && (
        <div className="listener-editor-details">
          <label className="block">
            {onboarding ? 'Display name' : 'Name'}
            <input className="listener-name" required maxLength={32} value={profile.name} autoComplete="nickname" disabled={busy}
              onChange={(event) => setProfile({ ...profile, name: event.target.value })} />
          </label>
          {onboarding && <>
            <label className="block">Username<input className="listener-name" name="username" disabled={busy}
              autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={24}
              value={profile.username ?? ''} onChange={(event) => { setFeedback(''); setProfile({ ...profile, username: event.target.value.replace(/^@/, '').toLowerCase() }); }} /></label>
            <small className="profile-help">Use 3–24 letters, numbers or underscores. Start with a letter or number.</small>
            <label className="block">Bio (optional)<textarea aria-label="Bio" className="listener-name" rows={2} maxLength={160}
              disabled={busy} value={profile.bio ?? ''} onChange={(event) => setProfile({ ...profile, bio: event.target.value })} /></label>
            <label className="block">Favourite genres<input className="listener-name" disabled={busy} maxLength={150}
              value={genresInput} onChange={(event) => setGenresInput(event.target.value)} placeholder="Soul, indie, jazz" /></label>
            <div className="genre-suggestions" role="group" aria-label="Suggested genres">
              {['Soul', 'Indie', 'Jazz', 'Hip-hop', 'Electronic', 'Rock', 'Pop', 'R&B', 'Bollywood'].map((genre) => {
                const selected = genres.some((item) => item.toLowerCase() === genre.toLowerCase());
                return <button type="button" key={genre} aria-pressed={selected} disabled={busy || (!selected && genres.length >= 6)}
                  onClick={() => setGenresInput((selected ? genres.filter((item) => item.toLowerCase() !== genre.toLowerCase()) : [...genres, genre]).join(', '))}>
                  {genre}
                </button>;
              })}
            </div>
          </>}
          {joining && (
            <fieldset disabled={busy}>
              <legend>Room tag</legend>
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
          )}
        </div>
      )}

      {feedback && <p role="status">{feedback}</p>}
      {reason && <p id={reasonId} role="status">{reason}</p>}
      <div className="flex flex-wrap gap-3">
        {onboarding && photoStep && <button type="button" disabled={busy} onClick={() => { setFeedback(''); history.back(); }}>Back</button>}
        <button type="submit" data-tone="primary" aria-busy={busy} aria-describedby={reason ? reasonId : undefined}
          disabled={Boolean(reason)}>{busy ? (joining ? 'Joining…' : 'Saving…') : joining ? 'Join' : onboarding ? (photoStep ? 'Finish setup' : 'Next') : 'Save profile'}</button>
        {onCancel && <button type="button" disabled={busy} onClick={onCancel}>Cancel</button>}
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
