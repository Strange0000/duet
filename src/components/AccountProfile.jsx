import React, { useEffect, useState } from 'react';
import { accountClient, accountsAvailable, requestAccount } from '../services/accountClient';
import { loadListenerProfile } from '../utils/listenerProfile';
import ListenerProfile from './ListenerProfile';

export default function AccountProfile() {
  const [session, setSession] = useState(null);
  const [loaded, setLoaded] = useState(!accountsAvailable);
  const [profile, setProfile] = useState(null);
  const [mode, setMode] = useState('login');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const token = session?.access_token;

  useEffect(() => {
    if (!accountsAvailable) return;
    let active = true;
    let subscription;
    accountClient().then(({ auth }) => {
      if (!active) return;
      subscription = auth.onAuthStateChange((event, next) => {
        if (event === 'PASSWORD_RECOVERY') setMode('recovery');
        if (!next) {
          setProfile(null);
          if (event === 'SIGNED_OUT') setMode('login');
        }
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
    requestAccount(token, 'profile', { signal: controller.signal }).then(setProfile).catch((error) => {
      if (!controller.signal.aborted) setNotice(error.message);
    });
    return () => controller.abort();
  }, [token]);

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
        const result = await auth.signUp({ email, password, options: { emailRedirectTo: returnUrl() } });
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
  if (!loaded) return <p role="status">Loading your profile…</p>;

  return (
    <div className="duet-account">
      {accountsAvailable && (!session || mode === 'recovery') && (
        <section className="duet-account-card" aria-labelledby="duet-account-heading">
          <h2 id="duet-account-heading">{accountHeading[mode] || 'Sign in'}</h2>
          {mode !== 'recovery' && <p>Save your profile across devices. You can also keep listening as a guest.</p>}
          <form className="space-y-3" onSubmit={submit}>
            {mode !== 'recovery' && <label>Email<input required name="email" type="email" autoComplete="email" /></label>}
            {mode !== 'reset' && <label>Password<input required name="password" type="password"
              minLength={mode === 'login' ? undefined : 8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>}
            <button type="submit" className="duet-account-primary" disabled={busy}>
              {mode === 'reset' ? 'Send reset link' : mode === 'recovery' ? 'Save new password' : accountHeading[mode] || 'Sign in'}
            </button>
          </form>
          {mode !== 'recovery' && <div className="duet-account-actions">
            {mode !== 'reset' && <button className="duet-account-button" disabled={busy} onClick={() => run((auth) =>
              auth.signInWithOAuth({ provider: 'google', options: { redirectTo: returnUrl() } }))}>Continue with Google</button>}
            <button className="duet-account-button" onClick={() => { setNotice(''); setMode(mode === 'login' ? 'signup' : 'login'); }}>
              {mode === 'login' ? 'Create an account' : 'Back to sign in'}
            </button>
            {mode === 'login' && <button className="duet-account-button" onClick={() => { setNotice(''); setMode('reset'); }}>Forgot password?</button>}
          </div>}
        </section>
      )}
      {session && mode !== 'recovery' && <div className="duet-account-card">
        <p>Signed in as <strong>{profile?.email || session.user.email}</strong></p>
        <button className="duet-account-button" disabled={busy} onClick={() => run((auth) => auth.signOut())}>Sign out</button>
      </div>}
      {notice && <p role="status">{notice}</p>}
      {!session && <section className="duet-account-card"><ListenerProfile /></section>}
      {session && profile && mode !== 'recovery' && <section className="duet-account-card">
        <ListenerProfile key={session.user.id} initial={profile.profile ?? loadListenerProfile()} saveOnDevice={false}
          onSave={async (next) => {
            const payload = { ...next };
            if (payload.avatar?.startsWith('upload:')) delete payload.avatar;
            const result = await requestAccount(token, 'profile', { method: 'PUT', body: payload });
            setProfile((old) => ({ ...old, profile: result.profile }));
          }}
          onUpload={profile.canUpload ? async (file) => {
            const result = await requestAccount(token, 'avatar', { method: 'PUT', body: file });
            setProfile((old) => ({ ...old, profile: result.profile }));
            return result.profile.avatar;
          } : undefined}
        />
      </section>}
    </div>
  );
}
