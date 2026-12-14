import React from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import AccountProfile from './AccountProfile';
import { getGlassAppearance, getHomeTheme } from '../utils/appearance';

export default function AccountPage({ mode, accountReturn }) {
  return (
    <main className="studio-auth" data-glass={getGlassAppearance() ? 'on' : 'off'} data-theme={getHomeTheme()}>
      <div className="studio-auth-art">
        <img src={mode === 'signup' ? '/home/studio/sign-up-maroon.webp' : '/home/studio/sign-in-maroon.webp'} alt="" fetchPriority="high" />
        <p>One song.<br /><em>Same second.</em></p>
      </div>
      <div className="studio-auth-content">
        <a className="studio-brand" href="/" aria-label="Duet home">
          <img src="/duet-icon.svg" alt="" width="36" height="36" /> Duet
        </a>
        <h1>{mode === 'signup' ? 'Create your Duet account' : 'Sign in to Duet'}</h1>
        <AccountProfile startMode={mode} page accountReturn={accountReturn} />
        <div className="studio-auth-links">
          <a href="/"><ArrowLeft size={16} aria-hidden="true" /> Back to home</a>
          <a href="/studio">Continue as a guest <ArrowRight size={16} aria-hidden="true" /></a>
        </div>
      </div>
    </main>
  );
}
