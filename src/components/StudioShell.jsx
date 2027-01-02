import { afterForeground } from '../services/startup';
import { StudioActivity, useStudioActivity } from '../services/studioActivity';
import { useDestinationEnabled } from '../services/features';
import React, { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Bell, Bookmark, CalendarDays, ChartNoAxesCombined, ChevronRight, Headphones, HeartHandshake, History, House, LogOut, Menu, MessageCircle, Moon, Plus, Radio, Settings, Sun, Ticket, UserRound, UsersRound, X } from 'lucide-react';
import { onAccountProfileSaved, requestAccount } from '../services/accountClient';
import { getGlassAppearance, getHomeTheme, LANDING_THEME_KEY, saveGlassAppearance } from '../utils/appearance';
import { loadListenerProfile } from '../utils/listenerProfile';
import { ListenerAvatar, ListenerDot } from './ListenerProfile';
import BackdropPicker from './BackdropPicker';
import { isAndroidApp } from '../utils/androidApp';
import { isDesktopApp } from '../desktop/desktop.js';
import { triggerNativeHaptic } from '../services/nativePlatform';
import { THEME_CONFIG } from './ThemeBackground';

import './HoverRail.css';
const LOBBY_THEME_KEY = 'duet_lobby_backdrop';
const COMPACT_STUDIO = '(max-width: 767px)';

const destinations = [
  ['Listening', [
    ['/studio', 'Lobby', House],
    ['/studio/create', 'Create a room', Plus],
    ['/studio/join', 'Join by code', Ticket],
    ['/live', 'Live rooms', Radio],
    ['/scheduled', 'Scheduled rooms', CalendarDays],
    ['/tracks', 'Trending tracks', Headphones],
  ]],
  ['Community', [
    ['/community', 'Community', UsersRound],
    ['/friends', 'Friends', HeartHandshake],
    ['/messages', 'Messages', MessageCircle],
  ]],
  ['Your account', [
    ['/history', 'Listening history', History],
    ['/recap', 'Monthly recap', ChartNoAxesCombined],
    ['/settings', 'Settings', Settings],
  ]],
];

export function useStudioAppearance() {
  const [theme, setTheme] = useState(getHomeTheme);
  function toggleTheme() {
    const next = theme === 'light' ? 'dark' : 'light';
    const root = document.documentElement;
    root.setAttribute('data-theme-switching', 'true');
    setTheme(next);
    try { localStorage.setItem(LANDING_THEME_KEY, next); } catch { /* Use the selected theme for this visit. */ }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        root.removeAttribute('data-theme-switching');
      });
    });
  }
  return [theme, toggleTheme];
}

const NotificationList = lazy(() => import('./CommunityInbox').then(module => ({ default: module.NotificationList })));

export function NotificationBell() {
  const { entries, dmUnread } = useStudioActivity();
  // Bell count includes unread DMs, not only activity (bug #30).
  const count = entries.filter(entry => entry.unread).length + (dmUnread || 0);
  return <StudioPopover label="Notifications" icon={Bell} count={count}><NotificationList /></StudioPopover>;
}

function StudioPopover({ label, icon: Icon, children, count = 0 }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const close = () => setOpen(false);
    const openPopup = () => setOpen(true);
    document.addEventListener('duet:navigate', close);
    document.addEventListener('duet:open-notifications', openPopup);
    return () => {
      document.removeEventListener('duet:navigate', close);
      document.removeEventListener('duet:open-notifications', openPopup);
    };
  }, []);
  const menu = useRef(null);
  const trigger = useRef(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!menu.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return <div className="studio-notifications" ref={menu}>
    <button ref={trigger} type="button" className="studio-app-icon" aria-label={count ? label + `, ${count} unread` : label} data-tooltip={label}
      aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
      <Icon size={18} aria-hidden="true" />
      {count > 0 && <span className="studio-alert-count" aria-hidden="true">{count}</span>}
    </button>
    {open && <section id={panelId} className="studio-notification-popover" aria-label={label}>
      <header><h2>{label}</h2><button type="button" aria-label={`Close ${label.toLowerCase()}`} onClick={() => { setOpen(false); trigger.current?.focus(); }}><X size={18} /></button></header>
      <Suspense fallback={<p role="status">Loading…</p>}>{children}</Suspense>
    </section>}
  </div>;
}

