import React, { useEffect, useRef, useState } from 'react';
import { ClipboardPaste, Eye, EyeOff, Mail } from 'lucide-react';
import { accountClient, accountsAvailable, mayHaveSession } from '../services/accountClient';
import { API_URL } from '../services/apiClient';
import { NATIVE_AUTH_REDIRECT, clearPasswordRecoveryPending, markPasswordRecoveryPending, startNativeGoogleSignIn } from '../services/nativeAuth.js';
import { triggerNativeHaptic } from '../services/nativePlatform';
import './AndroidFirstScreen.css';

/* Android-app first screen (approved design v2, 2026-12-30).
   Rendered ONLY in the installed Android app (Capacitor native + android)
   at route '/'. The website landing page and the Tauri desktop build never
   render this component.
   One job: get the user in — Google, email, guest, or a room code.
   Returning signed-in users skip it (session check below + the guest flag
   handled by the caller). */

const AUTH_ERROR_MESSAGES = {
  email_not_confirmed: 'Confirm your email using the link in your inbox, then sign in.',
  invalid_credentials: 'That email and password don’t match. Try again or reset your password.',
  over_email_send_rate_limit: 'Email delivery is temporarily limited. Wait a little before trying again.',
};

function authErrorMessage(error) {
  return AUTH_ERROR_MESSAGES[error?.code]
    || error?.message
    || 'Sign-in is unavailable right now. Try again.';
}

/* Scoped boundary for this screen only: a render crash here shows a calm
   retry screen (never a white screen / full-app "Something went wrong")
   and reports the crash so it leaves a server-side record. This component
   only exists in the Android app, so web/desktop behaviour is unchanged. */
