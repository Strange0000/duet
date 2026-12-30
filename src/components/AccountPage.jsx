import React, { useEffect } from 'react';
import { ArrowLeft, ArrowRight, Headphones, MicVocal, Moon, Radio, Sun } from 'lucide-react';
import AccountProfile from './AccountProfile';
import { AuthVinylArc } from './DuetMotion';
import { useStudioAppearance } from './StudioShell';
import { getGlassAppearance } from '../utils/appearance';
import { accountsAvailable } from '../services/accountClient';

// Where the user was headed before sign-in (create/join a room, lobby).
// Only same-app destinations App.jsx already routes are honoured, so a
// crafted ?next= can never bounce the user off-site after sign-in/guest.
const INTENT_PATHS = {
  create: '/studio/create',
  join: '/studio/join',
  studio: '/studio',
  lobby: '/studio',
};
export function resolveAuthIntent(search = '') {
  const params = new URLSearchParams(search);
  const raw = params.get('next') || params.get('intent') || params.get('returnTo') || '';
  if (INTENT_PATHS[raw]) return INTENT_PATHS[raw];
  if (Object.values(INTENT_PATHS).includes(raw)) return raw;
  if (/^\/room\/[A-Za-z2-9]{6}$/.test(raw)) return raw;
  try {
    const stored = sessionStorage.getItem('duet-auth-intent') || '';
    if (Object.values(INTENT_PATHS).includes(stored) || /^\/room\/[A-Za-z2-9]{6}$/.test(stored)) return stored;
  } catch { /* storage unavailable */ }
  return '/studio';
}

export default function AccountPage({ mode, accountReturn }) {
  const [theme, toggleTheme] = useStudioAppearance();
  const isSignup = mode === 'signup';
  const intent = resolveAuthIntent(typeof window === 'undefined' ? '' : window.location.search);
  // Preserve the intent across an OAuth round-trip (App/AccountProfile can
  // consume 'duet-auth-intent' after the redirect back) and carry it in
  // accountReturn.destination, which AccountProfile navigates to after
  // sign-in. A synthesized return object is only safe for a real OAuth
  // return or local preview: AccountProfile treats any other return as a
  // failed sign-in link when no session exists yet.
  useEffect(() => {
    try {
      if (intent !== '/studio') sessionStorage.setItem('duet-auth-intent', intent);
    } catch { /* storage unavailable */ }
  }, [intent]);
  const effectiveReturn = accountReturn?.error
    ? accountReturn
    : accountReturn
      ? { ...accountReturn, destination: intent }
      : (!accountsAvailable && intent !== '/studio' ? { destination: intent } : accountReturn);
  const switchQuery = intent !== '/studio' ? `?next=${encodeURIComponent(intent)}` : '';
  function continueAsGuest(event) {
    // Android App.jsx only lets /studio* through for a flagged guest (or a
    // session); without this flag "Continue as guest" bounced straight
    // back to the first screen. Keep the intended destination too.
    try {
      localStorage.setItem('duet-android-guest', '1');
      sessionStorage.removeItem('duet-auth-intent');
    } catch { /* storage unavailable; the link still navigates */ }
    if (intent !== '/studio') {
      event.preventDefault();
      window.location.assign(intent);
    }
  }
  const artSrc = isSignup ? '/home/twilight/listening-bar.webp' : '/home/twilight/hero-listener.webp';

  return (
    <main className="studio-auth studio-auth-redesigned" data-glass={getGlassAppearance() ? 'on' : 'off'} data-theme={theme}>
      <div className="studio-auth-art" aria-hidden="true">
        <img src={artSrc} alt="" fetchPriority="high" />
        <div className="studio-auth-art-veil" />
        <div className="studio-auth-art-copy">
          <AuthVinylArc />
          <p>One song.<br /><em>Same second.</em></p>
          <span className="studio-auth-art-sub">
            Host private listening rooms, sing live synced karaoke, and stream free full-length tracks with friends.
          </span>
          <ul className="studio-auth-perks">
            <li><Radio size={14} /><span>Real-time sync</span></li>
            <li><MicVocal size={14} /><span>Live Karaoke</span></li>
            <li><Headphones size={14} /><span>Free streaming</span></li>
          </ul>
        </div>
      </div>

      <section className="studio-auth-content">
        <header className="studio-auth-topbar">
          <a className="studio-brand" href="/" aria-label="Duet home">
            <img src="/duet-icon.svg" alt="" width="34" height="34" />
            <span>Duet</span>
          </a>
          <button
            type="button"
            className="studio-auth-theme-btn"
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            onClick={toggleTheme}
          >
            {theme === 'light' ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
          </button>
        </header>

        <div className="studio-auth-heading ig-auth-heading">
          <h1>{isSignup ? 'Create your account' : 'Sign in to Duet'}</h1>
          <p>{isSignup ? 'Listen together in sync, sing karaoke, and share songs.' : 'Welcome back. Sign in to continue.'}</p>
        </div>

        <AccountProfile startMode={mode} page accountReturn={effectiveReturn} />

        <div className="ig-switch-card">
          {isSignup ? (
            <span>Have an account? <a href={`/sign-in${switchQuery}`}>Log in</a></span>
          ) : (
            <span>Don&apos;t have an account? <a href={`/sign-up${switchQuery}`}>Sign up</a></span>
          )}
        </div>

        <footer className="studio-auth-links">
          <a href="/"><ArrowLeft size={15} aria-hidden="true" /> Home</a>
          <a href={intent} onClick={continueAsGuest}>Continue as guest <ArrowRight size={15} aria-hidden="true" /></a>
        </footer>
      </section>
    </main>
  );
}
