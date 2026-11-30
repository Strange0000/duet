import React, { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarDays, Headphones, History, House, Menu, Moon, Plus, Radio, Sun, Ticket, UserRound, X } from 'lucide-react';
import { accountClient, accountsAvailable, requestAccount } from '../services/accountClient';
import { getHomeTheme, LANDING_THEME_KEY } from '../utils/appearance';
import { loadListenerProfile } from '../utils/listenerProfile';
import { ListenerAvatar, ListenerDot } from './ListenerProfile';

const destinations = [
  ['Listening', [
    ['/studio', 'Lobby', House],
    ['/studio/create', 'Create a room', Plus],
    ['/studio/join', 'Join by code', Ticket],
    ['/live', 'Live rooms', Radio],
    ['/scheduled', 'Scheduled rooms', CalendarDays],
    ['/tracks', 'Trending tracks', Headphones],
  ]],
  ['Your account', [
    ['/history', 'Listening history', History],
    ['/recap', 'Monthly recap', Radio],
    ['/profile', 'Profile and settings', UserRound],
  ]],
];

export function useStudioAppearance() {
  const [theme, setTheme] = useState(getHomeTheme);
  function toggleTheme() {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    try { localStorage.setItem(LANDING_THEME_KEY, next); } catch { /* Use the selected theme for this visit. */ }
  }
  return [theme, toggleTheme];
}

export function StudioProfilePanel() {
  const [guest] = useState(loadListenerProfile);
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(accountsAvailable);

  useEffect(() => {
    const client = accountClient();
    if (!client) return;
    let active = true;
    let subscription;
    let request;
    // Supabase holds an auth lock during its callback. The account fetch is independent.
    client.then(({ auth }) => {
      if (!active) return;
      subscription = auth.onAuthStateChange((_event, session) => {
        request?.abort();
        if (!session) {
          setAccount(null);
          setLoading(false);
          return;
        }
        const controller = new AbortController();
        request = controller;
        const user = session.user;
        const metadata = user.user_metadata || {};
        setAccount((current) => current?.id === user.id ? current : {
          id: user.id,
          name: metadata.display_name || metadata.full_name || 'Listener',
        });
        setLoading(false);
        requestAccount(session.access_token, 'profile', { signal: controller.signal }).then(({ profile }) => {
          if (active && !controller.signal.aborted && profile) setAccount({ ...profile, id: user.id });
        }).catch(() => { /* The session name remains available. */ });
      }).data.subscription;
    }).catch(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      request?.abort();
      subscription?.unsubscribe();
    };
  }, []);

  const profile = loading ? null : account || guest;
  return <aside className="studio-profile-panel" aria-labelledby="studio-profile-title">
    <h2 id="studio-profile-title">Your profile</h2>
    <div className="studio-profile-identity" aria-busy={loading}>
      <div className="studio-profile-avatar">
        {profile?.avatar ? <ListenerAvatar avatar={profile.avatar} /> : <UserRound size={28} aria-hidden="true" />}
      </div>
      <div>
        <p className="studio-profile-name">{loading ? 'Loading profile…' : profile?.name || 'Guest listener'}</p>
        {!loading && <p className="studio-profile-type"><ListenerDot color={profile?.color} />{account ? 'Signed in' : 'Guest profile'}</p>}
      </div>
    </div>
    <a className="studio-app-button" href="/profile">Edit profile <ArrowUpRight size={16} aria-hidden="true" /></a>
    {!account && !loading && <a className="studio-profile-signin" href="/sign-in">Sign in</a>}
  </aside>;
}

export default function StudioShell({ path, theme, onThemeChange, toolbar, children }) {
  const [uncontrolledTheme, toggleUncontrolledTheme] = useStudioAppearance();
  const [menuOpen, setMenuOpen] = useState(false);
  const appearance = theme || uncontrolledTheme;
  const nextTheme = appearance === 'light' ? 'dark' : 'light';

  return <div className="studio-application" data-theme={appearance} data-menu-open={menuOpen}>
    <header className="studio-app-toolbar">
      <button type="button" className="studio-app-menu" aria-label={menuOpen ? 'Close studio menu' : 'Open studio menu'}
        aria-expanded={menuOpen} aria-controls="studio-navigation" onClick={() => setMenuOpen(!menuOpen)}>
        {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
      </button>
      <a className="studio-app-brand" href="/studio" aria-label="Duet lobby">
        <img src="/duet-icon.svg" alt="" width="30" height="30" />Duet
      </a>
      <div className="studio-app-toolbar-actions">
        {toolbar}
        <button type="button" className="studio-app-theme" aria-label={`Switch to ${nextTheme} mode`}
          title={`Switch to ${nextTheme} mode`} onClick={onThemeChange || toggleUncontrolledTheme}>
          {nextTheme === 'light' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
          <span>{nextTheme === 'light' ? 'Light mode' : 'Dark mode'}</span>
        </button>
      </div>
    </header>
    <aside className="studio-app-rail" id="studio-navigation">
      {destinations.map(([heading, items]) => <nav key={heading} aria-label={heading}>
        <h2>{heading}</h2>
        {items.map(([href, label, Icon]) => <a key={href} href={href} aria-current={path === href ? 'page' : undefined}>
          <Icon size={17} aria-hidden="true" /><span>{label}</span>
        </a>)}
      </nav>)}
      <a className="studio-app-site-link" href="/">Visit Duet website <ArrowUpRight size={15} aria-hidden="true" /></a>
    </aside>
    <div className="studio-app-content">{typeof children === 'function' ? children(appearance) : children}</div>
  </div>;
}
