import { InboxPlaceholder } from './components/InboxPlaceholder';
import { firstPresence } from './services/startup';
import { useStudioNavigation } from './services/studioNavigation';
import { useDestinationEnabled } from './services/features';
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { RoomProvider, useRoom } from './context/RoomContext';
import ListenerProfile from './components/ListenerProfile';
import StudioShell from './components/StudioShell';
import ErrorBoundary from './components/ErrorBoundary';
import { availableListenerColours } from './utils/listenerProfile';
import { accountSessionToken, mayHaveSession, requestAccount } from './services/accountClient';
import { isDesktopApp } from './desktop/desktop.js';
import { getHomeTheme } from './utils/appearance';
import { canUseSpotify, handleSpotifyCallback } from './utils/spotifyAuth';
import { resolvePlayableTrack, resolveYouTubeTrack } from './utils/artworkApi';

const ScheduledParties = lazy(() => import('./components/ScheduledParties'));
const MonthlyRecap = lazy(() => import('./components/MonthlyRecap'));
const ListeningHistory = lazy(() => import('./components/ListeningHistory'));
const JoinRequestDialog = lazy(() => import('./components/JoinRequestDialog'));
const LandingPage = lazy(() => import('./components/LandingPage'));
// Android app only: first-screen login (design v2). Lazy so the website
// and desktop bundles never load it unless the Android gate below passes.
const AndroidFirstScreen = lazy(() => import('./components/AndroidFirstScreen'));
// Android launch splash v5. Lazy + gated below so web/desktop never load it.
const AndroidSplash = lazy(() => import('./components/AndroidSplash'));
const isAndroidApp = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
const ANDROID_GUEST_KEY = 'duet-android-guest';
const InstallPage = lazy(() => import('./components/InstallPage'));
const AdminPage = lazy(() => import('./components/AdminPage'));
const AccountPage = lazy(() => import('./components/AccountPage'));
const AndroidUpdateBanner = lazy(() => import('./components/AndroidUpdateBanner'));
const AndroidOfflineBar = lazy(() => import('./components/AndroidOfflineBar'));
const KaraokeEntry = lazy(() => import('./components/KaraokeEntry'));
import { communityRequest } from './services/communityClient';
const MusicFriends = lazy(() => import('./components/MusicFriends'));
import { CommunityInbox, CommunityPage, CommunityProfile } from './services/studioPages';
import { StudioActivity } from './services/studioActivity';
const PUBLIC_PAGES = {
  '/live': 'live',
  '/tracks': 'tracks',
  '/how-it-works': 'guide',
  '/features': 'features',
  '/studio': 'studio',
  '/studio/create': 'create',
  '/studio/join': 'join',
};
const LEGACY_HOME_LINKS = {
  '#live-rooms': 'live',
  '#home-room-tracks': 'tracks',
};
const loadRoomView = () => import('./components/RoomView');
const RoomView = lazy(loadRoomView);

const LAST_ROOM_KEY = 'duet_last_room';
const SESSION_STORAGE_KEY = 'duet_active_session';

export function getAccountReturn() {
  if (location.pathname !== '/' && !/^\/(profile|studio|sign-in)\/?$/.test(location.pathname)) return null;
  const query = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.slice(1));
  const error = query.get('error_code') || hash.get('error_code') || query.get('error') || hash.get('error');
  if (error) {
    return { error: error === 'access_denied' ? 'Sign-in was cancelled. You can try again.' : 'This sign-in link didn’t work. Try signing in again.' };
  }
  // Android password reset: nativeAuth stores the recovery session, then
  // lands here with ?reset=1. Without this the link opened the first
  // screen / lobby and the password was never changed. AccountProfile
  // shows the set-new-password form for a recovery return and rejects
  // it if no session actually exists.
  if (query.get('reset') === '1') {
    return { recovery: true, incomingToken: null, hasCode: false, destination: '/studio' };
  }
  if (query.get('code') || hash.get('access_token')) {
    return {
      recovery: hash.get('type') === 'recovery' || query.get('type') === 'recovery',
      incomingToken: hash.get('access_token'),
      hasCode: query.has('code'),
      destination: '/studio',
    };
  }
  return null;
}

// Bug 35: pasted codes arrive as "ABC-234" / "abc 234" — strip hyphens
// and spaces and uppercase before validating. Anything else (e.g.
// "!!!!!!") is not a code: return null so callers show a clear error
// instead of sending garbage to the server.
export function normalizeJoinCode(raw) {
  const code = String(raw ?? '').replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z2-9]{6}$/.test(code) ? code : null;
}

export const JOIN_CODE_ERROR = 'Enter the 6-character room code — letters and numbers only, like ABC234.';

// Bug 35: profile handles are case-insensitive; compare/look up lowercase.
export function normalizeProfileHandle(raw) {
  const handle = String(raw ?? '').toLowerCase();
  return /^[a-z0-9-]{1,64}$/.test(handle) ? handle : null;
}

function getInviteCode(pathname = window.location.pathname) {
  const raw = /^\/room\/([A-Za-z2-9-]{6,9})\/?$/.exec(pathname)?.[1];
  return raw ? normalizeJoinCode(raw) : null;
}

function getRoomSessionToken(code) {
  try {
    const stored = JSON.parse(sessionStorage.getItem(SESSION_STORAGE_KEY) || 'null');
    return stored?.roomCode === code ? stored.sessionToken : undefined;
  } catch {
    return undefined;
  }
}

