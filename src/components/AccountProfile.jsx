import React, { useEffect, useRef, useState } from 'react';
import { accountClient, accountsAvailable, requestAccount, saveAccountProfile } from '../services/accountClient';
import ListenerProfile, { ListenerAvatar, ListenerDot } from './ListenerProfile';

function initialProfile(user) {
  const metadata = user.user_metadata ?? {};
  const name = metadata.display_name || metadata.full_name || metadata.name;
  return { name: typeof name === 'string' ? name.trim().slice(0, 32) : '', color: 'green' };
}

export default function AccountProfile() {
  const [session, setSession] = useState(null);
  const [loaded, setLoaded] = useState(!accountsAvailable);
  const [profile, setProfile] = useState(null);
  const [mode, setMode] = useState('login');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [profileError, setProfileError] = useState('');
  const [retry, setRetry] = useState(0);
  const identity = useRef(null);
  const token = session?.access_token;
  const id = session?.user.id;
  const account = profile?.id === id ? profile : null;

  useEffect(() => {
    if (!accountsAvailable) return;
    let active = true;
    let subscription;
    accountClient().then(({ auth }) => {
      if (!active) return;
      subscription = auth.onAuthStateChange((event, next) => {
        const nextId = next?.user.id ?? null;
        if (identity.current !== nextId) {
          identity.current = nextId;
          setProfile(null);
          setProfileError('');
          setNotice('');
        }
        if (event === 'PASSWORD_RECOVERY') setMode('recovery');
        if (event === 'SIGNED_OUT') setMode('login');
        setSession(next);
        setLoaded(true);
      }).data.subscription;
    }).catch(() => {
      if (active) { setLoaded(true); setNotice('Sign-in is unavailable right now.'); }
    });
    return () => { active = false; subscription?.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setProfileError('');
    requestAccount(token, 'profile', { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted && identity.current === id) setProfile({ ...result, id });
    }).catch((error) => {
      if (!controller.signal.aborted && identity.current === id) setProfileError(error.message);
    });
    return () => controller.abort();
  }, [token, id, retry]);

  async function run(work) {
    setBusy(true);
    setNotice('');
    try {
      const { auth } = await accountClient();
      const { error, message } = await work(auth);
      if (error) throw error;
      if (message) setNotice(message);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  }

  const returnUrl = () => new URL('/profile', window.location.origin).href;
  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    await run(async (auth) => {
      if (mode === 'signup') {
        const displayName = String(data.get('displayName') ?? '').trim();
        if (!displayName) throw new Error('Enter a display name.');
        const result = await auth.signUp({ email, password, options: {
          emailRedirectTo: returnUrl(), data: { display_name: displayName },
        } });
        return { ...result, message: !result.data?.session ? 'Check your email to confirm your account.' : '' };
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
      return auth.signInWithPassword({ email, password });
    });
  }

  const accountHeading = { signup: 'Create an account', reset: 'Reset password', recovery: 'Choose a new password' };
  const submitLabel = { signup: 'Continue', reset: 'Send reset link', recovery: 'Save new password' };
  if (!loaded) return <p role="status">Loading your profile…</p>;

  return (
    <div className="duet-account">
      {accountsAvailable && (!session || mode === 'recovery') && (
        <section className="duet-account-card" aria-labelledby="duet-account-heading">
          <h2 id="duet-account-heading">{accountHeading[mode] || 'Sign in'}</h2>
          {mode !== 'recovery' && <p>Save your profile across devices. You can also keep listening as a guest.</p>}
          <form className="duet-account-form" onSubmit={submit} aria-busy={busy}>
            {mode === 'signup' && <label>Display name<input required name="displayName" maxLength={32} autoComplete="nickname" /></label>}
            {mode !== 'recovery' && <label>Email<input required name="email" type="email" autoComplete="email" /></label>}
            {mode !== 'reset' && <label>Password<input required name="password" type="password"
              minLength={mode === 'login' ? undefined : 8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>}
            <button type="submit" data-tone="primary" disabled={busy}>
              {busy ? 'Please wait…' : submitLabel[mode] || 'Sign in'}
            </button>
          </form>
          {mode !== 'recovery' && <div className="duet-account-actions">
            {mode !== 'reset' && <button type="button" disabled={busy} onClick={() => run((auth) =>
              auth.signInWithOAuth({ provider: 'google', options: { redirectTo: returnUrl() } }))}>Continue with Google</button>}
            <button type="button" disabled={busy} onClick={() => { setNotice(''); setMode(mode === 'login' ? 'signup' : 'login'); }}>
              {mode === 'login' ? 'Create an account' : 'Back to sign in'}
            </button>
            {mode === 'login' && <button type="button" disabled={busy} onClick={() => { setNotice(''); setMode('reset'); }}>Forgot password?</button>}
          </div>}
        </section>
      )}
      {session && mode !== 'recovery' && <div className="duet-account-card">
        <div className="duet-account-identity">
          <ListenerAvatar avatar={account?.profile?.avatar} />
          <div>
            {account?.profile && <p><ListenerDot color={account.profile.color} /><strong>{account.profile.name}</strong></p>}
            <p>{session.user.email}</p>
          </div>
        </div>
        <button type="button" data-tone="danger" disabled={busy} aria-busy={busy}
          onClick={() => run((auth) => auth.signOut({ scope: 'local' }))}>{busy ? 'Signing out…' : 'Sign out'}</button>
      </div>}
      {notice && <p role="status">{notice}</p>}
      {!session && <section className="duet-account-card"><ListenerProfile /></section>}
      {session && mode !== 'recovery' && (
        account ? <section className="duet-account-card">
          <ListenerProfile key={id} initial={account.profile ?? initialProfile(session.user)} saveOnDevice={false}
            onboarding={!account.profile} canUpload={account.canUpload}
            onSave={async (next, picture) => {
              const result = await saveAccountProfile(token, next, picture);
              setProfile((old) => old?.id === id ? { ...old, profile: result.profile } : old);
              return result.profile;
            }}
          />
        </section> : profileError
          ? <div role="alert"><p>{profileError}</p><button type="button" onClick={() => setRetry(retry + 1)}>Try again</button></div>
          : <p role="status">Loading your listener profile…</p>
      )}
    </div>
  );
}
