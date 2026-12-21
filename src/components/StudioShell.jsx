import { StudioActivity, useStudioActivity } from '../services/studioActivity';
import { useDestinationEnabled, useFeature } from '../services/features';
import React, { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Bell, CalendarDays, ChartNoAxesCombined, Headphones, HeartHandshake, History, House, Menu, MessageCircle, Moon, PanelLeftClose, PanelLeftOpen, Plus, Radio, Search, Settings, Sun, Ticket, UserRound, UsersRound, X } from 'lucide-react';
import { useCommunityData, useCommunitySession } from '../services/communityClient';
import { accountClient, accountsAvailable, onAccountProfileSaved, requestAccount } from '../services/accountClient';
import { getGlassAppearance, getHomeTheme, LANDING_THEME_KEY, saveGlassAppearance } from '../utils/appearance';
import { loadListenerProfile } from '../utils/listenerProfile';
import { ListenerAvatar, ListenerDot } from './ListenerProfile';
import BackdropPicker from './BackdropPicker';
import { THEME_CONFIG } from './ThemeBackground';

const SIDEBAR_KEY = 'duet_studio_sidebar';
const LOBBY_THEME_KEY = 'duet_lobby_backdrop';
const COMPACT_STUDIO = '(max-width: 760px)';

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
    ['/profile', 'Profile', UserRound],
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

function StudioSearch() {
  const feed = useFeature('community');
  const session = useCommunitySession();
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const term = input.trim();
  useEffect(() => {
    const timer = setTimeout(() => setQuery(term), 350);
    return () => clearTimeout(timer);
  }, [term]);
  const ready = term && term !== '@' && term === query && session !== undefined;
  const { data, error, refresh } = useCommunityData(ready ? '/search?q=' + encodeURIComponent(query) : null, session?.access_token);
  return <form className="studio-search" role="search" onSubmit={event => { event.preventDefault(); setQuery(term); }}>
    <input autoFocus type="search" aria-label={feed ? 'Find people or posts' : 'Find people'} placeholder={feed ? 'Name, @username or post text' : 'Name or @username'} maxLength={80}
      autoCapitalize="none" autoCorrect="off" value={input} onChange={event => setInput(event.target.value)} />
    {!term || term === '@' ? <p>Use @username to find an exact match.</p>
      : error ? <p role="alert">{error} <button type="button" onClick={refresh}>Retry</button></p>
      : !data ? <p role="status">Searching…</p>
      : !data.people.length && (!feed || !data.posts.length) ? <p role="status">No matches found.</p>
      : <>
        {data.people.length > 0 && <h3>People</h3>}
        {data.people.map(person => <a key={person.handle} href={'/profile/' + encodeURIComponent(person.handle)}>
          <strong>{person.name}</strong>{person.username && <span>@{person.username}</span>}
        </a>)}
        {feed && data.posts.length > 0 && <h3>Posts</h3>}
        {feed && data.posts.map(post => <a key={post.id} href={'/community?post=' + encodeURIComponent(post.id)}>
          <strong>{post.author.name}</strong><span>{post.text || post.song?.title || (post.hasVideo ? 'Video' : 'Photo')}</span>
        </a>)}
      </>}
  </form>;
}

export function NotificationBell() {
  const { entries } = useStudioActivity();
  const count = entries.filter(entry => entry.unread).length;
  return <StudioPopover label="Notifications" icon={Bell} count={count}><NotificationList /></StudioPopover>;
}