/* ——— Loading Spinner ——— */
function LoadingFallback({ message = 'Loading…', appearance = getHomeTheme() }) {
  return (
    <div
      className="duet-system-screen flex min-h-screen items-center justify-center"
      data-theme={appearance}
      role="status"
    >
      <div className="flex flex-col items-center gap-3">
        <div aria-hidden="true" className="h-8 w-8 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />
        <span className="text-sm font-semibold">{message}</span>
      </div>
    </div>
  );
}

/* ——— PWA Install Prompt (website only — never in the Windows app,
   where Duet is already installed) ——— */
function PWAInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (isDesktopApp) return undefined;
    const handler = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  if (isDesktopApp || !deferredPrompt || dismissed) return null;

  const handleInstall = async () => {
    deferredPrompt.prompt();
    const result = await deferredPrompt.userChoice;
    if (result.outcome === 'accepted') {
      setDeferredPrompt(null);
    }
    setDismissed(true);
  };

  return (
    <div className="duet-install-banner fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-md animate-fade-up rounded-2xl border border-white/10 bg-zinc-900/95 p-4 shadow-2xl backdrop-blur-xl sm:left-auto sm:right-6 sm:w-96">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center duet-install-icon rounded-xl bg-violet-600 text-white">
          <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 5v14M5 12l7 7 7-7" />
          </svg>
        </div>
        <div className="flex-1">
          <p className="text-sm font-bold text-white">Install Duet</p>
          <p className="mt-0.5 text-xs text-zinc-400">Add to your home screen for the best experience — instant launch, fullscreen, home-screen icon.</p>
        </div>
        <button
          onClick={() => setDismissed(true)}
          className="shrink-0 text-zinc-500 hover:text-white cursor-pointer"
          aria-label="Dismiss"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div className="mt-3 flex gap-2">
        <button
          onClick={() => setDismissed(true)}
          className="flex-1 rounded-full border border-white/10 bg-white/5 py-2 text-xs font-semibold text-zinc-300 hover:bg-white/10 cursor-pointer"
        >
          Not now
        </button>
        <button
          onClick={handleInstall}
          data-tone="primary"
          className="flex-1 rounded-full bg-violet-600 py-2 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
        >
          Install
        </button>
      </div>
    </div>
  );
}

/* ——— M7: dedicated screen for a room link that does not exist / expired.
   The URL stays at /room/<code>; this is NOT the landing page with a tiny
   error line. ——— */
function RoomNotFoundScreen({ code, onCreateRoom, onJoinRoom, roomLoading }) {
  const [joinCode, setJoinCode] = useState('');
  const [joinErr, setJoinErr] = useState('');

  const handleJoin = (e) => {
    e.preventDefault();
    const c = normalizeJoinCode(joinCode);
    if (!c) {
      setJoinErr(JOIN_CODE_ERROR);
      return;
    }
    setJoinErr('');
    onJoinRoom(c, 'youtube');
  };

  return (
    <div className="duet-system-screen flex min-h-screen items-center justify-center px-5">
      <div className="w-full max-w-md text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-rose-500/15 text-rose-400">
          <svg className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
        </div>
        <h1 className="mt-6 font-display text-3xl font-bold tracking-tight">
          This room doesn&apos;t exist or has expired
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-zinc-400">
          The link for room <span className="font-mono font-bold text-white">{code}</span> didn&apos;t
          lead anywhere. Rooms close when the host leaves, so the code may have
          expired — check the code, ask the host for a new link, or start your own room.
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <button
            onClick={() => onCreateRoom('youtube')}
            disabled={roomLoading}
            className="rounded-full bg-white px-6 py-3 text-sm font-bold text-zinc-950 transition hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
          >
            {roomLoading ? 'Creating your room…' : 'Start a new room'}
          </button>
          <button
            onClick={() => {
              if (window.location.pathname !== '/') {
                window.history.replaceState(null, '', '/');
              }
              window.location.reload();
            }}
            className="rounded-full border border-white/10 bg-white/5 px-6 py-3 text-sm font-semibold text-white transition hover:bg-white/10 cursor-pointer"
          >
            Back to home
          </button>
        </div>
        {roomLoading && (
          <p className="mt-3 text-xs text-zinc-500">
            Creating your room… this can take up to ~60 seconds while the server wakes up.
          </p>
        )}
        <form onSubmit={handleJoin} className="mx-auto mt-8 flex max-w-sm items-center rounded-full border border-white/10 bg-white/5 p-1 pl-4 backdrop-blur-sm transition focus-within:border-white/25">
          <input
            type="text"
            maxLength={8}
            value={joinCode}
            onChange={(e) => { setJoinCode(e.target.value.toUpperCase()); setJoinErr(''); }}
            placeholder="Try another code"
            aria-label="Room code"
            className="w-full bg-transparent text-sm font-medium tracking-wider text-white uppercase placeholder:normal-case placeholder:tracking-normal placeholder:text-zinc-500 focus:outline-none"
          />
          <button type="submit" disabled={roomLoading} className="shrink-0 rounded-full bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20 disabled:opacity-50 cursor-pointer">
            Join
          </button>
        </form>
        {joinErr && <p className="mt-2 text-xs font-medium text-rose-400">{joinErr}</p>}
      </div>
    </div>
  );
}