export class AndroidFirstScreenBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('Duet Android first-screen error:', error, info);
    try {
      fetch(`${API_URL}/api/error-reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: 'Android first screen render crash',
          platform: 'android',
          page: '/',
          errors: [{
            at: new Date().toISOString(),
            kind: 'render',
            message: String(error?.message || error || 'Unknown error').slice(0, 500),
            stack: String(info?.componentStack || error?.stack || '').slice(0, 1000),
            path: '/',
          }],
        }),
      }).catch(() => {});
    } catch { /* Reporting must never crash the fallback. */ }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="android-first-screen" data-state="error">
        <div className="afs-main">
          <img className="afs-logo" src="/duet-icon.svg" alt="" width="84" height="84" />
          <h1 className="afs-title">Duet</h1>
          <p className="afs-tagline" role="alert">
            Something went wrong opening Duet. We have noted the error — please try again.
          </p>
          <button type="button" className="afs-btn afs-btn-google" onClick={() => window.location.reload()}>
            Try again
          </button>
          {this.props.onGuest && (
            <button type="button" className="afs-btn afs-btn-glass" onClick={this.props.onGuest}>
              Continue as guest
            </button>
          )}
        </div>
      </main>
    );
  }
}

function GoogleMark() {
  return (
    <svg className="afs-google-mark" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
    </svg>
  );
}

export function AndroidFirstScreen({ initialError = '', onGuest, onJoinCode, onSignedIn }) {
  const [view, setView] = useState('choices'); // choices | email | join
  const [mode, setMode] = useState('login'); // login | signup | reset
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(initialError);
  const [showPassword, setShowPassword] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [checkingSession, setCheckingSession] = useState(() => mayHaveSession());
  // Bug 34: once the user starts interacting (taps into the email/join
  // form, types), a slow session check resolving later must not
  // navigate away mid-typing.
  const interactedRef = useRef(false);
  const markInteracted = () => { interactedRef.current = true; };

  // Returning signed-in user: skip the login screen entirely.
  useEffect(() => {
    if (!mayHaveSession()) { setCheckingSession(false); return undefined; }
    let active = true;
    const timer = setTimeout(() => { if (active) setCheckingSession(false); }, 4000);
    accountClient()
      ?.then(({ auth }) => auth.getSession())
      .then(({ data }) => {
        if (!active) return;
        // Bug 34: only auto-skip for a user who has not touched the
        // screen yet; if they are mid-email-typing, stay put (they can
        // sign in manually) instead of hijacking the form.
        if (data?.session && !interactedRef.current) onSignedIn?.();
        else setCheckingSession(false);
      })
      .catch(() => { if (active) setCheckingSession(false); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(work) {
    if (!accountsAvailable) {
      setNotice('Account sign-in is unavailable in this build. Continue as guest and try again later.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const { auth } = await accountClient();
      const result = await work(auth);
      if (result?.error) throw result.error;
      if (result?.data?.session) { onSignedIn?.(); return; }
      if (result?.message) setNotice(result.message);
    } catch (error) {
      setNotice(authErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const google = () => run((auth) => startNativeGoogleSignIn(auth));

  function submitEmail(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    return run(async (auth) => {
      if (mode === 'signup') {
        clearPasswordRecoveryPending();
        // Email confirmation must deep-link back into the app, not to the
        // WebView origin (https://localhost), which Supabase rejects.
        const result = await auth.signUp({
          email, password, options: { emailRedirectTo: NATIVE_AUTH_REDIRECT },
        });
        if (!result.error && !result.data?.session) {
          return { ...result, message: `Check your email to confirm your account. We sent a link to ${email}.` };
        }
        return result;
      }
      if (mode === 'reset') {
        const result = await auth.resetPasswordForEmail(email, { redirectTo: NATIVE_AUTH_REDIRECT });
        // PKCE reset callbacks carry only ?code=; remember the request
        // so the deep link lands on the set-new-password form.
        if (!result.error) markPasswordRecoveryPending();
        return { ...result, message: 'If an account exists for that address, check your email for a reset link.' };
      }
      return auth.signInWithPassword({ email, password });
    });
  }

  function submitJoin(event) {
    event.preventDefault();
    triggerNativeHaptic();
    // Bug 35: pasted "ABC-234" / "abc 234" normalizes to ABC234;
    // anything else (e.g. "!!!!!!") gets a clear error.
    const code = joinCode.replace(/[\s-]/g, '').toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) {
      setJoinError('Enter the 6-character room code — letters and numbers only, like ABC234.');
      return;
    }
    setJoinError('');
    onJoinCode?.(code);
  }

  async function pasteJoinCode() {
    triggerNativeHaptic();
    markInteracted();
    try {
      const text = await navigator.clipboard?.readText?.();
      const raw = String(text ?? '').trim();
      const urlMatch = raw.match(/\/room\/([A-Za-z2-9-]{6,9})(?:[/?#\s]|$)/i);
      const source = urlMatch ? urlMatch[1] : raw;
      const cleaned = source.replace(/[\s-]/g, '').toUpperCase().slice(0, 6);
      if (!cleaned) {
        setJoinError('Nothing found on your clipboard — type the 6-character code.');
        return;
      }
      setJoinCode(cleaned);
      setJoinError('');
    } catch {
      setJoinError('Clipboard access isn’t available — type or long-press Paste inside the box.');
    }
  }

  const normalizedJoinLength = joinCode.replace(/[\s-]/g, '').length;

  if (checkingSession) {
    return (
      <main className="android-first-screen" aria-busy="true">
        <div className="afs-main">
          <img className="afs-logo" src="/duet-icon.svg" alt="" width="84" height="84" />
          <h1 className="afs-title">Duet</h1>
          <p className="afs-tagline" role="status">Opening Duet…</p>
        </div>
      </main>
    );
  }

  return (
    <main className="android-first-screen" onPointerDownCapture={markInteracted} onClickCapture={markInteracted} onKeyDownCapture={markInteracted} onInputCapture={markInteracted} onFocusCapture={markInteracted}>
      <div className="afs-main">
        <img className="afs-logo" src="/duet-icon.svg" alt="Duet logo" width="84" height="84" />
        <h1 className="afs-title">Duet</h1>
        <p className="afs-tagline">One song. Same second. <br />Listen together with your people.</p>

        {notice && <p className="afs-notice" role="status">{notice}</p>}

        {view === 'choices' && (
          <div className="afs-actions">
            <button type="button" className="afs-btn afs-btn-google" disabled={busy} onClick={() => { triggerNativeHaptic(); google(); }}>
              <GoogleMark /> {busy ? 'Please wait…' : 'Continue with Google'}
            </button>
            <button
              type="button" className="afs-btn afs-btn-glass" disabled={busy}
              onClick={() => { triggerNativeHaptic(); setNotice(''); setView('email'); }}
            >
              <Mail size={19} aria-hidden="true" /> Continue with email
            </button>
            <button type="button" className="afs-btn afs-btn-glass" disabled={busy} onClick={() => { triggerNativeHaptic(); onGuest?.(); }}>
              Continue as guest
            </button>
            <div className="afs-or" aria-hidden="true"><span>OR</span></div>
            <button
              type="button" className="afs-join-link" disabled={busy}
              onClick={() => { triggerNativeHaptic(); setNotice(''); setView('join'); }}
            >
              Join a room with code
              <small>Got an invite code? Jump straight in.</small>
            </button>
          </div>
        )}

        {view === 'email' && (
          <form className="afs-form" onSubmit={submitEmail} aria-busy={busy}>
            <h2 className="afs-form-title">
              {mode === 'signup' ? 'Create your account' : mode === 'reset' ? 'Reset password' : 'Sign in with email'}
            </h2>
            <label className="afs-field">
              Email
              <input required name="email" type="email" autoComplete="email" inputMode="email" />
            </label>
            {mode !== 'reset' && (
              <label className="afs-field">
                Password
                <span className="afs-password">
                  <input
                    required name="password" type={showPassword ? 'text' : 'password'}
                    minLength={mode === 'signup' ? 8 : undefined}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  />
                  <button
                    type="button" className="afs-password-toggle"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                  </button>
                </span>
                {mode === 'signup' && <small>Use at least 8 characters.</small>}
              </label>
            )}
            <button type="submit" className="afs-btn afs-btn-google" disabled={busy}>
              {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Sign in'}
            </button>
            {mode === 'login' && (
              <button type="button" className="afs-text-btn" disabled={busy} onClick={() => { setNotice(''); setMode('reset'); }}>
                Forgot password?
              </button>
            )}
            <button
              type="button" className="afs-text-btn" disabled={busy}
              onClick={() => { setNotice(''); setMode('login'); setView('choices'); }}
            >
              Back
            </button>
          </form>
        )}

        {view === 'join' && (
          <form className="afs-form" onSubmit={submitJoin}>
            <h2 className="afs-form-title">Join a room</h2>
            <label className="afs-field">
              <span className="afs-field-head">
                <span>Room code</span>
                <span className="afs-code-count" aria-hidden="true">{Math.min(6, normalizedJoinLength)}/6</span>
              </span>
              <span className="afs-code-row">
                <input
                  required value={joinCode} maxLength={8} autoCapitalize="characters"
                  autoComplete="off" spellCheck="false" placeholder="ABC234"
                  className="afs-code-input"
                  onChange={(event) => { setJoinCode(event.target.value.toUpperCase()); setJoinError(''); }}
                />
                <button type="button" className="afs-paste-btn" onClick={pasteJoinCode} aria-label="Paste room code">
                  <ClipboardPaste size={17} aria-hidden="true" />
                  <span>Paste</span>
                </button>
              </span>
            </label>
            {joinError && <p className="afs-notice" role="alert">{joinError}</p>}
            <button type="submit" className="afs-btn afs-btn-google">Join room</button>
            <button type="button" className="afs-text-btn" onClick={() => setView('choices')}>Back</button>
          </form>
        )}
      </div>

      <footer className="afs-footer">
        {mode === 'signup' && view === 'email' ? (
          <span>Already have an account?{' '}
            <button type="button" className="afs-footer-btn" onClick={() => { setNotice(''); setMode('login'); }}>
              Sign in
            </button>
          </span>
        ) : (
          <span>New to Duet?{' '}
            <button
              type="button" className="afs-footer-btn"
              onClick={() => { setNotice(''); setMode('signup'); setView('email'); }}
            >
              Create account
            </button>
          </span>
        )}
        <p className="afs-terms">
          By continuing you agree to Duet&apos;s{' '}
          <a href="https://duet-music-app.pages.dev/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
        </p>
      </footer>
    </main>
  );
}

export default function AndroidFirstScreenWithBoundary(props) {
  return (
    <AndroidFirstScreenBoundary onGuest={props.onGuest}>
      <AndroidFirstScreen {...props} />
    </AndroidFirstScreenBoundary>
  );
}
