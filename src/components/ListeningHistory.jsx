import { useDestinationEnabled } from '../services/features';
import { ListenerDot } from './ListenerProfile';
import OfflineEmailSetting from './OfflineEmailSetting';
import AccountProfile from './AccountProfile';
import RoomSwitch from './RoomSwitch';
import GlassSlider from './GlassSlider';
import {
  ArrowLeft,
  BarChart3,
  Bell,
  Bookmark,
  ChevronRight,
  History,
  KeyRound,
  LogOut,
  Moon,
  Search,
  Shield,
  Sun,
  Trash2,
  UserRound,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { searchMusicBackend } from '../services/apiClient';
import { groupHistory, requestHistory } from '../services/historyClient';
import { getHomeTheme } from '../utils/appearance';

const REPLAY_TRACK_LIMIT = 50;

export default function ListeningHistory({
  onBack,
  onReplay,
  view = 'history',
  appearance = getHomeTheme(),
  glass,
  onGlassChange,
  onToggleTheme,
}) {
  const enabled = useDestinationEnabled();
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [songQuery, setSongQuery] = useState('');
  const [settingsQuery, setSettingsQuery] = useState('');
  const [matches, setMatches] = useState(null);

  useEffect(() => {
    if (!songQuery) return;
    const controller = new AbortController();
    searchMusicBackend(songQuery, controller.signal).then(({ items }) => {
      if (!controller.signal.aborted) setMatches(items.filter(({ youtubeId }) => youtubeId));
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [songQuery]);

  async function replay(tracks, replaySessionId) {
    setBusy(true);
    try { await onReplay(tracks, replaySessionId); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (view !== 'history') return;
    const controller = new AbortController();
    requestHistory({ signal: controller.signal }).then(setSessions).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [view]);

  async function clear() {
    setBusy(true);
    setError('');
    try {
      await requestHistory({ method: 'DELETE' });
      setSessions([]);
      setConfirmClear(false);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const normalizedQuery = settingsQuery.trim().toLowerCase();
  const matchesFilter = (label, subtitle = '') => !normalizedQuery || `${label} ${subtitle}`.toLowerCase().includes(normalizedQuery);

  const accountRows = [
    { href: '/settings/profile', icon: UserRound, label: 'Edit profile & photo', subtitle: 'Name, @username, bio, and profile photo' },
    { href: '/sign-in', icon: KeyRound, label: 'Account & login', subtitle: 'Password, email, and session access' },
    { href: '/messages', icon: Bell, label: 'Notifications', subtitle: 'Replies, messages, and room alerts' },
  ].filter((item) => matchesFilter(item.label, item.subtitle));

  const usageRows = [
    enabled('/history') && { href: '/history', icon: History, label: 'Listening history', subtitle: 'Browse and replay past sessions' },
    enabled('/recap') && { href: '/recap', icon: BarChart3, label: 'Monthly recap', subtitle: 'Top tracks, artists, and hours listened' },
    { href: '/profile?tab=saved', icon: Bookmark, label: 'Saved posts & drafts', subtitle: 'Quick access to bookmarks and drafts' },
  ].filter(Boolean).filter((item) => matchesFilter(item.label, item.subtitle));

  const showGlassRow = matchesFilter('Glass mode', 'Frosted Liquid Glass translucency');
  const showThemeRow = matchesFilter('Dark Light mode theme appearance', appearance === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  const showPrivacyRow = matchesFilter('Privacy storage', 'Guest profile and local device data');
  const showClearRow = matchesFilter('Clear listening history delete data', 'Remove saved sessions on this device');

  return (
    <main className="duet-library" data-theme={appearance} data-view={view}>
      <div className={view === 'settings' ? 'duet-library-inner ig-settings-shell' : 'duet-library-inner space-y-6'}>
        <button className="studio-back studio-library-back" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /> Back to lobby</button>
        <h1 className="text-3xl font-bold">{{ profile: 'Profile', settings: 'Settings', history: 'Listening history' }[view]}</h1>
        {view === 'history' && <p className="text-zinc-600">Your guest history is available on this device.</p>}
        {error && <p role="alert">{error}</p>}
        {view === 'profile' ? <AccountProfile /> : songQuery ? (
          <section className="space-y-3">
            <button className="min-h-12" onClick={() => setSongQuery('')}>Back to sessions</button>
            <h2 className="font-bold">Search results for {songQuery}</h2>
            {matches === null ? !error && <p role="status">Searching…</p> : matches.length ? (
              <ul>{matches.map((match) => (
                <li key={match.id}>
                  <button className="min-h-12 text-left" disabled={busy} onClick={() => replay([match])}>
                    Add {match.title} · {match.artist}
                  </button>
                </li>
              ))}</ul>
            ) : <p>No playable matches found.</p>}
          </section>
        ) : view === 'settings' ? (
          <div className="ig-settings-list">
            <div className="ig-settings-search" role="search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search settings"
                placeholder="Search settings"
                value={settingsQuery}
                onChange={(event) => setSettingsQuery(event.target.value)}
              />
            </div>

            {accountRows.length > 0 && (
              <section className="ig-settings-group" aria-labelledby="studio-settings-account">
                <h2 id="studio-settings-account">Your account</h2>
                <div className="ig-settings-card">
                  {accountRows.map(({ href, icon: Icon, label, subtitle }) => (
                    <a key={href} href={href} className="ig-settings-row">
                      <span className="ig-settings-row-icon" aria-hidden="true"><Icon size={18} /></span>
                      <span className="ig-settings-row-text">
                        <strong>{label}</strong>
                        <small>{subtitle}</small>
                      </span>
                      <ChevronRight size={16} className="ig-settings-chevron" aria-hidden="true" />
                    </a>
                  ))}
                  {!normalizedQuery && (
                    <div className="ig-settings-inline-account">
                      <AccountProfile settings />
                      <OfflineEmailSetting />
                      {typeof window !== 'undefined' && (localStorage.getItem('duet_listener_profile') || localStorage.getItem('duet_local_auth_token')) && (
                        <button
                          type="button"
                          className="ig-btn-ghost-danger ig-settings-logout-btn"
                          onClick={() => {
                            try {
                              localStorage.removeItem('duet_listener_profile');
                              localStorage.removeItem('duet_local_auth_token');
                            } catch { /* ignore */ }
                            window.location.assign('/');
                          }}
                        >
                          <LogOut size={15} aria-hidden="true" />
                          Log out
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}

            {usageRows.length > 0 && (
              <section className="ig-settings-group" aria-labelledby="studio-settings-usage">
                <h2 id="studio-settings-usage">How you use Duet</h2>
                <div className="ig-settings-card">
                  {usageRows.map(({ href, icon: Icon, label, subtitle }) => (
                    <a key={href} href={href} className="ig-settings-row">
                      <span className="ig-settings-row-icon" aria-hidden="true"><Icon size={18} /></span>
                      <span className="ig-settings-row-text">
                        <strong>{label}</strong>
                        <small>{subtitle}</small>
                      </span>
                      <ChevronRight size={16} className="ig-settings-chevron" aria-hidden="true" />
                    </a>
                  ))}
                </div>
              </section>
            )}

            {(showGlassRow || showThemeRow) && (
              <section className="ig-settings-group" aria-labelledby="studio-settings-appearance">
                <h2 id="studio-settings-appearance">App &amp; appearance</h2>
                <div className="ig-settings-card">
                  {showGlassRow && (
                    <div className="ig-settings-row ig-settings-row-slider">
                      <GlassSlider onChange={(val) => onGlassChange?.(val > 0)} />
                    </div>
                  )}
                  {showThemeRow && onToggleTheme && (
                    <div className="ig-settings-row ig-settings-row-toggle">
                      <span className="ig-settings-row-icon" aria-hidden="true">
                        {appearance === 'dark' ? <Moon size={18} /> : <Sun size={18} />}
                      </span>
                      <span className="ig-settings-row-text">
                        <strong>Dark mode</strong>
                        <small>{appearance === 'dark' ? 'Currently using dark velvet glass' : 'Currently using frosted light glass'}</small>
                      </span>
                      <RoomSwitch className="ig-settings-switch" checked={appearance === 'dark'} onChange={() => onToggleTheme()}>
                        <span className="sr-only">Dark mode</span>
                      </RoomSwitch>
                    </div>
                  )}
                </div>
              </section>
            )}

            {(showPrivacyRow || showClearRow) && (
              <section className="ig-settings-group" aria-labelledby="studio-settings-data">
                <h2 id="studio-settings-data">Data &amp; privacy</h2>
                <div className="ig-settings-card">
                  {showPrivacyRow && (
                    <div className="ig-settings-row">
                      <span className="ig-settings-row-icon" aria-hidden="true"><Shield size={18} /></span>
                      <span className="ig-settings-row-text">
                        <strong>Privacy &amp; storage</strong>
                        <small>Your guest photo, drafts, and history stay on this device.</small>
                      </span>
                    </div>
                  )}
                  {showClearRow && (
                    <div className="ig-settings-row ig-settings-row-danger">
                      <span className="ig-settings-row-icon" aria-hidden="true"><Trash2 size={18} /></span>
                      <span className="ig-settings-row-text">
                        <strong>Clear listening history</strong>
                        <small>{confirmClear ? 'Are you sure? This removes history on this device.' : 'Delete locally stored listening sessions'}</small>
                      </span>
                      <div className="ig-settings-danger-actions">
                        {confirmClear && (
                          <button type="button" className="ig-btn-secondary" onClick={() => setConfirmClear(false)}>Cancel</button>
                        )}
                        <button type="button" data-tone="danger" disabled={busy} aria-busy={busy}
                          onClick={confirmClear ? clear : () => setConfirmClear(true)}>
                          {busy ? 'Clearing…' : confirmClear ? 'Clear now' : 'Clear'}
                        </button>
                      </div>
                    </div>
                  )}
                  {sessions?.length === 0 && <p className="ig-settings-status" role="status">History cleared.</p>}
                </div>
              </section>
            )}

            {normalizedQuery && !accountRows.length && !usageRows.length && !showGlassRow && !showThemeRow && !showPrivacyRow && !showClearRow && (
              <p className="ig-settings-empty" role="status">No settings match “{settingsQuery}”.</p>
            )}
          </div>
        ) : sessions ? (
          sessions.length ? Object.entries(groupHistory(sessions)).map(([label, entries]) => entries.length > 0 && (
            <section className="space-y-4" key={label}>
              <h2 className="text-xl font-bold">{label}</h2>
              {entries.map((session) => (
                <article key={session.id} className="space-y-3 rounded-2xl border border-zinc-200 p-4">
                  <h3 className="font-bold">{session.roomName}</h3>
                  <p className="text-sm text-zinc-600">{new Date(session.startedAt).toLocaleDateString()} · {session.memberNames.map((name, index) => (
                    <React.Fragment key={name}>{index > 0 && ', '}<ListenerDot color={session.memberColors?.[name]} />{name}</React.Fragment>
                  ))}</p>
                  <ul>{session.plays.map((play) => (
                    <li key={play.id}>
                      <button className="min-h-12 text-left" onClick={() => {
                        setMatches(null);
                        setError('');
                        setSongQuery(`${play.title} ${play.artist}`);
                      }}>
                        {play.title} · {play.artist}
                      </button>
                    </li>
                  ))}</ul>
                  <button className="ig-btn-primary" disabled={busy}
                    onClick={() => replay(session.plays.slice(0, REPLAY_TRACK_LIMIT).map((play) => play.track), session.id)}>
                    {session.plays.length > REPLAY_TRACK_LIMIT
                      ? `Replay first ${REPLAY_TRACK_LIMIT} of ${session.plays.length} songs`
                      : `Replay — ${session.plays.length} ${session.plays.length === 1 ? 'song' : 'songs'}, ${Math.max(1, Math.round(session.plays.reduce((seconds, play) => seconds + (play.secondsListened || 0), 0) / 60))} min`}
                  </button>
                </article>
              ))}
            </section>
          )) : <p>No listening history yet.</p>
        ) : !error && <p role="status">Loading history…</p>}
      </div>
    </main>
  );
}
