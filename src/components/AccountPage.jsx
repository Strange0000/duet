import React from 'react';
import { ArrowLeft, ArrowRight, Headphones, MicVocal, Moon, Radio, Sun } from 'lucide-react';
import AccountProfile from './AccountProfile';
import { AuthVinylArc } from './DuetMotion';
import { useStudioAppearance } from './StudioShell';
import { getGlassAppearance } from '../utils/appearance';

export default function AccountPage({ mode, accountReturn }) {
  const [theme, toggleTheme] = useStudioAppearance();
  const isSignup = mode === 'signup';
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

        <AccountProfile startMode={mode} page accountReturn={accountReturn} />

        <div className="ig-switch-card">
          {isSignup ? (
            <span>Have an account? <a href="/sign-in">Log in</a></span>
          ) : (
            <span>Don&apos;t have an account? <a href="/sign-up">Sign up</a></span>
          )}
        </div>

        <footer className="studio-auth-links">
          <a href="/"><ArrowLeft size={15} aria-hidden="true" /> Home</a>
          <a href="/studio">Continue as guest <ArrowRight size={15} aria-hidden="true" /></a>
        </footer>
      </section>
    </main>
  );
}
