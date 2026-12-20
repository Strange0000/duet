import React, { useRef, useState } from 'react';
import { Camera, Eye, EyeOff, Upload } from 'lucide-react';
import { API_URL } from '../services/apiClient';
import { loadListenerProfile, saveListenerProfile } from '../utils/listenerProfile';

const LOCAL_TOKEN_KEY = 'duet_local_auth_token';

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}

function resizeImageToDataUrl(file, size = 200) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Choose a valid JPG, PNG, or WebP photo.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export default function InstagramLocalAuth({ startMode = 'login', destination = '/studio' }) {
  const isSignup = startMode === 'signup';
  const fileRef = useRef(null);

  const [savedProfile, setSavedProfile] = useState(() => loadListenerProfile());
  const [step, setStep] = useState('form'); // 'form' | 'photo'
  const [pendingUser, setPendingUser] = useState(null);
  const [previewAvatar, setPreviewAvatar] = useState(null);

  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [googleHelp, setGoogleHelp] = useState(false);

  async function handleLogin(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/local-auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not log in.');
      try { localStorage.setItem(LOCAL_TOKEN_KEY, data.token); } catch { /* ignore */ }
      const existing = loadListenerProfile();
      const nextProfile = {
        name: data.user.name || data.user.username,
        username: data.user.username,
        color: existing?.color || data.user.color || 'purple',
        ...(existing?.avatar ? { avatar: existing.avatar } : {}),
      };
      saveListenerProfile(nextProfile);
      window.location.replace(destination);
    } catch (err) {
      setError(err.message || 'Incorrect username/email or password.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSignup(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/local-auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, fullName, username, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not create account.');
      try { localStorage.setItem(LOCAL_TOKEN_KEY, data.token); } catch { /* ignore */ }
      const nextProfile = {
        name: data.user.name || data.user.username,
        username: data.user.username,
        color: 'purple',
      };
      saveListenerProfile(nextProfile);
      setPendingUser(nextProfile);
      setPreviewAvatar(null);
      setStep('photo');
    } catch (err) {
      setError(err.message || 'Could not create account.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePhotoPick(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
      setError('Choose a JPG, PNG, or WebP photo.');
      return;
    }
    setError('');
    try {
      const dataUrl = await resizeImageToDataUrl(file, 200);
      setPreviewAvatar(dataUrl);
    } catch (err) {
      setError(err.message);
    }
  }

  function finishWithPhoto(includePhoto) {
    const base = pendingUser || savedProfile || { name: 'Listener', color: 'purple' };
    const next = {
      ...base,
      ...(includePhoto && previewAvatar ? { avatar: previewAvatar } : {}),
    };
    saveListenerProfile(next);
    window.location.replace(destination);
  }

  async function handleLogout() {
    const token = (() => { try { return localStorage.getItem(LOCAL_TOKEN_KEY); } catch { return null; } })();
    if (token) {
      fetch(`${API_URL}/api/local-auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    try {
      localStorage.removeItem(LOCAL_TOKEN_KEY);
      localStorage.removeItem('duet_listener_profile');
    } catch { /* ignore */ }
    setSavedProfile(null);
    setPendingUser(null);
    setPreviewAvatar(null);
    setStep('form');
    setNotice('You have logged out.');
  }

  // Step 2 after Sign up (or Change Photo): clean Instagram-style circular photo upload
  if (step === 'photo') {
    const active = pendingUser || savedProfile;
    return (
      <section className="duet-account-card ig-card ig-photo-step" aria-labelledby="ig-photo-heading">
        <div className="ig-photo-ring">
          {previewAvatar || active?.avatar ? (
            <img src={previewAvatar || active.avatar} alt="Profile preview" />
          ) : (
            <Camera size={32} aria-hidden="true" />
          )}
        </div>
        <h2 id="ig-photo-heading">Add a profile photo</h2>
        <p>Upload an image so friends recognize you in listening rooms.</p>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-label="Upload profile photo"
          onChange={handlePhotoPick}
        />
        <button type="button" className="ig-upload-btn" onClick={() => fileRef.current?.click()}>
          <Upload size={16} aria-hidden="true" />
          <span>{previewAvatar ? 'Choose a different photo' : 'Upload photo'}</span>
        </button>
        {error && <p className="ig-error" role="alert">{error}</p>}
        <button type="button" data-tone="primary" className="ig-primary-btn" onClick={() => finishWithPhoto(Boolean(previewAvatar))}>
          {previewAvatar ? 'Save photo & continue' : 'Continue to Studio'}
        </button>
        <button type="button" className="ig-text-btn" onClick={() => finishWithPhoto(false)}>
          Skip for now
        </button>
      </section>
    );
  }

  // Welcome-back signed-in card on /sign-in when user already has an active profile
  if (!isSignup && savedProfile && step === 'form' && !notice) {
    return (
      <section className="duet-account-card ig-card ig-welcome-card" aria-labelledby="ig-welcome-heading">
        <div className="ig-photo-ring">
          {savedProfile.avatar ? (
            <img src={savedProfile.avatar} alt={savedProfile.name} />
          ) : (
            <span>{(savedProfile.name || 'D')[0].toUpperCase()}</span>
          )}
        </div>
        <h2 id="ig-welcome-heading">{savedProfile.name}</h2>
        {savedProfile.username && <p className="ig-handle">@{savedProfile.username}</p>}
        <a className="studio-app-button ig-primary-btn" data-variant="primary" href={destination}>
          Continue as {savedProfile.name}
        </a>
        <div className="ig-welcome-actions ig-welcome-single">
          <button type="button" className="ig-danger-btn" data-tone="danger" onClick={() => void handleLogout()}>
            Log out
          </button>
        </div>
      </section>
    );
  }

  // Main Instagram-style Login or Sign Up card
  return (
    <section className="duet-account-card ig-card" aria-label={isSignup ? 'Sign up' : 'Log in'}>
      <button
        type="button"
        className="ig-google-btn"
        onClick={() => setGoogleHelp((v) => !v)}
      >
        <GoogleMark />
        <span>Continue with Google</span>
      </button>

      {googleHelp && (
        <div className="ig-google-help" role="status">
          <strong>Google Sign-In needs your OAuth credentials</strong>
          <p>
            Real Google login requires your own Google Cloud Client ID connected via Supabase. Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to <code>d:\files\duet\.env</code>, enable the Google provider in Supabase Auth, and restart the app.
          </p>
        </div>
      )}

      <div className="auth-divider"><span>OR</span></div>

      {isSignup ? (
        <form className="ig-form" onSubmit={handleSignup}>
          <input
            type="email"
            name="email"
            placeholder="Email address"
            aria-label="Email address"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <input
            type="text"
            name="fullName"
            placeholder="Full name"
            aria-label="Full name"
            autoComplete="name"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
          <input
            type="text"
            name="username"
            placeholder="Username"
            aria-label="Username"
            autoComplete="username"
            autoCapitalize="none"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value.replace(/\s+/g, '').toLowerCase())}
          />
          <div className="ig-password-wrap">
            <input
              type={showPassword ? 'text' : 'password'}
              name="password"
              placeholder="Password (min 6 characters)"
              aria-label="Password"
              autoComplete="new-password"
              minLength={6}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="ig-eye-btn"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
          {error && <p className="ig-error" role="alert">{error}</p>}
          <button type="submit" data-tone="primary" className="ig-primary-btn" disabled={busy}>
            {busy ? 'Creating account…' : 'Sign up'}
          </button>
        </form>
      ) : (
        <form className="ig-form" onSubmit={handleLogin}>
          <input
            type="text"
            name="identifier"
            placeholder="Username or email"
            aria-label="Username or email"
            autoComplete="username"
            autoCapitalize="none"
            required
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
          <div className="ig-password-wrap">
            <input
              type={showPassword ? 'text' : 'password'}
              name="password"
              placeholder="Password"
              aria-label="Password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="ig-eye-btn"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
          {error && <p className="ig-error" role="alert">{error}</p>}
          {notice && <p className="ig-notice" role="status">{notice}</p>}
          <button type="submit" data-tone="primary" className="ig-primary-btn" disabled={busy}>
            {busy ? 'Logging in…' : 'Log in'}
          </button>
        </form>
      )}
    </section>
  );
}
