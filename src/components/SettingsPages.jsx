import React, { useEffect, useState } from 'react';
import {
  ArrowLeft, Bell, ChevronRight, CircleHelp, Database, Download, HardDrive,
  Info, KeyRound, LogOut, Moon, Music2, Palette, Play, Search, Shield, Sun,
  Trash2, UserRound, Wifi,
} from 'lucide-react';
import AccountProfile from './AccountProfile';
import AndroidNotificationSettings from './AndroidNotificationSettings';
import BackdropPicker from './BackdropPicker';
import GlassSlider from './GlassSlider';
import OfflineEmailSetting from './OfflineEmailSetting';
import RoomSwitch from './RoomSwitch';
import {
  AccessibilitySettingsSection, AppUpdateSettingsSection, StorageSettingsSection,
} from './AppSettingsSections';
import { useCommunitySession } from '../services/communityClient';
import { getNativeAppInfo } from '../services/nativePlatform';
import { isDesktopApp, openDesktopSettings } from '../desktop/desktop.js';

/**
 * Settings 1.0.33 (Sumit-approved plan): three short levels —
 * Settings home (groups only) -> group page -> pill tabs inside.
 * One action, one place: Storage lives only in Privacy & Storage ->
 * Storage; Log out is last on the home page; deep links use
 * /settings?group=<group>&tab=<tab> and Back returns to Settings home.
 */
export const SETTINGS_GROUPS = [
  {
    id: 'account', label: 'Account', icon: UserRound,
    detail: 'Profile, security and connected accounts',
    tabs: [['profile', 'Profile'], ['security', 'Security'], ['connected', 'Connected']],
    keywords: 'account profile name photo username bio email password google login sign in security connected',
  },
  {
    id: 'appearance', label: 'Appearance', icon: Palette,
    detail: 'Dark or light, theme and motion',
    tabs: [['mode', 'Mode'], ['theme', 'Theme'], ['motion', 'Motion']],
    keywords: 'appearance dark light mode theme plum velvet motion reduce font size glass accessibility',
  },
  {
    id: 'notifications', label: 'Notifications', icon: Bell,
    detail: 'Messages, follows, rooms and sound',
    tabs: [['general', 'General'], ['social', 'Social'], ['rooms', 'Rooms']],
    keywords: 'notifications alerts messages follows likes comments mentions invites sound vibration update',
  },
  {
    id: 'playback', label: 'Playback', icon: Play,
    detail: 'Audio quality, Auto-DJ and sleep timer',
    tabs: [['audio', 'Audio'], ['autodj', 'Auto-DJ'], ['timer', 'Timer']],
    keywords: 'playback audio quality data saver auto-dj sleep timer music',
  },
  {
    id: 'privacy', label: 'Privacy & Storage', icon: Shield,
    detail: 'Privacy, storage on this device, blocked people',
    tabs: [['privacy', 'Privacy'], ['storage', 'Storage'], ['blocked', 'Blocked']],
    keywords: 'privacy storage cache app data temp clear space blocked history delete guest',
  },
  {
    id: 'app', label: 'App', icon: Download,
    detail: 'Updates and downloads',
    tabs: [['updates', 'Updates'], ['data', 'Data']],
    keywords: 'app updates update version download apk wifi data',
  },
  {
    id: 'help', label: 'Help', icon: CircleHelp,
    detail: 'Support, about and legal',
    tabs: [['support', 'Support'], ['about', 'About'], ['legal', 'Legal']],
    keywords: 'help support report problem about version terms privacy legal',
  },
];

function readPref(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch { return fallback; }
}
function writePref(key, value) {
  try { localStorage.setItem(key, value); } catch { /* preference stays for this visit */ }
}

function Row({ icon: Icon, title, detail, href, value, children, danger }) {
  const body = (<>
    {Icon && <span className="ig-settings-row-icon" aria-hidden="true"><Icon size={18} /></span>}
    <span className="ig-settings-row-text">
      <strong>{title}</strong>
      {detail && <small>{detail}</small>}
    </span>
    {value && <span className="duet-settings-value">{value}</span>}
    {href && <ChevronRight size={16} className="ig-settings-chevron" aria-hidden="true" />}
    {children}
  </>);
  const className = `ig-settings-row${danger ? ' ig-settings-row-danger' : ''}`;
  return href
    ? <a href={href} className={className}>{body}</a>
    : <div className={className}>{body}</div>;
}

