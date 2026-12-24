import SignupProgress from './SignupProgress';
import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Eye, EyeOff, MailCheck } from 'lucide-react';
import { accountClient, accountsAvailable, onAccountProfileSaved, requestAccount, saveAccountProfile } from '../services/accountClient';
import ListenerProfile, { ListenerAvatar, ListenerDot } from './ListenerProfile';
import { localPreview } from '../services/apiClient';
import InstagramLocalAuth from './InstagramLocalAuth';
import { DESKTOP_AUTH_REDIRECT, isDesktopApp } from '../desktop/desktop.js';

export function consumeAdminReturn() {
  try {
    const raw = sessionStorage.getItem('duet-admin-return');
    sessionStorage.removeItem('duet-admin-return');
    if (!raw) return null;
    const saved = JSON.parse(raw);
    const { started, path } = typeof saved === 'number' ? { started: saved, path: '/admin' } : saved;
    const age = Date.now() - started;
    if (age >= 0 && age < 900000 && /^\/admin(?:\/[a-z]+)?(?:\?post=[^#]*)?$/.test(path)) return path;
  } catch { /* Sign-in can continue without session storage. */ }
  return null;
}

function initialProfile(user) {
  const metadata = user.user_metadata ?? {};
  const name = metadata.display_name || metadata.full_name || metadata.name;
  return { name: typeof name === 'string' && name !== user.email ? name.trim().slice(0, 32) : '', color: 'purple' };
}

export default function AccountProfile({ startMode = 'login', page = false, accountReturn = null, settings = false }) {
  const [session, setSession] = useState(null);
  const [loaded, setLoaded] = useState(!accountsAvailable);
  const [profile, setProfile] = useState(null);
  const [mode, setMode] = useState(() => accountReturn?.recovery ? 'recovery' : startMode);
  const [email, setEmail] = useState(() => page && location.pathname.endsWith('/details') ? history.state?.duetEmail || '' : '');
  const accountRoute = startMode === 'signup' ? '/sign-up' : '/sign-in';
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmationEmail, setConfirmationEmail] = useState('');
  const [notice, setNotice] = useState(accountReturn?.error || '');
  const [profileError, setProfileError] = useState('');
  const [retry, setRetry] = useState(0);
  const identity = useRef(null);
  const blockStoredSession = useRef(Boolean(accountReturn?.error));
  const acceptedReturn = useRef(false);
  const redirecting = useRef(false);
  const token = session?.access_token;
  const id = session?.user.id;
  const account = profile?.id === id ? profile : null;

  useEffect(() => {
    if (!page) return;
    const updateStep = () => {
      setMode(current => current === 'reset' ? startMode : current);
      setShowPassword(false);
      setConfirmationEmail('');
      setNotice('');
      setEmail(location.pathname.endsWith('/details') ? history.state?.duetEmail || '' : '');
    };
    window.addEventListener('popstate', updateStep);
    return () => window.removeEventListener('popstate', updateStep);
  }, [page, startMode]);

  useEffect(() => {
    if (!page || !session || !account?.profile || mode === 'recovery' || redirecting.current) return;
    redirecting.current = true;
    const destination = consumeAdminReturn() ?? accountReturn?.destination ?? '/studio';
    window.location.replace(destination);
  }, [page, session, account?.profile, mode, accountReturn]);

  function showSession(next) {
    const nextId = next?.user.id ?? null;
    if (identity.current !== nextId) {
      identity.current = nextId;
      setProfile(null);
      setProfileError('');
      setNotice('');
    }
    setSession(next);
    setLoaded(true);
  }

  useEffect(() => {
    if (!accountsAvailable) return;
    let active = true;
    let subscription;
    function rejectReturn() {
      blockStoredSession.current = true;
      setLoaded(true);
      setMode('login');
      setNotice('This sign-in link didn’t work. Try signing in again.');
      window.history.replaceState(null, '', '/sign-in');
    }
    accountClient().then(async ({ auth }) => {
      if (accountReturn && !accountReturn.error && !acceptedReturn.current) {
        const { error } = await auth.initialize();
        if (!active) return;
        // A failed return can leave a prior account in Supabase's storage.
        if (error || (accountReturn.hasCode && new URLSearchParams(location.search).has('code'))) rejectReturn();
      }
      if (!active) return;
      subscription = auth.onAuthStateChange((event, next) => {
        if (blockStoredSession.current) { setLoaded(true); return; }
        if (accountReturn && !acceptedReturn.current) {
          if (!next || (accountReturn.incomingToken && next.access_token !== accountReturn.incomingToken)) {
            rejectReturn();
            return;
          }
          acceptedReturn.current = true;
        }
        if (event === 'PASSWORD_RECOVERY') setMode('recovery');
        if (event === 'SIGNED_OUT') setMode('login');
        showSession(next);
      }).data.subscription;
    }).catch(() => {
      if (active) { setLoaded(true); setNotice('Sign-in is unavailable right now.'); }
    });
    return () => { active = false; subscription?.unsubscribe(); };
  }, [accountReturn]);

  useEffect(() => {
    if (!token) return;
    // Instant profile: show last cached copy immediately, refresh in background.
    try {
      const cached = JSON.parse(localStorage.getItem('duet-profile-cache-' + id) || 'null');
      if (cached?.profile) setProfile({ ...cached, id });
    } catch { /* no cache */ }
    const controller = new AbortController();
    setProfileError('');
    requestAccount(token, 'profile', { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted || identity.current !== id) return;
      if (result.accountId && result.accountId !== id) {
        setProfileError('Your sign-in changed. Reload this page to continue.');
        return;
      }
      setProfile({ ...result, id });
      try { localStorage.setItem('duet-profile-cache-' + id, JSON.stringify(result)); } catch { /* storage full */ }
    }).catch((error) => {
      if (!controller.signal.aborted && identity.current === id) setProfileError(error.message);
    });
    return () => controller.abort();
  }, [token, id, retry]);

  useEffect(() => id ? onAccountProfileSaved((accountId) => {
    if (accountId === id) setRetry((attempt) => attempt + 1);
  }) : undefined, [id]);

  async function run(work) {
    setBusy(true);
    setNotice('');
    try {
      const { auth } = await accountClient();
      const { error, message, data } = await work(auth);
      if (error) throw error;
      if (data?.session) {
        blockStoredSession.current = false;
        acceptedReturn.current = true;
        showSession(data.session);
      }
      if (message) setNotice(message);
    } catch (error) {
      const message = {
        email_not_confirmed: 'Confirm your email using the link in your inbox, then sign in.',
        invalid_credentials: 'That email and password don’t match. Try again or reset your password.',
        over_email_send_rate_limit: 'Email delivery is temporarily limited. Wait a little before trying again.',
      }[error.code];
      setNotice(message || error.message || 'Sign-in is unavailable right now. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const returnUrl = (path = '/profile') => new URL(path, window.location.origin === 'https://duet-music.netlify.app'
    ? 'https://duet-music-app.pages.dev' : window.location.origin).href;
  function nextStep(event) {
    event.preventDefault();
    const address = String(new FormData(event.currentTarget).get('email') || '').trim();
    if (!address) return;
    history.pushState({ duetEmail: address }, '', `${accountRoute}/details`);
    setEmail(address);
    setNotice('');
    requestAnimationFrame(() => document.getElementById('duet-account-heading')?.focus());
  }

  function google() {
    return run(async (auth) => {
      // In the Android app, redirecting to the WebView origin
      // (https://localhost) is not in Supabase's allowlist, so it fell back
      // to the website. Use a Custom Tab + deep link back into the app.
      if (isDesktopApp) {
        // Desktop: open Google in the system browser; Supabase redirects to
        // duet://auth-callback, handled by the Tauri deep-link listener.
        // Requires duet://auth-callback in Supabase Redirect URLs allowlist.
        const result = await auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: DESKTOP_AUTH_REDIRECT, skipBrowserRedirect: true },
        });
        if (result.error) return result;
        const url = result.data?.url;
        if (!url) return { error: new Error('Google sign-in is unavailable right now. Try again.') };
        const { openUrl } = await import('@tauri-apps/plugin-opener');
        await openUrl(url);
        return { message: 'Finish signing in with Google in your browser, then you will come back to Duet.' };
      }
      if (Capacitor.isNativePlatform()) {
        const { startNativeGoogleSignIn } = await import('../services/nativeAuth.js');
        return startNativeGoogleSignIn(auth);
      }
      return auth.signInWithOAuth({ provider: 'google', options: { redirectTo: returnUrl() } });
    });
  }

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    await run(async (auth) => {
      if (mode === 'signup') {
        const result = await auth.signUp({ email, password, options: { emailRedirectTo: returnUrl('/studio') } });
        if (!result.error && !result.data?.session) setConfirmationEmail(email);
        return result;
      }
      if (mode === 'reset') {
        const result = await auth.resetPasswordForEmail(email, { redirectTo: returnUrl() });
        return { ...result, message: 'If an account exists for that address, check your email for a reset link.' };
      }
      if (mode === 'recovery') {
        const result = await auth.updateUser({ password });
        if (!result.error) setMode('login');
        return { ...result, message: 'Password updated.' };
      }
      const result = await auth.signInWithPassword({ email, password });
      if (page && result.error?.code === 'email_not_confirmed') {
        setConfirmationEmail(email);
        return {};
      }
      return result;
    });
  }

  const accountHeading = { signup: 'Create an account', reset: 'Reset password', recovery: 'Choose a new password' };
  const submitLabel = { signup: 'Continue', reset: 'Send reset link', recovery: 'Save new password' };
  const choosingEmail = page && !email && ['signup', 'login'].includes(mode);
  if (!loaded) return <p role="status">Loading your profile…</p>;

  if (confirmationEmail && !session) return <section className="duet-account-card verify-account" aria-labelledby="confirmation-title">
    <MailCheck size={40} aria-hidden="true" />
    <h2 id="confirmation-title">Check your email to confirm your account.</h2>
    <p role="status">Open the verification link sent to <strong>{confirmationEmail}</strong> to finish setting up Duet. If the email is missing, check your spam folder.</p>
    <button type="button" disabled={busy} onClick={() => run(async auth => {
      const result = await auth.resend({ type: 'signup', email: confirmationEmail, options: { emailRedirectTo: returnUrl('/studio') } });
      return { ...result, message: 'Verification email requested. Check your inbox for the latest link.' };
    })}>{busy ? 'Sending…' : 'Resend verification email'}</button>
    {notice && <p role="status">{notice}</p>}
    <a className="studio-app-button" href="/sign-in">Go to sign in</a>
    <button type="button" disabled={busy} onClick={() => { setConfirmationEmail(''); setNotice(''); setEmail(''); if (page) history.replaceState(null, '', accountRoute); }}>Use a different email</button>
  </section>;

  return (
    <div className="duet-account" data-entry={choosingEmail || undefined}>
      {page && !session && startMode === 'signup' && accountsAvailable && mode === 'signup' && <SignupProgress step={email ? 1 : 0} />}
      {accountsAvailable && (!session || mode === 'recovery') && !settings && (
        <section className="duet-account-card" aria-labelledby="duet-account-heading">
          <h2 id="duet-account-heading" className={choosingEmail ? 'sr-only' : undefined} tabIndex={-1}>{page && email && ['signup', 'login'].includes(mode)
            ? (mode === 'signup' ? 'Set up your account' : 'Enter your password') : accountHeading[mode] || 'Sign in'}</h2>
          {mode !== 'recovery' && <p>{page && email ? email : 'Keep your rooms, friends and listening history together across devices.'}</p>}
          {choosingEmail && <>
            <button type="button" className="google-entry" disabled={busy} onClick={google}>Continue with Google</button>
            <div className="auth-divider">or</div>
          </>}
          {choosingEmail ? <form className="duet-account-form" onSubmit={nextStep}>
            <label>Email address<input required name="email" type="email" autoComplete="email" /></label>
            <button type="submit" data-tone="primary" disabled={busy}>Continue with email</button>
          </form> : <form className="duet-account-form" onSubmit={submit} aria-busy={busy}>
            {mode !== 'recovery' && (page && email && mode !== 'reset'
              ? <input type="hidden" name="email" value={email} />
              : <label>Email<input required name="email" type="email" defaultValue={email} autoComplete="email" /></label>)}
            {mode !== 'reset' && <div className="account-password"><label htmlFor="duet-password">Password</label><div><input id="duet-password" required name="password" type={showPassword ? 'text' : 'password'}
              minLength={mode === 'login' ? undefined : 8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /><button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>
              {mode !== 'login' && <small>Use at least 8 characters.</small>}</div>}
            <button type="submit" data-tone="primary" disabled={busy}>
              {busy ? 'Please wait…' : submitLabel[mode] || 'Sign in'}
            </button>
          </form>}
          {mode !== 'recovery' && <div className="duet-account-actions">
            {!choosingEmail && mode !== 'reset' && !page && <button type="button" disabled={busy} onClick={google}>Continue with Google</button>}
            {page ? <a href={email && mode !== 'reset' ? accountRoute : mode === 'login' ? '/sign-up' : '/sign-in'}>
              {email && mode !== 'reset' ? 'Change email' : mode === 'login' ? 'Create an account' : 'Back to sign in'}
            </a> : <button type="button" disabled={busy} onClick={() => { setNotice(''); setMode(mode === 'login' ? 'signup' : 'login'); }}>
              {mode === 'login' ? 'Create an account' : 'Back to sign in'}
            </button>}
            {mode === 'login' && <button type="button" disabled={busy} onClick={() => { setNotice(''); setMode('reset'); }}>Forgot password?</button>}
          </div>}
        </section>
      )}
      {page && !accountsAvailable && !localPreview && (
        <p role="status">Account sign-in is unavailable. You can continue as a guest and try again later.</p>
      )}
      {page && !accountsAvailable && localPreview && (
        <p role="status">Local preview only. Use test credentials. Accounts reset when the server stops. No email is sent.</p>
      )}
      {page && !accountsAvailable && localPreview && (
        <InstagramLocalAuth startMode={startMode} destination={accountReturn?.destination ?? '/studio'} />
      )}
      {session && (settings || account?.profile) && mode !== 'recovery' && <div className="duet-account-logout">
        <button type="button" data-tone="danger" disabled={busy} aria-busy={busy}
          onClick={() => run(async (auth) => {
            const result = await auth.signOut({ scope: 'local' });
            if (!result.error) window.location.replace('/');
            return result;
          })}>{busy ? 'Logging out…' : 'Log out'}</button>
      </div>}
      {notice && <p role="status">{notice}</p>}
      {settings && !session && <a href="/sign-in" className="studio-app-button">Sign in</a>}
      {!settings && !session && !page && <section className="duet-account-card"><ListenerProfile /></section>}
      {!settings && session && mode !== 'recovery' && (
        account ? <section className="duet-account-card">
          <ListenerProfile key={id} initial={account.profile ?? initialProfile(session.user)} saveOnDevice={false}
            onboarding={!account.profile} onboardingId={id} canUpload={account.canUpload}
            onSave={async (next, picture) => {
              const result = await saveAccountProfile(token, next, picture);
              setProfile((old) => old?.id === id ? { ...old, profile: result.profile } : old);
              return result.profile;
            }}
          />
        </section> : profileError
          ? <div role="alert">
            <p>{profileError}</p>
            <button type="button" onClick={() => setRetry((attempt) => attempt + 1)}>Try again</button>
            {page && <a href="/studio">Continue to the listening lobby</a>}
          </div>
          : <p role="status">Loading your listener profile…</p>
      )}
    </div>
  );
}