// Only upload:/https/data avatars render; preset ids render null and
// used to leave the bottom-nav avatar as a default/blank circle while
// the sidebar later showed the real photo. Prefer the account photo,
// then the Google photo, and cache it so every surface matches at once.
const renderableAvatar = (avatar) => typeof avatar === 'string'
  && (/^https:\/\//.test(avatar) || /^upload:[a-f\d-]{36}:\d+$/i.test(avatar)
    || /^data:image\/(jpeg|png|webp);base64,/.test(avatar)) ? avatar : null;
const avatarCacheKey = (id) => `duet-avatar-${id}`;
function cachedAvatar(id) {
  try { return renderableAvatar(localStorage.getItem(avatarCacheKey(id))); } catch { return null; }
}
function cacheAvatar(id, avatar) {
  try {
    if (renderableAvatar(avatar)) localStorage.setItem(avatarCacheKey(id), avatar);
  } catch { /* storage unavailable */ }
}

function useShellIdentity() {
  const { session } = useStudioActivity();
  const [guest, setGuest] = useState(loadListenerProfile);
  const [account, setAccount] = useState(null);
  useEffect(() => {
    if (session === undefined) return;
    let active = true;
    let request;
    let cancelProfile;
    function loadAccount(immediate = false) {
      cancelProfile?.();
      request?.abort();
      if (!session) {
        setAccount(null);
        setGuest(loadListenerProfile());
        return;
      }
      const controller = new AbortController();
      request = controller;
      const user = session.user;
      const metadata = user.user_metadata || {};
      setAccount((current) => current?.id === user.id ? current : {
        id: user.id,
        name: metadata.display_name || metadata.full_name || 'Listener',
        avatar: cachedAvatar(user.id) || renderableAvatar(metadata.avatar_url) || renderableAvatar(metadata.picture) || null,
      });

      const fetchProfile = () => requestAccount(session.access_token, 'profile', { signal: controller.signal }).then(({ accountId, profile }) => {
        if (active && !controller.signal.aborted && profile && (!accountId || accountId === user.id)) (() => { const avatar = renderableAvatar(profile.avatar) || cachedAvatar(user.id) || renderableAvatar(metadata.avatar_url) || renderableAvatar(metadata.picture) || null; cacheAvatar(user.id, avatar); setAccount({ ...profile, avatar, id: user.id }); })();
      }).catch(() => { /* The session name remains available. */ });
      fetchProfile();
    }
    const unsubscribeSaved = onAccountProfileSaved((accountId) => {
      if (session?.user.id === accountId) loadAccount(true);
    });
    loadAccount();
    return () => {
      active = false;
      request?.abort();
      cancelProfile?.();
      unsubscribeSaved();
    };
  }, [session]);

  const user = session?.user;
  const metadata = user?.user_metadata;
  const profile = session === undefined ? null : !user ? guest : account?.id === user.id ? account : {
    name: metadata?.display_name || metadata?.full_name || 'Listener',
    avatar: cachedAvatar(user.id) || renderableAvatar(metadata?.avatar_url) || renderableAvatar(metadata?.picture) || null,
  };
  return { profile, loading: session === undefined, signedIn: Boolean(user), setGuest };
}