function ToggleRow({ icon, title, detail, checked, onChange, label }) {
  // Whole row toggles, not just the small switch; clicks on the switch
  // itself (or any inner button) keep their own single toggle.
  const rowClick = (event) => {
    if (event.target.closest('button, a, input, select, textarea')) return;
    onChange(!checked);
  };
  return (
    <div className="ig-settings-row ig-settings-row-toggle" onClick={rowClick}>
      {icon && <span className="ig-settings-row-icon" aria-hidden="true">{React.createElement(icon, { size: 18 })}</span>}
      <span className="ig-settings-row-text"><strong>{title}</strong>{detail && <small>{detail}</small>}</span>
      <RoomSwitch className="ig-settings-switch" checked={checked} onChange={onChange}>
        <span className="sr-only">{label || title}</span>
      </RoomSwitch>
    </div>
  );
}

export default function SettingsPages({
  appearance, glass, onGlassChange, onToggleTheme, backdrop, chooseBackdrop, onBack,
  onClearHistory, historyCleared,
}) {
  const session = useCommunitySession();
  const [query, setQuery] = useState('');
  const [route, setRoute] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const group = SETTINGS_GROUPS.find((item) => item.id === params.get('group'));
    const tab = group?.tabs.some(([id]) => id === params.get('tab')) ? params.get('tab') : group?.tabs[0][0];
    return { group: group?.id || null, tab: tab || null };
  });
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmDeleteGuest, setConfirmDeleteGuest] = useState(false);
  const [guestDeleted, setGuestDeleted] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [dataSaver, setDataSaver] = useState(() => readPref('duet-data-saver', '0') === '1');
  const [autoDjDefault, setAutoDjDefault] = useState(() => readPref('duet-auto-dj-default', '1') === '1');
  const [sleepDefault, setSleepDefault] = useState(() => readPref('duet-sleep-timer-default', 'off'));
  const [wifiOnly, setWifiOnly] = useState(() => readPref('duet-download-wifi-only', '0') === '1');
  const [profileVisibility, setProfileVisibility] = useState(() => readPref('duet-profile-visibility', 'public'));
  const [whoCanMessage, setWhoCanMessage] = useState(() => readPref('duet-who-can-message', 'followers'));
  const [reportText, setReportText] = useState('');
  const [reportSent, setReportSent] = useState(false);

  const hasGuestData = !guestDeleted && Boolean(
    readPref('duet_listener_profile', '') || readPref('duet_local_auth_token', '')
    || readPref('duet-android-guest', ''));

  function navigate(group, tab) {
    const next = { group, tab: tab || SETTINGS_GROUPS.find((item) => item.id === group)?.tabs[0][0] || null };
    setRoute(next);
    const url = group ? `/settings?group=${group}&tab=${next.tab}` : '/settings';
    window.history.pushState(null, '', url);
    window.scrollTo({ top: 0 });
  }

  useEffect(() => {
    const onPop = () => {
      const params = new URLSearchParams(window.location.search);
      const group = SETTINGS_GROUPS.find((item) => item.id === params.get('group'));
      setRoute({ group: group?.id || null, tab: group?.tabs.some(([id]) => id === params.get('tab')) ? params.get('tab') : group?.tabs[0][0] || null });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  async function logOut() {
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
  }

  const group = SETTINGS_GROUPS.find((item) => item.id === route.group);
  const version = getNativeAppInfo()?.versionName;

  if (!group) {
    const term = query.trim().toLowerCase();
    const visible = SETTINGS_GROUPS.filter((item) => !term
      || `${item.label} ${item.detail} ${item.keywords}`.toLowerCase().includes(term));
    return (
      <div className="ig-settings-list duet-settings-home">
        <div className="ig-settings-search" role="search">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Search settings" placeholder="Search settings"
            value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <section className="ig-settings-group" aria-label="Settings groups">
          <div className="ig-settings-card">
            {visible.map(({ id, label, detail, icon: Icon }) => (
              <button key={id} type="button" className="ig-settings-row duet-settings-group-row"
                onClick={() => navigate(id)}>
                <span className="ig-settings-row-icon" aria-hidden="true"><Icon size={18} /></span>
                <span className="ig-settings-row-text"><strong>{label}</strong><small>{detail}</small></span>
                <ChevronRight size={16} className="ig-settings-chevron" aria-hidden="true" />
              </button>
            ))}
            {!visible.length && <p className="ig-settings-empty" role="status">No settings match “{query}”.</p>}
          </div>
        </section>
        {/* Log out: last, red, confirmed. */}
        <section className="ig-settings-group" aria-label="Log out">
          <div className="ig-settings-card">
            {confirmLogout ? (
              <div className="ig-settings-row" role="group" aria-label="Confirm log out">
                <span className="ig-settings-row-text">
                  <strong>Log out of Duet?</strong>
                  <small>You can sign in again any time. Your rooms and profile stay saved.</small>
                </span>
                <button type="button" className="ig-btn-secondary" onClick={() => setConfirmLogout(false)}>Cancel</button>
                <button type="button" data-tone="danger" className="ig-btn-ghost-danger" onClick={logOut}>Log out</button>
              </div>
            ) : (
              <button type="button" className="ig-settings-row duet-settings-logout" onClick={() => setConfirmLogout(true)}>
                <span className="ig-settings-row-icon" aria-hidden="true"><LogOut size={18} /></span>
                <span className="ig-settings-row-text"><strong>Log out</strong></span>
              </button>
            )}
          </div>
        </section>
      </div>
    );
  }

  const tab = route.tab || group.tabs[0][0];
  const tabIndex = group.tabs.findIndex(([id]) => id === tab);
  const swipe = {
    onTouchStart: (event) => { swipe.x = event.touches?.[0]?.clientX; },
    onTouchEnd: (event) => {
      const end = event.changedTouches?.[0]?.clientX;
      if (swipe.x == null || end == null || Math.abs(end - swipe.x) < 56) return;
      const next = group.tabs[Math.min(group.tabs.length - 1, Math.max(0, tabIndex + (end < swipe.x ? 1 : -1)))];
      if (next) navigate(group.id, next[0]);
    },
  };

  return (
    <div className="ig-settings-list duet-settings-page" data-settings-group={group.id} {...swipe}>
      <button type="button" className="studio-back duet-settings-back" onClick={() => navigate(null)}>
        <ArrowLeft size={16} aria-hidden="true" /> Settings
      </button>
      <h2 className="duet-settings-page-title">{group.label}</h2>
      <div className="duet-settings-tabs" role="tablist" aria-label={`${group.label} sections`}>
        {group.tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id}
            data-active={tab === id || undefined} onClick={() => navigate(group.id, id)}>{label}</button>
        ))}
      </div>

      <div className="duet-settings-tab-body" role="tabpanel" aria-label={group.tabs[tabIndex]?.[1]}>
        {group.id === 'account' && tab === 'profile' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <Row icon={UserRound} title="Edit profile & photo" detail="Name, @username, bio, and profile photo" href="/settings/profile" />
            <Row icon={UserRound} title="View profile" detail="How other listeners see you" href="/profile" />
            <Row icon={Music2} title="Favourite genres" detail="Genres shown on your profile" href="/settings/profile" />
          </div></section>
        )}
        {group.id === 'account' && tab === 'security' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <Row icon={KeyRound} title="Account & login" detail="Email, password and session access" href="/sign-in" />
            <div className="ig-settings-inline-account">
              <AccountProfile settings hideLogout />
              <OfflineEmailSetting />
            </div>
            {hasGuestData && (confirmDeleteGuest ? (
              <div className="ig-settings-row" role="group" aria-label="Confirm deleting guest profile">
                <span className="ig-settings-row-text">
                  <strong>Delete guest profile?</strong>
                  <small>Delete your guest profile, local posts, saved items and drafts on this device? This cannot be undone.</small>
                </span>
                <button type="button" className="ig-btn-secondary" onClick={() => setConfirmDeleteGuest(false)}>Cancel</button>
                <button type="button" data-tone="danger" className="ig-btn-ghost-danger" onClick={() => {
                  try {
                    localStorage.removeItem('duet_listener_profile');
                    localStorage.removeItem('duet_local_posts');
                    localStorage.removeItem('duet_local_saved');
                    localStorage.removeItem('duet_local_drafts');
                    if (session === null) {
                      localStorage.removeItem('duet-android-guest');
                      localStorage.removeItem('duet_local_auth_token');
                    }
                  } catch { /* ignore */ }
                  setConfirmDeleteGuest(false);
                  setGuestDeleted(true);
                  if (session === null) window.location.assign('/');
                }}>Delete guest profile</button>
              </div>
            ) : (
              <div className="ig-settings-row">
                <span className="ig-settings-row-icon" aria-hidden="true"><Trash2 size={18} /></span>
                <span className="ig-settings-row-text"><strong>Guest profile on this device</strong><small>Local posts, saved items and drafts</small></span>
                <button type="button" className="ig-btn-ghost-danger" onClick={() => setConfirmDeleteGuest(true)}>
                  Delete guest profile on this device
                </button>
              </div>
            ))}
            {guestDeleted && <p role="status">Guest profile deleted from this device.</p>}
          </div></section>
        )}
        {group.id === 'account' && tab === 'connected' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <Row icon={KeyRound} title="Google account"
              detail={session ? `Signed in as ${session.user.email || 'your Google account'}` : 'Sign in with Google to keep your profile across devices'}
              href={session ? undefined : '/sign-in'} value={session ? 'Connected' : undefined} />
            <Row icon={Play} title="Spotify Audio Only" detail="Connect Spotify Premium from the playback source picker in the lobby" />
          </div></section>
        )}

        {group.id === 'appearance' && tab === 'mode' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <ToggleRow icon={appearance === 'dark' ? Moon : Sun} title="Dark mode"
              detail={appearance === 'dark' ? 'Dark plum velvet' : 'Light lavender'}
              checked={appearance === 'dark'} onChange={() => onToggleTheme?.()} />
            <div className="ig-settings-row ig-settings-row-slider">
              <GlassSlider onChange={(value) => onGlassChange?.(value > 0)} />
            </div>
          </div></section>
        )}
        {group.id === 'appearance' && tab === 'theme' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <div className="ig-settings-row">
              <span className="ig-settings-row-text">
                <strong>Choose theme</strong>
                <small>Tap a theme.</small>
              </span>
            </div>
            {chooseBackdrop
              ? <BackdropPicker lobby popupConfirm theme={backdrop} onChange={chooseBackdrop} glass={glass} onGlassChange={onGlassChange} />
              : <p role="status">Theme picker is in the sidebar Appearance section.</p>}
          </div></section>
        )}
        {group.id === 'appearance' && tab === 'motion' && <AccessibilitySettingsSection />}

        {group.id === 'notifications' && <AndroidNotificationSettings tab={tab} embedded />}

        {group.id === 'playback' && tab === 'audio' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <ToggleRow icon={Play} title="Data saver" detail="Lower video quality to save data"
              checked={dataSaver} onChange={(on) => { setDataSaver(on); writePref('duet-data-saver', on ? '1' : '0'); }} />
            <Row icon={Play} title="Audio quality" detail="YouTube and JioSaavn play at the best quality your connection allows" value={dataSaver ? 'Data saver' : 'Best'} />
          </div></section>
        )}
        {group.id === 'playback' && tab === 'autodj' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <ToggleRow icon={Play} title="Auto-DJ in rooms I create"
              detail="Saved preference on this device. Hosts and DJs can change Auto-DJ in the room."
              checked={autoDjDefault} onChange={(on) => { setAutoDjDefault(on); writePref('duet-auto-dj-default', on ? '1' : '0'); }} />
          </div></section>
        )}
        {group.id === 'playback' && tab === 'timer' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <div className="ig-settings-row">
              <span className="ig-settings-row-text">
                <strong>Sleep timer default</strong>
                <small>Applied when you join a room. Change it any time in the room.</small>
              </span>
            </div>
            <div className="duet-settings-options" role="radiogroup" aria-label="Sleep timer default">
              {[['off', 'Off'], ['15', '15 min'], ['30', '30 min'], ['45', '45 min'], ['60', '1 hour'], ['end', 'End of queue']].map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={sleepDefault === value}
                  data-selected={sleepDefault === value || undefined}
                  onClick={() => { setSleepDefault(value); writePref('duet-sleep-timer-default', value); }}>{label}</button>
              ))}
            </div>
          </div></section>
        )}

        {group.id === 'privacy' && tab === 'privacy' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <div className="ig-settings-row">
              <span className="ig-settings-row-text">
                <strong>Profile visibility</strong>
                <small>Saved on this device. Public profiles can be found by @username.</small>
              </span>
            </div>
            <div className="duet-settings-options" role="radiogroup" aria-label="Profile visibility">
              {[['public', 'Public'], ['followers', 'Followers only']].map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={profileVisibility === value}
                  data-selected={profileVisibility === value || undefined}
                  onClick={() => { setProfileVisibility(value); writePref('duet-profile-visibility', value); }}>{label}</button>
              ))}
            </div>
            <div className="ig-settings-row">
              <span className="ig-settings-row-text">
                <strong>Who can message me</strong>
                <small>Saved on this device. Today, listeners who follow each other can message.</small>
              </span>
            </div>
            <div className="duet-settings-options" role="radiogroup" aria-label="Who can message me">
              {[['followers', 'People I follow back'], ['everyone', 'Everyone']].map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={whoCanMessage === value}
                  data-selected={whoCanMessage === value || undefined}
                  onClick={() => { setWhoCanMessage(value); writePref('duet-who-can-message', value); }}>{label}</button>
              ))}
            </div>
            <div className="ig-settings-row">
              <span className="ig-settings-row-icon" aria-hidden="true"><Shield size={18} /></span>
              <span className="ig-settings-row-text">
                <strong>What stays on this device</strong>
                <small>Guest profile, drafts and history stay on this device.</small>
              </span>
              <button type="button" aria-expanded={privacyOpen} onClick={() => setPrivacyOpen((open) => !open)}>
                {privacyOpen ? 'Hide' : 'View'}
              </button>
            </div>
            {privacyOpen && (
              <div className="ig-settings-row">
                <span className="ig-settings-row-text">
                  <small>
                    On this device: guest profile and photo, local posts/drafts, listening-history
                    identifier, appearance and playback-source preferences, and room reconnect info.
                    Signed-in profiles, posts, messages and saved posts are stored on Duet’s servers.
                    Clearing browser/app data removes the on-device items.
                  </small>
                  <a href="/privacy">Read the full Privacy &amp; storage page</a>
                </span>
              </div>
            )}
            <div className="ig-settings-row ig-settings-row-danger">
              <span className="ig-settings-row-icon" aria-hidden="true"><Trash2 size={18} /></span>
              <span className="ig-settings-row-text">
                <strong>Clear listening history</strong>
                <small>Delete locally stored listening sessions</small>
              </span>
              {onClearHistory}
            </div>
            {historyCleared && <p className="ig-settings-status" role="status">History cleared.</p>}
          </div></section>
        )}
        {group.id === 'privacy' && tab === 'storage' && <StorageSettingsSection />}
        {group.id === 'privacy' && tab === 'blocked' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <Row icon={Shield} title="Blocked people" detail="No blocked people. Blocking is not available yet — you can unfollow anyone from their profile." />
          </div></section>
        )}

        {group.id === 'app' && tab === 'updates' && (<>
          <AppUpdateSettingsSection />
          {isDesktopApp && (
            <section className="ig-settings-group"><div className="ig-settings-card">
              <div className="ig-settings-row">
                <span className="ig-settings-row-text">
                  <strong>Desktop settings</strong>
                  <small>Start with Windows, Windows notifications, chime and updates</small>
                </span>
                <button type="button" className="room-button" onClick={openDesktopSettings}>Open</button>
              </div>
            </div></section>
          )}
        </>)}
        {group.id === 'app' && tab === 'data' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <ToggleRow icon={Wifi} title="Download updates over Wi-Fi only"
              detail="Saved on this device. Android still asks before installing."
              checked={wifiOnly} onChange={(on) => { setWifiOnly(on); writePref('duet-download-wifi-only', on ? '1' : '0'); }} />
            <Row icon={Database} title="App data" detail="Cache and temp files are managed in Privacy & Storage → Storage" />
          </div></section>
        )}

        {group.id === 'help' && tab === 'support' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <div className="ig-settings-row">
              <span className="ig-settings-row-text">
                <strong>Report a problem</strong>
                <small>Tell us what happened. This opens your email app addressed to Duet support.</small>
              </span>
            </div>
            <label className="duet-settings-report">
              <span className="sr-only">Describe the problem</span>
              <textarea rows={4} maxLength={1000} value={reportText}
                placeholder="What went wrong? Which screen?"
                onChange={(event) => { setReportText(event.target.value); setReportSent(false); }} />
            </label>
            <a className="studio-app-button" data-variant="primary"
              href={`mailto:sumit500123@gmail.com?subject=${encodeURIComponent('Duet problem report')}&body=${encodeURIComponent(reportText)}`}
              onClick={() => setReportSent(true)}>Send report</a>
            {reportSent && <p role="status">Your email app should open with the report ready to send.</p>}
          </div></section>
        )}
        {group.id === 'help' && tab === 'about' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <Row icon={Info} title="About Duet" detail="One song. Same second. Listen together, in sync." value={version ? `v${version}` : 'Web'} />
            <Row icon={Info} title="Built by" detail="Sumit Jaiswal (Strange)" />
          </div></section>
        )}
        {group.id === 'help' && tab === 'legal' && (
          <section className="ig-settings-group"><div className="ig-settings-card">
            <Row icon={Shield} title="Terms & Privacy" detail="Privacy & storage policy" href="/privacy" />
            <Row icon={Shield} title="Billing and refunds" detail="Refund policy" href="/refund-policy" />
          </div></section>
        )}
      </div>
    </div>
  );
}