function DuetAppShell() {
  useEffect(() => {
    let pending = false;
    const heartbeat = async () => {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const token = await accountSessionToken();
        if (token) await requestAccount(token, 'presence', { method: 'POST' });
      } catch { /* Retry when the app is visible again. */ }
      finally { pending = false; }
    };
    const cancelFirst = firstPresence(heartbeat);
    const timer = setInterval(heartbeat, 45000);
    document.addEventListener('visibilitychange', heartbeat);
    return () => {
      cancelFirst();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', heartbeat);
    };
  }, []);
  const enabled = useDestinationEnabled();
  const {
    roomState,
    roomError,
    pendingApproval,
    cancelJoinRequest,
    createRoom,
    joinRoom,
    sendCommand,
    connectionStatus,
    clearRoomError,
    setRoomError,
  } = useRoom();
  const homeTheme = getHomeTheme();
  const [inviteFailure, setInviteFailure] = useState(null);
  const [resolvingInvite, setResolvingInvite] = useState(() => Boolean(getInviteCode()));
  const [demoActive, setDemoActive] = useState(() => window.location.pathname === '/demo');
  const [accountReturn, setAccountReturn] = useState(getAccountReturn);
  const activeCode = roomState?.roomCode;
  const move = useStudioNavigation(!demoActive && !accountReturn && !pendingApproval && (Boolean(activeCode) || !getInviteCode()),activeCode);
  const page = window.location.pathname.replace(/\/+$/, '') || '/';
  const docked = Boolean(activeCode && history.state?.duetDock === activeCode);
  const [roomNotice,setRoomNotice] = useState('');
  // Bumped after history.replaceState navigations done outside
  // useStudioNavigation (end-room -> Lobby, desktop start -> Lobby) so the
  // pathname-derived page below re-renders at the new route.
  const [, setRouteTick] = useState(0);
  // Android first screen: a guest who already continued skips it on later
  // cold opens (and is sent straight to the lobby, never the web landing).
  const [androidGuest, setAndroidGuest] = useState(() => {
    try { return localStorage.getItem(ANDROID_GUEST_KEY) === '1'; } catch { return false; }
  });
  // Code of a room the user just ended: hide its RoomView/dock overlay at
  // once, even while leaveRoom() is still waiting on the server ack.
  const [leavingRoomCode, setLeavingRoomCode] = useState(null);
  // Desktop start gate: a signed-in desktop launch must never flash (or
  // stick on) the landing page. When a stored Supabase session may exist,
  // hold on the loading screen until it is verified, then go to the Lobby.
  // Logged out (or after logout, when no session is stored) the landing
  // page renders immediately. Auth callbacks keep their own handling.
  const [desktopHomeGate, setDesktopHomeGate] = useState(() => (
    isDesktopApp && page === '/' && !accountReturn && mayHaveSession() ? 'checking' : 'open'
  ));
  function returnToRoom() {
    setRoomNotice('');
    move(null,false);
  }
  function keepRoom() {
    setRoomNotice('Return to your room and leave it before starting or joining another.');
  }
  // A new host-led session always takes priority over background browsing.
  useEffect(() => {
    if (roomState?.karaoke?.sessionId && docked) returnToRoom();
  }, [roomState?.karaoke?.sessionId, activeCode]);
  // The track selected in the sync playground (null = default).
  const [demoTrack, setDemoTrack] = useState(null);
  // M9: demo state lives here so leaving/re-entering the demo preserves its
  // paused state, track, queue and chat while the page is open.
  const [demoState, setDemoState] = useState(null);
  const [joinProfile, setJoinProfile] = useState(null);
  const [roomLoading, setRoomLoading] = useState(false);
  const [spotifyCallbackError, setSpotifyCallbackError] = useState('');
  const [spotifyRoomCode, setSpotifyRoomCode] = useState(null);
  const [roomNotFound, setRoomNotFound] = useState(null);
  const [isHandlingSpotifyCallback, setIsHandlingSpotifyCallback] = useState(
    () => window.location.pathname === '/spotify-callback'
  );
  const [lastRoomCode, setLastRoomCode] = useState(() => {
    try {
      return localStorage.getItem(LAST_ROOM_KEY) || '';
    } catch {
      return '';
    }
  });
  const joinAttemptedRef = useRef(null);
  const spotifyCallbackStartedRef = useRef(false);
  const publicReturnPath = useRef(Object.hasOwn(PUBLIC_PAGES, location.pathname) ? location.pathname : '/');

  useEffect(() => {
    // Android app at '/': the first screen shows the account-return error
    // itself, so do not bounce to the web /sign-in page there.
    if (accountReturn?.error && !(isAndroidApp && page === '/')) {
      window.history.replaceState(null, '', '/sign-in');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountReturn]);

  // Consume a saved sign-in intent (create/join) after an OAuth round-trip
  // lands on /studio, so the destination the user picked is not lost.
  useEffect(() => {
    if (page !== '/studio' || accountReturn?.error) return;
    let intent = '';
    try { intent = sessionStorage.getItem('duet-auth-intent') || ''; } catch { return; }
    if (!intent || intent === '/studio') return;
    if (!['/studio/create', '/studio/join'].includes(intent) && !/^\/room\/[A-Za-z2-9]{6}$/.test(intent)) return;
    try { sessionStorage.removeItem('duet-auth-intent'); } catch { /* ignore */ }
    window.history.replaceState(null, '', intent);
    setRouteTick((n) => n + 1);
  }, [page, accountReturn]);

  // Returning Android guest cold-opening '/': straight to the lobby.
  useEffect(() => {
    if (isAndroidApp && page === '/' && androidGuest && !accountReturn && !roomState) {
      window.history.replaceState(null, '', '/studio');
      setRouteTick((n) => n + 1);
    }
  }, [page, androidGuest, accountReturn, roomState]);

  const clearError = () => {
    if (typeof clearRoomError === 'function') clearRoomError();
    else if (typeof setRoomError === 'function') setRoomError(null);
  };

  // End-room destination: the Lobby (/studio), never the landing page.
  // SPA navigation (no reload) with every room overlay/dock state cleared:
  // history state drops duetDock, and the notice/invite/join overlays and
  // the rejoin-last-room prompts are reset so nothing sticks over the Lobby.
  function goToLobby({ keepRoomError = false } = {}) {
    setRoomNotice('');
    setInviteFailure(null);
    setRoomNotFound(null);
    setResolvingInvite(false);
    setJoinProfile(null);
    setLastRoomCode('');
    joinAttemptedRef.current = null;
    if (!keepRoomError) clearError();
    try {
      localStorage.removeItem(LAST_ROOM_KEY);
      localStorage.removeItem('duet-last-room');
      localStorage.removeItem('duet-now-playing');
    } catch { /* storage unavailable */ }
    window.history.replaceState(null, '', '/studio');
    setRouteTick((n) => n + 1);
  }

  function handleRoomLeave() {
    if (activeCode) setLeavingRoomCode(activeCode);
    goToLobby();
  }

  // Desktop start: verify the stored Supabase session before showing '/'.
  // A real session goes straight to the Lobby; no session (logged out /
  // just logged out) opens the landing page. If verification stalls (e.g.
  // offline token refresh) but a session is stored, prefer the Lobby over
  // flashing the landing page at a signed-in user.
  useEffect(() => {
    if (!isDesktopApp || page !== '/' || accountReturn || demoActive || activeCode) return undefined;
    if (!mayHaveSession()) {
      setDesktopHomeGate('open');
      return undefined;
    }
    setDesktopHomeGate('checking');
    let cancelled = false;
    const verified = accountSessionToken().catch(() => undefined);
    const stalled = new Promise((resolve) => { setTimeout(() => resolve('stalled'), 4000); });
    Promise.race([verified, stalled]).then((result) => {
      if (cancelled) return;
      if (result) {
        window.history.replaceState(null, '', '/studio');
        setRouteTick((n) => n + 1);
      }
      setDesktopHomeGate('open');
    });
    return () => { cancelled = true; };
  }, [page, accountReturn, demoActive, activeCode]);

  // A room that ends underneath us (host closed it, session expired, or
  // leaveRoom finished) must land on the Lobby, not render the landing
  // page at the stale /room/<code> URL or keep the dock overlay up.
  const prevActiveCodeRef = useRef(null);
  useEffect(() => {
    const prev = prevActiveCodeRef.current;
    prevActiveCodeRef.current = activeCode || null;
    if (!prev || activeCode) return;
    setLeavingRoomCode(null);
    joinAttemptedRef.current = null;
    if (/^\/room\//.test(window.location.pathname) || window.history.state?.duetDock === prev) {
      // Keep the room error so the Lobby can say why the room ended.
      goToLobby({ keepRoomError: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCode]);

  // Tray "End room" with no room open: RoomView is not mounted to hear
  // duet-end-room, so handle it here and go to the Lobby instead of
  // staying stuck on the landing page. In a room, RoomView's confirmLeave
  // owns the event; in the demo, its onLeave owns it.
  useEffect(() => {
    const onTrayEndRoom = () => {
      if (activeCode || demoActive) return;
      if (pendingApproval) void cancelJoinRequest();
      goToLobby();
    };
    window.addEventListener('duet-end-room', onTrayEndRoom);
    return () => window.removeEventListener('duet-end-room', onTrayEndRoom);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCode, demoActive, pendingApproval, cancelJoinRequest]);

  // Handle /spotify-callback OAuth PKCE redirect
  useEffect(() => {
    if (!isHandlingSpotifyCallback || spotifyCallbackStartedRef.current) return;
    spotifyCallbackStartedRef.current = true;
    handleSpotifyCallback(window.location.search)
      .then(({ auth, returnPath }) => {
        const returnRoomCode = getInviteCode(returnPath.split('?')[0]);
        if (canUseSpotify(auth)) {
          if (returnRoomCode) setSpotifyRoomCode(returnRoomCode);
        } else {
          const message = 'Spotify Premium is required for Audio Only. You can keep listening with YouTube.';
          setSpotifyCallbackError(message);
        }
        window.history.replaceState(null, '', returnPath || '/');
        setResolvingInvite(Boolean(getInviteCode()));
        setIsHandlingSpotifyCallback(false);
      })
      .catch((err) => {
        setSpotifyCallbackError(err.message || 'Spotify login failed');
        window.history.replaceState(null, '', '/');
        setIsHandlingSpotifyCallback(false);
      });
  }, [isHandlingSpotifyCallback]);

  useEffect(() => {
    if (roomState?.roomCode && spotifyCallbackError) {
      setRoomError(spotifyCallbackError);
      setSpotifyCallbackError('');
    }
    if (!spotifyRoomCode || roomState?.roomCode !== spotifyRoomCode || connectionStatus !== 'connected') return;
    setSpotifyRoomCode(null);
    sendCommand('participant:update', { source: 'spotify' });
  }, [connectionStatus, roomState?.roomCode, sendCommand, setRoomError, spotifyCallbackError, spotifyRoomCode]);

  // M7: clear any stale room error when the landing page mounts.
  useEffect(() => {
    clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handle /room/:code invitation links
  useEffect(() => {
    if (isHandlingSpotifyCallback) return;
    const code = getInviteCode();
    if (!code) return;
    if (roomState || joinAttemptedRef.current === code) return;
    joinAttemptedRef.current = code;
    openInvitation(code);
  }, [joinRoom, isHandlingSpotifyCallback]);

  function openInvitation(code, options = {}) {
    setInviteFailure(null);
    setResolvingInvite(true);
    loadRoomView().catch(() => {});
    setRoomLoading(true);
    joinRoom({ roomCode: code, source: 'youtube', ...options, sessionToken: getRoomSessionToken(code) })
      .then(() => setRoomNotFound(null))
      .catch((err) => {
        if (/not found|expired|ROOM_NOT_FOUND/i.test(err?.message || '')) {
          setRoomNotFound(code);
        } else {
          setInviteFailure({ code, message: err?.message });
        }
      })
      .finally(() => {
        setResolvingInvite(false);
        setRoomLoading(false);
      });
  }

  // Android first-screen exits. SPA navigation only (pushState +
  // routeTick), never a reload: a Capacitor deep-route reload can 404.
  function spaNavigate(path) {
    // Leaving the first screen consumes any account-return error it was
    // showing, so the AccountPage gate cannot hijack the destination.
    setAccountReturn(null);
    window.history.pushState(null, '', path);
    setRouteTick((n) => n + 1);
  }
  function handleAndroidGuest() {
    try { localStorage.setItem(ANDROID_GUEST_KEY, '1'); } catch { /* storage unavailable */ }
    setAndroidGuest(true);
    spaNavigate('/studio');
  }
  function handleAndroidSignedIn() {
    // A real account replaces guest mode: clear the guest flag so a later
    // logout returns to this first screen instead of silently re-entering
    // as guest forever.
    try { localStorage.removeItem(ANDROID_GUEST_KEY); } catch { /* storage unavailable */ }
    setAndroidGuest(false);
    spaNavigate('/studio');
  }
  function handleAndroidJoinCode(rawCode) {
    const code = normalizeJoinCode(rawCode);
    if (!code) {
      setRoomError(JOIN_CODE_ERROR);
      return;
    }
    // Push the room URL, then join directly: the invite effect only runs
    // on mount/joinRoom change, so navigation alone would not join.
    joinAttemptedRef.current = code;
    spaNavigate(`/room/${code}`);
    openInvitation(code);
  }

  useEffect(() => {
    if (roomState?.roomCode) {
      setRoomNotFound(null);
      try {
        localStorage.setItem(LAST_ROOM_KEY, roomState.roomCode);
        setLastRoomCode(roomState.roomCode);
      } catch {
        // Ignore
      }
      if (window.location.pathname !== `/room/${roomState.roomCode}`) {
        window.history.replaceState(null, '', `/room/${roomState.roomCode}`);
      }
    }
  }, [roomState?.roomCode]);

  const handleCreateRoom = async (source = 'youtube', track, options = {}) => {
    if (roomState) return keepRoom();
    loadRoomView().catch(() => {});
    setRoomLoading(true);
    setRoomNotFound(null);
    try {
      let initialTrack = track;
      if (track && !(source === 'audio' && (track.audiusId || track.saavnId))) {
        const resolved = await resolvePlayableTrack(track, { prefer: source === 'youtube' ? 'youtube' : 'auto' });
        if (resolved?.track) initialTrack = resolved.track;
      }
      await createRoom({
        name: 'Host', source, ...(initialTrack ? { initialTracks: [initialTrack] } : {}), ...options,
      });
      if (initialTrack) await sendCommand('player:play', { positionMs: 0 });
    } catch (error) {
      // Windows fix: let the caller show a readable error / auto-retry
      // once on cold-start timeout instead of failing silently.
      throw error;
    } finally {
      setRoomLoading(false);
    }
  };

  const listenTogether = async (song) => {
    if (roomState) return keepRoom();
    publicReturnPath.current = '/studio';
    let prefersYouTube = false;
    try { prefersYouTube = localStorage.getItem('duet_studio_source') === 'youtube'; } catch { /* Use available playback. */ }
    if (song.spotifyUri && canUseSpotify() && !prefersYouTube) return handleCreateRoom('spotify', song, { isPublic: true });
    const playable = await resolvePlayableTrack(song);
    if (playable?.track) {
      return handleCreateRoom(playable.track.saavnId || playable.track.audiusId ? 'audio' : 'youtube', playable.track, { isPublic: true });
    }
    throw new Error('Could not find a playable stream for this song right now.');
  };

  const handleJoinRoom = async (code, source = 'youtube') => {
    if (roomState) return keepRoom();
    const roomCode = normalizeJoinCode(code);
    if (!roomCode) {
      setRoomError(JOIN_CODE_ERROR);
      return;
    }
    loadRoomView().catch(() => {});
    const sessionToken = getRoomSessionToken(roomCode);
    setRoomLoading(true);
    setRoomNotFound(null);
    try {
      if (sessionToken) await joinRoom({ roomCode, source, sessionToken });
      else {
        const [available, account] = await Promise.all([
          availableListenerColours(roomCode, AbortSignal.timeout(12000)),
          accountSessionToken().then((token) => token
            ? requestAccount(token, 'profile', { signal: AbortSignal.timeout(3500) }).catch(() => null)
            : null),
        ]);
        setJoinProfile({ roomCode, source, available, account });
      }
    } catch (err) {
      if (/not found|expired|ROOM_NOT_FOUND/i.test(err?.message || '')) setRoomNotFound(roomCode);
      else setRoomError(err.message);
    } finally {
      setRoomLoading(false);
    }
  };

  const handleOpenDemo = (track) => {
    if (roomState) return keepRoom();
    // M6: an explicit track starts a fresh demo with THAT track. Opening the
    // plain demo (no track) preserves the previous demo state (M9).
    setDemoTrack(track || null);
    if (track) setDemoState(null);
    setRoomNotFound(null);
    window.history.replaceState({ duetFrom: window.location.pathname }, '', '/demo');
    setDemoActive(true);
  };

  const handleLeave = () => {
    setDemoActive(false);
    setRoomNotFound(null);
    clearError();
    if (window.location.pathname !== '/') {
      const demoReturn = demoActive && window.history.state?.duetFrom;
      const returnTo = demoReturn && Object.hasOwn(PUBLIC_PAGES, demoReturn) ? demoReturn : publicReturnPath.current;
      window.history.replaceState(null, '', returnTo);
    }
  };

  // Android app first screen (design v2) replaces the web landing page at
  // '/' only. A non-error account return (code/token) keeps the existing
  // AccountPage flow; an error return shows on the first screen instead,
  // even for a returning guest. Website and desktop never pass this gate.
  const androidAccountError = isAndroidApp && page === '/' && Boolean(accountReturn?.error);
  const androidStudioBypass = isAndroidApp && /^\/studio(\/|$)/.test(page)
    && !androidGuest && !accountReturn && !mayHaveSession();
  const showAndroidFirstScreen = isAndroidApp && (page === '/' || androidStudioBypass)
    && !roomNotFound && !demoActive
    && (!accountReturn || androidAccountError)
    && (!androidGuest || androidAccountError);
  const androidGuestHome = isAndroidApp && page === '/' && androidGuest && !accountReturn;

  if (isHandlingSpotifyCallback) {
    return <LoadingFallback />;
  }

  // Signed-in desktop start: hold the loading screen (never the landing
  // page) until the session check above sends us to the Lobby.
  if (isDesktopApp && page === '/' && !accountReturn && !demoActive && !roomState
      && desktopHomeGate === 'checking') {
    return <LoadingFallback message="Opening Duet…" appearance={homeTheme} />;
  }

  if (demoActive) {
    return (
      <ErrorBoundary scope="room-demo" label="The demo room">
      <Suspense fallback={<LoadingFallback appearance={homeTheme} />}>
        <RoomView
          isDemo
          onLeave={handleLeave}
          demoTrack={demoTrack}
          demoState={demoState}
          onDemoStateChange={setDemoState}
          appearance={homeTheme}
        />
      </Suspense>
      </ErrorBoundary>
    );
  }

  if (roomState && roomState.roomCode !== leavingRoomCode) {
    return <>
      <ErrorBoundary scope="room" label="The room">
      <Suspense fallback={<LoadingFallback message="Opening your room…" appearance={homeTheme} />}>
        <RoomView isDemo={false} onLeave={handleRoomLeave} appearance={homeTheme}
          docked={docked} onBrowseDuet={(path = '/studio') => move(path,true)} onRestoreRoom={returnToRoom}/>
      </Suspense>
      </ErrorBoundary>
      {docked && <StudioActivity page={page}><ErrorBoundary variant="panel" scope="docked-page" label="This page">{renderDestination()}</ErrorBoundary></StudioActivity>}
      {docked && roomNotice && <div className="dock-warning" role="alert"><p className="dock-warning-text">{roomNotice}</p>
        <button onClick={returnToRoom}>Return to room</button><button onClick={()=>setRoomNotice('')}>Dismiss</button>
      </div>}
      <Suspense fallback={null}><AndroidUpdateBanner /><AndroidOfflineBar /></Suspense>
    </>;
  }

  if (pendingApproval) {
    return <StudioShell path="/studio/join">{theme => <div className="duet-home duet-studio-home" data-theme={theme}><Suspense fallback={<LoadingFallback />}>
      <JoinRequestDialog request={pendingApproval} onRetry={() => {
        void cancelJoinRequest();
        setJoinProfile(null);
        openInvitation(pendingApproval.roomCode, pendingApproval.retryOptions);
      }} onBack={() => {
        setJoinProfile(null);
        handleLeave();
        void cancelJoinRequest().then(leftApprovedRoom => { if (leftApprovedRoom) handleLeave(); });
      }} />
    </Suspense></div>}</StudioShell>;
  }

  if (joinProfile) {
    return <StudioShell path="/studio/join">{(theme) => <main className="duet-library" data-theme={theme}>
      <div className="duet-library-inner" data-width="compact">
        <ListenerProfile available={joinProfile.available} initial={joinProfile.account?.profile}
          saveOnDevice={!joinProfile.account} joining onCancel={() => setJoinProfile(null)}
          onSave={async (profile) => {
            try {
              const payload = { ...profile };
              if (payload.avatar?.startsWith('upload:')) delete payload.avatar;
              await joinRoom({ roomCode: joinProfile.roomCode, source: joinProfile.source, ...payload });
              setJoinProfile(null);
            } catch (failure) {
              if (/colour is taken/i.test(failure.message)) {
                const available = await availableListenerColours(joinProfile.roomCode).catch(() => joinProfile.available);
                setJoinProfile({ ...joinProfile, available });
              }
              throw failure;
            }
          }} />
      </div>
    </main>}</StudioShell>;
  }

  // Bug 5: a failed invite join must show its error + Try again. This
  // check used to sit AFTER the /room/ guard below, which returned the
  // "Opening your lobby…" spinner forever at the /room/<code> URL, so
  // the failure screen was unreachable. End-room still cannot flash
  // landing: goToLobby() clears inviteFailure before navigating.
  if (inviteFailure) {
    const { code, message } = inviteFailure;
    return <main className="duet-system-screen grid min-h-screen place-content-center gap-4 px-5 text-center">
      <h1 className="font-display text-3xl">Couldn’t join room {code}</h1>
      <p role="alert">{!message || /timed out|network|connect/i.test(message)
        ? 'Duet couldn’t reach the room. Check your connection and try again.' : message}</p>
      <button type="button" data-tone="primary" onClick={() => openInvitation(code)}>Try again</button>
      <a className="underline" href="/studio">Back to lobby</a>
    </main>;
  }

  // Room ended/left but URL not yet rewritten: never flash landing.
  if (/^\/room\//.test(page) && !roomState && !roomNotFound) {
    return <LoadingFallback message="Opening your lobby…" appearance={homeTheme} />;
  }
  if (resolvingInvite && !roomNotFound) {
    return <LoadingFallback message="Joining your room…" appearance={homeTheme} />;
  }

  if (page === '/install') {
    return <Suspense fallback={<LoadingFallback appearance={homeTheme} />}><InstallPage appearance={homeTheme} /></Suspense>;
  }
  if (page === '/admin' || page.startsWith('/admin/')) {
    return <Suspense fallback={<LoadingFallback />}><AdminPage path={page} /></Suspense>;
  }
  if ((accountReturn && !androidAccountError) || /^\/(sign-in|sign-up)(\/details)?\/?$/.test(page)) {
    return <Suspense fallback={<LoadingFallback />}><AccountPage mode={page.startsWith('/sign-up') ? 'signup' : 'login'} accountReturn={accountReturn} /></Suspense>;
  }
  const destination = renderDestination();
  const studio = /^\/(studio|community|messages|notifications|profile|settings|friends|scheduled|party|history|recap|tracks|live)(\/|$)/.test(page);
  const guarded = <ErrorBoundary key={page} variant="panel" scope="page" label="This page">{destination}</ErrorBoundary>;
  return <>
    {studio ? <StudioActivity page={roomLoading ? null : page}>{guarded}</StudioActivity> : guarded}
    <Suspense fallback={null}><AndroidUpdateBanner /><AndroidOfflineBar /></Suspense>
  </>;

  function renderDestination() {
    if (!enabled(page)) {
      return <StudioShell path="/studio"><main className="social-page">
        <h1>This feature is currently unavailable</h1><a href="/studio">Back to the lobby</a>
      </main></StudioShell>;
    }
    const partyCode = /^\/party\/([A-Z2-9]{6})\/?$/i.exec(page)?.[1]?.toUpperCase();
    if (partyCode || page === '/scheduled') {
      return <StudioShell path="/scheduled">{(theme) =>
        <Suspense fallback={<LoadingFallback appearance={theme} />}><ScheduledParties roomId={partyCode} appearance={theme} /></Suspense>
      }</StudioShell>;
    }
    if (page === '/recap') {
      return <StudioShell path={page}>{(theme) =>
        <Suspense fallback={<LoadingFallback appearance={theme} />}><MonthlyRecap appearance={theme} /></Suspense>
      }</StudioShell>;
    }
    if (page === '/friends') {
      async function start(tracks, seconds, recipient, token) {
        if (roomState) { keepRoom(); throw new Error('Leave your current room first.'); }
        const queue = await Promise.all(tracks.map(async (track) => (await resolvePlayableTrack(track))?.track));
        if (queue.some((track) => !track)) throw new Error('No playable match found for this song.');
        publicReturnPath.current = '/studio';
        const created = await createRoom({ name: 'Host', roomName: recipient ? 'Listening together' : 'My mix',
          source: 'youtube', initialTracks: queue });
        try {
          await sendCommand('player:play', { positionMs: seconds * 1000, exactPosition: true });
          if (recipient) await communityRequest('/room-invites', token, { method: 'POST', body: {
            roomCode: created.roomCode, sessionToken: created.sessionToken, recipient,
          } });
        } catch (error) { setRoomError(error.message); }
      }
      return <StudioShell path={page}><Suspense fallback={<LoadingFallback />}><MusicFriends onStart={start} /></Suspense></StudioShell>;
    }
    if (page === '/community') {
      return <StudioShell path="/community"><Suspense fallback={<LoadingFallback />}><CommunityPage key={location.search} onListen={listenTogether} /></Suspense></StudioShell>;
    }
    if (page === '/messages' || page === '/notifications') {
      return <StudioShell path={page}><Suspense fallback={page === '/messages' ? <InboxPlaceholder /> : <LoadingFallback />}>
        <CommunityInbox activity={page === '/notifications'} />
      </Suspense></StudioShell>;
    }
    const profileHandle = normalizeProfileHandle(/^\/profile\/([a-z0-9-]{1,64})\/?$/i.exec(page)?.[1]);
    if (page === '/profile' || page === '/settings/profile' || profileHandle) {
      return <StudioShell path={page === '/settings/profile' ? '/settings' : profileHandle ? '/profile/other' : '/profile'}>{(theme) =>
        <Suspense fallback={<LoadingFallback appearance={theme} />}>
          <CommunityProfile key={page} handle={profileHandle} edit={page === '/settings/profile'}
            onListen={listenTogether} />
        </Suspense>
      }</StudioShell>;
    }
    if (page === '/studio/karaoke') {
      // Karaoke entry — long-press app-icon shortcut lands here.
      return (
        <StudioShell path="/studio">
          <Suspense fallback={<LoadingFallback />}>
            <KaraokeEntry />
          </Suspense>
        </StudioShell>
      );
    }
    if (page === '/settings/notifications') {
      // 1.0.33: notifications live in Settings -> Notifications tabs.
      window.history.replaceState(null, '', '/settings?group=notifications&tab=general');
      return (
        <StudioShell path="/settings">{(theme, shell) => <Suspense fallback={<LoadingFallback appearance={theme} />}>
          <ListeningHistory appearance={theme} glass={shell.glass} onGlassChange={shell.chooseGlass}
            onToggleTheme={shell.toggleTheme} backdrop={shell.backdrop} chooseBackdrop={shell.chooseBackdrop}
            view="settings" onBack={() => window.location.assign('/studio')} onReplay={async () => {}} />
        </Suspense>}</StudioShell>
      );
    }
    if (page === '/history' || page === '/settings') {
      return (
        <StudioShell path={page}>{(theme, { glass, chooseGlass, toggleTheme, backdrop, chooseBackdrop }) => <Suspense fallback={<LoadingFallback appearance={theme} />}>
          <ListeningHistory
            appearance={theme}
            glass={glass}
            onGlassChange={chooseGlass}
            onToggleTheme={toggleTheme}
            backdrop={backdrop}
            chooseBackdrop={chooseBackdrop}
            view={page.slice(1)}
            onBack={() => roomState ? move('/studio',true) : window.location.assign('/studio')}
            onReplay={async (tracks, replaySessionId) => {
              if (roomState) { keepRoom(); throw new Error('Leave your current room first.'); }
              const result = await createRoom({ name: 'Host', source: 'youtube', initialTracks: tracks, replaySessionId });
              if (!result?.ok) throw new Error(result?.error || 'Could not replay this session.');
            }}
          />
        </Suspense>}</StudioShell>
      );
    }

    if (page !== '/' && !Object.hasOwn(PUBLIC_PAGES, page) && !getInviteCode(page)
        && !['/demo', '/spotify-callback'].includes(page)) {
      return <main className="duet-system-screen grid min-h-screen place-content-center gap-4 px-5">
        <h1 className="font-display text-4xl">Page not found</h1>
        <p>This link doesn’t lead to a Duet page.</p>
        <a className="underline" href="/">Duet home</a><a className="underline" href="/studio">Listening lobby</a>
      </main>;
    }

    return (
      <>
        {roomNotFound ? (
          <RoomNotFoundScreen
            code={roomNotFound}
            onCreateRoom={handleCreateRoom}
            onJoinRoom={handleJoinRoom}
            roomLoading={roomLoading}
          />
        ) : showAndroidFirstScreen ? (
          <Suspense fallback={<LoadingFallback message="Opening Duet…" appearance={homeTheme} />}>
            <AndroidFirstScreen
              initialError={accountReturn?.error || ''}
              onGuest={handleAndroidGuest}
              onJoinCode={handleAndroidJoinCode}
              onSignedIn={handleAndroidSignedIn}
            />
          </Suspense>
        ) : androidGuestHome ? (
          <LoadingFallback message="Opening Duet…" appearance={homeTheme} />
        ) : (
          <Suspense fallback={<LoadingFallback appearance={homeTheme} />}>
            <LandingPage key={page}
              page={PUBLIC_PAGES[page.replace(/\/$/, '')] || (page === '/' && LEGACY_HOME_LINKS[location.hash]) || 'home'}
              onCreateRoom={handleCreateRoom}
              onJoinRoom={handleJoinRoom}
              onOpenDemo={handleOpenDemo}
              lastRoomCode={lastRoomCode}
              roomLoading={roomLoading}
              roomError={spotifyCallbackError || roomError}
            />
          </Suspense>
        )}
        {!isDesktopApp && !Capacitor.isNativePlatform() && <PWAInstallBanner />}
      </>
    );
  }
}

export default function App() {
  // Splash shows once per app launch (this mount), Android only. In
  // local dev, ?androidSplash=1 forces it for screenshot checks; the
  // query is ignored in production, matching ?androidRoom=1.
  const devSplash = import.meta.env.DEV
    && new URLSearchParams(window.location.search).get('androidSplash') === '1';
  const [showSplash, setShowSplash] = useState(() => {
    // Once per cold open only: Edit profile etc. are full-page links in
    // the WebView, remounting App — sessionStorage survives navigation
    // but clears when the app process is killed (true cold open).
    try {
      if (sessionStorage.getItem('duet-splash-shown')) return false;
      sessionStorage.setItem('duet-splash-shown', '1');
    } catch { /* storage unavailable: show once this mount */ }
    return isAndroidApp || devSplash;
  });
  return (
    <RoomProvider>
      <DuetAppShell />
      {showSplash && (
        <Suspense fallback={null}>
          <AndroidSplash onDone={() => setShowSplash(false)} />
        </Suspense>
      )}
    </RoomProvider>
  );
}