function StudioProfileMenu({ identity }) {
  const { profile, loading, signedIn, setGuest } = identity;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const close = () => setOpen(false);
    document.addEventListener('duet:navigate', close);
    return () => document.removeEventListener('duet:navigate', close);
  }, []);
  const menu = useRef(null);
  const trigger = useRef(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event) => {
      if (!menu.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  if (isAndroidApp()) {
    return <a className="studio-app-icon studio-profile-trigger" href="/profile"
      aria-label="Open your profile" data-tooltip="Profile" data-tooltip-edge="end">
      {profile?.avatar ? <ListenerAvatar avatar={profile.avatar} /> : <UserRound size={19} aria-hidden="true" />}
    </a>;
  }
  return <div className="studio-profile-menu" ref={menu}>
    <button type="button" ref={trigger} className="studio-app-icon studio-profile-trigger" aria-label="Your profile"
      data-tooltip="Your profile" data-tooltip-edge="end" aria-controls={panelId} aria-expanded={open} onClick={() => {
        if (!open && !signedIn) setGuest(loadListenerProfile());
        setOpen(!open);
      }}>
      {profile?.avatar ? <ListenerAvatar avatar={profile.avatar} /> : <UserRound size={19} aria-hidden="true" />}
    </button>
    <aside id={panelId} className="studio-profile-panel studio-profile-popover" aria-label="Your profile" hidden={!open}>
      <div className="studio-profile-identity" aria-busy={loading}>
        <div className="studio-profile-avatar">
          {profile?.avatar ? <ListenerAvatar avatar={profile.avatar} /> : <UserRound size={25} aria-hidden="true" />}
        </div>
        <div>
          <p className="studio-profile-name">{loading ? 'Loading profile…' : profile?.name || 'Guest listener'}</p>
          {!loading && <p className="studio-profile-type"><ListenerDot color={profile?.color} />{signedIn ? 'Signed in' : 'Guest profile'}</p>}
        </div>
      </div>
      <a className="studio-app-button" href="/profile">View profile <ArrowUpRight size={16} aria-hidden="true" /></a>
      <a className="studio-profile-signin" href="/settings">Settings</a>
      {!signedIn && !loading && <a className="studio-profile-signin" href="/sign-in">Sign in</a>}
    </aside>
  </div>;
}

export default function StudioShell(props) {
  return <StudioActivity><ShellContent {...props} /></StudioActivity>;
}

function ShellContent({ path, theme, onThemeChange, toolbar, children }) {
  const enabled = useDestinationEnabled();
  const communityEnabled = enabled('/community');
  const [uncontrolledTheme, toggleUncontrolledTheme] = useStudioAppearance();
  const [compact, setCompact] = useState(() => Boolean(window.matchMedia?.(COMPACT_STUDIO).matches));
  const [menuOpen, setMenuOpen] = useState(false);
  const [backdrop, setBackdrop] = useState(() => {
    try {
      const saved = localStorage.getItem(LOBBY_THEME_KEY);
      if (saved === 'studio' || Object.hasOwn(THEME_CONFIG, saved)) return saved;
    } catch { /* Use the Studio backdrop when storage is unavailable. */ }
    // E: Android default is Plum Velvet; web keeps Studio backdrop.
    return isAndroidApp() ? 'velvet' : 'studio';
  });
  const [glass, setGlass] = useState(getGlassAppearance);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const appearance = theme || uncontrolledTheme;
  const nextTheme = appearance === 'light' ? 'dark' : 'light';
  const navigationOpen = compact ? menuOpen : sidebarOpen || keyboardFocus;
  const navigationLabel = menuOpen ? 'Hide sidebar' : 'Show sidebar';
  const NavigationIcon = menuOpen ? X : Menu;

  useEffect(() => {
    const media = window.matchMedia?.(COMPACT_STUDIO);
    if (!media) return;
    const update = () => setCompact(media.matches);
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    function close() { setMenuOpen(false); setSidebarOpen(false); setKeyboardFocus(false); }
    document.addEventListener('duet:navigate', close);
    return () => document.removeEventListener('duet:navigate', close);
  }, []);

  function chooseBackdrop(next) {
    setBackdrop(next);
    try { localStorage.setItem(LOBBY_THEME_KEY, next); } catch { /* Keep the backdrop for this visit. */ }
  }

  function chooseGlass(enabled) {
    setGlass(enabled);
    saveGlassAppearance(enabled);
  }

  const identity = useShellIdentity();
  const { profile, loading, signedIn } = identity;
  const backdropConfig = THEME_CONFIG[backdrop] || THEME_CONFIG.velvet;
  const backdropStyle = backdropConfig ? {
    '--studio-backdrop': backdropConfig.image ? `url(${backdropConfig.image})` : 'none',
    '--studio-mesh-dark': backdropConfig.mesh,
    '--studio-mesh-light': backdropConfig.lightMesh,
    // E (1.0.34): theme registry vars — components read these instead
    // of hard-coded colours, so picking a theme changes accent
    // everywhere (nav, sound bar, lyrics strip, sidebar) instantly.
    '--theme-accent': appearance === 'light' ? (backdropConfig.lightAccent || backdropConfig.accent) : backdropConfig.accent,
    '--theme-secondary': backdropConfig.secondary,
    '--theme-canvas': backdropConfig.canvas,
    '--theme-paper': backdropConfig.paper,
  } : undefined;
  // Android profile is the flat Instagram page: no logo/bell/gear
  // toolbar (profile carries its own handle/create/menu bar) and a
  // flat bottom nav. Website/Windows and other pages keep the shell.
  const androidProfile = isAndroidApp() && (path === '/profile' || path === '/profile/other');
  return <div className="studio-application" data-theme={appearance} data-sidebar-open={navigationOpen}
    data-android-profile={androidProfile || undefined}
    data-backdrop={backdrop} data-glass={glass ? 'on' : 'off'}
    style={backdropStyle}>
    <header className="studio-app-toolbar">
      <div className="studio-app-toolbar-start">
        <a className="studio-app-brand" href="/studio" aria-label="Duet lobby">
          <img src="/duet-512.png" alt="" width="30" height="30" />{(!compact || menuOpen) && <span>Duet</span>}
        </a>
        {compact && <button type="button" className="studio-app-icon studio-app-menu" aria-label={navigationLabel} data-tooltip={navigationLabel} data-tooltip-edge="start"
          aria-expanded={navigationOpen} aria-controls="studio-navigation" onClick={() => setMenuOpen(value => !value)}>
          <NavigationIcon size={19} aria-hidden="true" />
        </button>}
      </div>
      <div className="studio-app-toolbar-actions">
        {toolbar}
        <NotificationBell />
        {!isAndroidApp() && !isDesktopApp && <BackdropPicker lobby theme={backdrop} onChange={chooseBackdrop} glass={glass} onGlassChange={chooseGlass} />}
        {!isAndroidApp() && !isDesktopApp && <button type="button" className="studio-app-icon studio-app-theme" aria-label={`Switch to ${nextTheme} mode`}
          data-tooltip={`${nextTheme === 'light' ? 'Light' : 'Dark'} mode`} data-tooltip-edge="end" onClick={onThemeChange || toggleUncontrolledTheme}>
          {nextTheme === 'light' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
        </button>}
        {!isAndroidApp() && <StudioProfileMenu identity={identity} />}
      </div>
    </header>
    {compact && menuOpen && <button type="button" className="studio-rail-scrim" aria-label="Close sidebar"
      onClick={() => setMenuOpen(false)} />}
    <aside className="studio-app-rail" id="studio-navigation" hidden={compact && !navigationOpen}
      onPointerEnter={event => { if (!compact && event.pointerType === 'mouse') setSidebarOpen(true); }}
      onPointerLeave={event => { if (!compact && event.pointerType === 'mouse') setSidebarOpen(false); }}
      onFocus={event => { if (!compact) setKeyboardFocus(event.target.matches(':focus-visible')); }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardFocus(false); }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.currentTarget.closest('.studio-application').querySelector(compact ? '.studio-app-menu' : '.studio-app-brand')?.focus();
          setKeyboardFocus(false);
          setSidebarOpen(false);
          setMenuOpen(false);
        }
      }}>
      {compact && (
        <button type="button" className="duet-sidebar-close" aria-label="Close sidebar"
          onClick={() => setMenuOpen(false)}>
          <X size={20} aria-hidden="true" />
        </button>
      )}
      {isAndroidApp() ? (
        <nav aria-label="Duet menu" className="duet-sidebar-menu">
          {[
            ['/friends', 'Friends', HeartHandshake],
            ['/messages', 'Messages', MessageCircle],
            ['/notifications', 'Notifications', Bell],
            ['/history', 'History', History],
            ['/scheduled', 'Scheduled', CalendarDays],
            ['/community', 'Community', UsersRound],
            ['/profile?tab=saved', 'Saved posts', Bookmark],
            ['/tracks', 'Trending tracks', Headphones],
            ['/recap', 'Monthly recap', ChartNoAxesCombined],
            ['/settings', 'Settings', Settings],
          ].filter(([href]) => enabled(href.split('?')[0])).map(([href, label, Icon]) => (
            <a key={href} href={href} aria-label={label} aria-current={path === href ? 'page' : undefined}>
              <Icon size={20} aria-hidden="true" /><span>{label}</span>
            </a>
          ))}
        </nav>
      ) : destinations.map(([heading, links]) => [
        heading === 'Community' && !communityEnabled ? 'Social' : heading,
        // Android: Lobby/Live/Inbox/Profile live in the 4-tab floating pill; Feed lives in drawer.
        links.filter(([href]) => enabled(href)
          && (!isAndroidApp() || !['/studio', '/live', '/messages'].includes(href))),
      ]).filter(([, links]) => links.length).map(([heading, items]) => <nav key={heading} aria-label={heading}>
        <h2>{heading}</h2>
        {items.map(([href, label, Icon]) => <a key={href} href={href} aria-label={label}
          aria-current={path === href ? 'page' : undefined}>
          <Icon size={20} aria-hidden="true" /><span>{label}</span>
        </a>)}
      </nav>)}
      {(
        <nav aria-label="Appearance" className="studio-sidebar-appearance">
          <h2>Appearance</h2>
          <button type="button" role="switch" aria-checked={appearance === 'dark'}
            className="studio-sidebar-appearance-row studio-sidebar-darkmode-row"
            aria-label="Dark mode" onClick={() => { triggerNativeHaptic(); (onThemeChange || toggleUncontrolledTheme)(); }}>
            <Moon size={20} aria-hidden="true" />
            <span className="studio-sidebar-appearance-label">Dark mode
              <small>{appearance === 'dark' ? 'On' : 'Off — light mode'}</small>
            </span>
            <span className="studio-switch" data-on={appearance === 'dark'} aria-hidden="true"><span /></span>
          </button>
          <div className="studio-sidebar-theme-inline">
            <span className="studio-sidebar-theme-swatch" aria-hidden="true"
              style={{ background: backdropConfig.swatch }} />
            <span className="studio-sidebar-appearance-label">Choose theme
              <small>{backdropConfig.name}</small>
            </span>
            <BackdropPicker lobby popupConfirm theme={backdrop} onChange={chooseBackdrop} glass={glass} onGlassChange={chooseGlass} />
          </div>
        </nav>
      )}
      <div className="studio-rail-footer">
        <a className="studio-rail-profile-chip" href="/profile" aria-label="Open your profile"
          aria-current={path === '/profile' ? 'page' : undefined}>
          <span className="studio-rail-avatar" aria-hidden="true">
            {profile?.avatar ? <ListenerAvatar avatar={profile.avatar} /> : (profile?.name?.[0]?.toUpperCase() || <UserRound size={15} />)}
          </span>
          <span className="studio-rail-profile-meta">
              <strong>{loading ? 'Profile' : profile?.name || (signedIn ? 'Listener' : 'Guest listener')}</strong>
              <small>{profile?.username ? `@${profile.username}` : loading ? '…' : signedIn ? 'Signed in' : 'View profile'}</small>
          </span>
        </a>
        {!isAndroidApp() && <a className="studio-app-site-link" href="/" aria-label="Visit Duet website"><span>Visit Duet website</span><ArrowUpRight size={15} aria-hidden="true" /></a>}
        {isAndroidApp() && (
          <button type="button" className="duet-sidebar-logout" onClick={async () => {
            if (!window.confirm('Log out of Duet on this device?')) return;
            try {
              const { accountClient } = await import('../services/accountClient');
              const { auth } = await accountClient();
              const { data } = await auth.getSession();
              if (data?.session?.access_token) {
                const { unregisterPushDevice } = await import('../services/pushRegistration');
                await unregisterPushDevice(data.session.access_token).catch(() => false);
              }
              await auth.signOut({ scope: 'local' });
            } catch { /* guest logout below still applies */ }
            try {
              localStorage.removeItem('duet-android-guest');
              localStorage.removeItem('duet_local_auth_token');
            } catch { /* storage unavailable */ }
            window.location.replace('/');
          }}><LogOut size={19} aria-hidden="true" /><span>Log out</span></button>
        )}
      </div>
    </aside>
    <div className="studio-app-content">{typeof children === 'function' ? children(appearance, { glass, chooseGlass, toggleTheme: onThemeChange || toggleUncontrolledTheme, backdrop, chooseBackdrop }) : children}</div>
    <nav className="studio-mobile-dock" aria-label="Quick navigation">
      {[[House, 'Lobby', '/studio'], [Radio, 'Live', '/live'], [MessageCircle, 'Inbox', '/messages']].filter(([, , href]) => enabled(href)).map(([Icon, label, href]) =>
        <a key={href} href={href} aria-current={path === href ? 'page' : undefined} onClick={() => { if (isAndroidApp()) triggerNativeHaptic(); }}><Icon size={20} strokeWidth={path === href ? 2.25 : 1.75} aria-hidden="true" />{label}</a>)}
      {isAndroidApp() && <a href="/profile" aria-current={path === '/profile' ? 'page' : undefined} onClick={triggerNativeHaptic}>
        <span className="studio-dock-avatar" aria-hidden="true">
          {profile?.avatar ? <ListenerAvatar avatar={profile.avatar} />
            : (profile?.name?.[0]?.toUpperCase() || <UserRound size={15} />)}
        </span>Profile</a>}
    </nav>
  </div>;
}