function StudioPopover({ label, icon: Icon, children, count = 0 }) {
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

function StudioProfileMenu() {
  const [guest, setGuest] = useState(loadListenerProfile);
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(accountsAvailable);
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
    const client = accountClient();
    if (!client) return;
    let active = true;
    let subscription;
    let request;
    let currentSession;
    function loadAccount(session) {
      currentSession = session;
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
      requestAccount(session.access_token, 'profile', { signal: controller.signal }).then(({ accountId, profile }) => {
        if (active && !controller.signal.aborted && profile && (!accountId || accountId === user.id)) setAccount({ ...profile, id: user.id });
      }).catch(() => { /* The session name remains available. */ });
    }
    const unsubscribeSaved = onAccountProfileSaved((accountId) => {
      if (currentSession?.user.id === accountId) loadAccount(currentSession);
    });
    // Supabase holds an auth lock during its callback. The account fetch is independent.
    client.then(({ auth }) => {
      if (active) subscription = auth.onAuthStateChange((_event, session) => loadAccount(session)).data.subscription;
    }).catch(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      request?.abort();
      unsubscribeSaved();
      subscription?.unsubscribe();
    };
  }, []);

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

  const profile = loading ? null : account || guest;
  return <div className="studio-profile-menu" ref={menu}>
    <button type="button" ref={trigger} className="studio-app-icon studio-profile-trigger" aria-label="Your profile"
      data-tooltip="Your profile" data-tooltip-edge="end" aria-controls={panelId} aria-expanded={open} onClick={() => {
        if (!open && !account) setGuest(loadListenerProfile());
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
          {!loading && <p className="studio-profile-type"><ListenerDot color={profile?.color} />{account ? 'Signed in' : 'Guest profile'}</p>}
        </div>
      </div>
      <a className="studio-app-button" href="/profile">View profile <ArrowUpRight size={16} aria-hidden="true" /></a>
      <a className="studio-profile-signin" href="/settings">Settings</a>
      {!account && !loading && <a className="studio-profile-signin" href="/sign-in">Sign in</a>}
    </aside>
  </div>;
}

export default function StudioShell({ path, theme, onThemeChange, toolbar, children }) {
  const enabled = useDestinationEnabled();
  const communityEnabled = enabled('/community');
  const [uncontrolledTheme, toggleUncontrolledTheme] = useStudioAppearance();
  const [compact, setCompact] = useState(() => Boolean(window.matchMedia?.(COMPACT_STUDIO).matches));
  const [menuOpen, setMenuOpen] = useState(false);
  const [backdrop, setBackdrop] = useState(() => {
    try {
      const saved = localStorage.getItem(LOBBY_THEME_KEY);
      if (Object.hasOwn(THEME_CONFIG, saved)) return saved;
    } catch { /* Use the Studio backdrop when storage is unavailable. */ }
    return 'studio';
  });
  const [glass, setGlass] = useState(getGlassAppearance);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try { return localStorage.getItem(SIDEBAR_KEY) !== 'hidden'; } catch { return true; }
  });
  const appearance = theme || uncontrolledTheme;
  const nextTheme = appearance === 'light' ? 'dark' : 'light';
  const navigationOpen = compact ? menuOpen : sidebarOpen;
  const navigationLabel = compact
    ? (navigationOpen ? 'Hide sidebar' : 'Show sidebar')
    : (navigationOpen ? 'Collapse sidebar' : 'Expand sidebar');
  const NavigationIcon = compact ? (navigationOpen ? X : Menu) : (navigationOpen ? PanelLeftClose : PanelLeftOpen);

  useEffect(() => {
    const media = window.matchMedia?.(COMPACT_STUDIO);
    if (!media) return;
    const update = () => setCompact(media.matches);
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    function close() { setMenuOpen(false); setRailTooltip(null); }
    document.addEventListener('duet:navigate', close);
    return () => document.removeEventListener('duet:navigate', close);
  }, []);

  function toggleNavigation() {
    if (compact) {
      setMenuOpen(!menuOpen);
      return;
    }
    const next = !sidebarOpen;
    setSidebarOpen(next);
    try { localStorage.setItem(SIDEBAR_KEY, next ? 'shown' : 'hidden'); } catch { /* Keep the current layout for this visit. */ }
  }

  function chooseBackdrop(next) {
    setBackdrop(next);
    try { localStorage.setItem(LOBBY_THEME_KEY, next); } catch { /* Keep the backdrop for this visit. */ }
  }

  function chooseGlass(enabled) {
    setGlass(enabled);
    saveGlassAppearance(enabled);
  }

  const [guestProfile] = useState(loadListenerProfile);
  const [railTooltip, setRailTooltip] = useState(null);
  function showRailTooltip(event, label) {
    if (navigationOpen || compact) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setRailTooltip({ label, top: rect.top + rect.height / 2, left: rect.right + 12 });
  }
  function hideRailTooltip() {
    setRailTooltip(null);
  }
  const backdropConfig = THEME_CONFIG[backdrop] || THEME_CONFIG.velvet;
  const backdropStyle = backdropConfig ? {
    '--studio-backdrop': backdropConfig.image ? `url(${backdropConfig.image})` : 'none',
    '--studio-mesh-dark': backdropConfig.mesh,
    '--studio-mesh-light': backdropConfig.lightMesh,
  } : undefined;
  return <StudioActivity><div className="studio-application" data-theme={appearance} data-sidebar-open={navigationOpen}
    data-backdrop={backdrop} data-glass={glass ? 'on' : 'off'}
    style={backdropStyle}>
    <header className="studio-app-toolbar">
      <div className="studio-app-toolbar-start">
        <a className="studio-app-brand" href="/studio" aria-label="Duet lobby">
          <img src="/duet-icon.svg" alt="" width="30" height="30" />{navigationOpen && <span>Duet</span>}
        </a>
        <button type="button" className="studio-app-icon studio-app-menu" aria-label={navigationLabel} data-tooltip={navigationLabel} data-tooltip-edge="start"
          aria-expanded={navigationOpen} aria-controls="studio-navigation" onClick={toggleNavigation}>
          <NavigationIcon size={19} aria-hidden="true" />
        </button>
      </div>
      <div className="studio-app-toolbar-actions">
        {toolbar}
          <StudioPopover label="Search" icon={Search}><StudioSearch /></StudioPopover>
          <NotificationBell />
        <BackdropPicker lobby theme={backdrop} onChange={chooseBackdrop} glass={glass} onGlassChange={chooseGlass} />
        <button type="button" className="studio-app-icon studio-app-theme" aria-label={`Switch to ${nextTheme} mode`}
          data-tooltip={`${nextTheme === 'light' ? 'Light' : 'Dark'} mode`} data-tooltip-edge="end" onClick={onThemeChange || toggleUncontrolledTheme}>
          {nextTheme === 'light' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
        </button>
        <StudioProfileMenu />
      </div>
    </header>
    <aside className="studio-app-rail" id="studio-navigation" hidden={compact && !navigationOpen}>
      {destinations.map(([heading, links]) => [
        heading === 'Community' && !communityEnabled ? 'Social' : heading, links.filter(([href]) => enabled(href)),
      ]).filter(([, links]) => links.length).map(([heading, items]) => <nav key={heading} aria-label={heading}>
        <h2>{heading}</h2>
        {items.map(([href, label, Icon]) => <a key={href} href={href} aria-label={label}
          onMouseEnter={(event) => showRailTooltip(event, label)}
          onMouseLeave={hideRailTooltip}
          onFocus={(event) => showRailTooltip(event, label)}
          onBlur={hideRailTooltip}
          aria-current={path === href ? 'page' : undefined}>
          <Icon size={17} aria-hidden="true" /><span>{label}</span>
        </a>)}
      </nav>)}
      <div className="studio-rail-footer">
        <a className="studio-rail-profile-chip" href="/profile" aria-label="Open your profile"
          onMouseEnter={(event) => showRailTooltip(event, guestProfile?.name || 'Profile')}
          onMouseLeave={hideRailTooltip}
          onFocus={(event) => showRailTooltip(event, guestProfile?.name || 'Profile')}
          onBlur={hideRailTooltip}>
          <span className="studio-rail-avatar" aria-hidden="true">
            {guestProfile?.avatar ? <ListenerAvatar avatar={guestProfile.avatar} /> : (guestProfile?.name?.[0]?.toUpperCase() || <UserRound size={15} />)}
          </span>
          {navigationOpen && (
            <span className="studio-rail-profile-meta">
              <strong>{guestProfile?.name || 'Guest listener'}</strong>
              <small>{guestProfile?.username ? `@${guestProfile.username}` : 'View profile'}</small>
            </span>
          )}
        </a>
        <a className="studio-app-site-link" href="/" aria-label="Visit Duet website"
          onMouseEnter={(event) => showRailTooltip(event, 'Visit Duet website')}
          onMouseLeave={hideRailTooltip}
          onFocus={(event) => showRailTooltip(event, 'Visit Duet website')}
          onBlur={hideRailTooltip}><span>Visit Duet website</span><ArrowUpRight size={15} aria-hidden="true" /></a>
      </div>
    </aside>
    {railTooltip && !navigationOpen && !compact && (
      <div className="studio-rail-floating-tooltip" role="tooltip" style={{ top: railTooltip.top, left: railTooltip.left }}>
        {railTooltip.label}
      </div>
    )}
    <div className="studio-app-content">{typeof children === 'function' ? children(appearance, { glass, chooseGlass, toggleTheme: onThemeChange || toggleUncontrolledTheme }) : children}</div>
    <nav className="studio-mobile-dock" aria-label="Quick navigation">
      {[[House, 'Lobby', '/studio'], [Radio, 'Live', '/live'], [UsersRound, 'Feed', '/community'], [MessageCircle, 'Inbox', '/messages']].filter(([, , href]) => enabled(href)).map(([Icon, label, href]) =>
        <a key={href} href={href} aria-current={path === href ? 'page' : undefined}><Icon size={19} aria-hidden="true" />{label}</a>)}
    </nav>
  </div></StudioActivity>;
}
