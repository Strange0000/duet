import { ErrorNotice, ErrorScreen } from './components/Errors';
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { RoomProvider, useRoom } from './context/RoomContext';
import ListenerProfile from './components/ListenerProfile';
import { availableListenerColours, loadListenerProfile } from './utils/listenerProfile';
import { getHomeTheme } from './utils/appearance';
import { canUseSpotify, handleSpotifyCallback } from './utils/spotifyAuth';

const ScheduledParties = lazy(() => import('./components/ScheduledParties'));
const MonthlyRecap = lazy(() => import('./components/MonthlyRecap'));
const ListeningHistory = lazy(() => import('./components/ListeningHistory'));
const LandingPage = lazy(() => import('./components/LandingPage'));
const loadRoomView = () => import('./components/RoomView');
const RoomView = lazy(loadRoomView);

const LAST_ROOM_KEY = 'duet_last_room';
const SESSION_STORAGE_KEY = 'duet_active_session';

function getInviteCode(pathname = window.location.pathname) {
  return /^\/room\/([A-Z2-9]{6})\/?$/i.exec(pathname)?.[1].toUpperCase() || null;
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
      className={`flex min-h-screen items-center justify-center ${appearance === 'light' ? 'bg-[#f9f5f1] text-[#592a65]' : 'bg-[#18131b] text-[#ddb9e7]'}`}
      role="status"
    >
      <div className="flex flex-col items-center gap-3">
        <div aria-hidden="true" className="h-8 w-8 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />
        <span className="text-sm font-semibold">{message}</span>
      </div>
    </div>
  );
}

/* ——— PWA Install Prompt ——— */
function PWAInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  if (!deferredPrompt || dismissed) return null;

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
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white">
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
function RoomNotFoundScreen({ code, onCreateRoom, onJoinRoom, roomLoading, roomError }) {
  const [joinCode, setJoinCode] = useState('');
  const [joinErr, setJoinErr] = useState('');

  const handleJoin = (e) => {
    e.preventDefault();
    const c = joinCode.trim().toUpperCase();
    if (c.length !== 6) {
      setJoinErr('Enter the 6-character room code');
      return;
    }
    setJoinErr('');
    onJoinRoom(c, 'youtube');
  };

  return (
    <ErrorScreen title="This room doesn't exist or has expired"
      details={<>Check room <strong>{code}</strong>, ask the host for a fresh invite, or start a new room.</>}>
      <div className="duet-recovery-actions">
        <button type="button" data-primary className="duet-recovery-button" disabled={roomLoading}
          onClick={() => onCreateRoom('youtube')}>{roomLoading ? 'Creating your room…' : 'Start a new room'}</button>
        <a className="duet-recovery-button" href="/">Back to home</a>
      </div>
      <form onSubmit={handleJoin} className="duet-recovery-form">
        <input aria-label="Room code" type="text" maxLength={8} value={joinCode}
          onChange={(e) => { setJoinCode(e.target.value.toUpperCase()); setJoinErr(''); }}
          placeholder="Try another code" />
        <button type="submit" disabled={roomLoading} className="duet-recovery-button">Join</button>
      </form>
      {joinErr && <ErrorNotice>{joinErr}</ErrorNotice>}
      {roomError && !/not found|expired|ROOM_NOT_FOUND/i.test(roomError) && <ErrorNotice>{roomError}</ErrorNotice>}
    </ErrorScreen>
  );
}

function DuetAppShell() {
  const {
    roomState,
    roomError,
    pendingApproval,
    createRoom,
    joinRoom,
    sendCommand,
    connectionStatus,
    clearRoomError,
    setRoomError,
  } = useRoom();
  const [homeTheme, setHomeTheme] = useState(getHomeTheme);
  const [resolvingInvite, setResolvingInvite] = useState(() => Boolean(getInviteCode()));
  const [demoActive, setDemoActive] = useState(false);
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

  const clearError = () => {
    if (typeof clearRoomError === 'function') clearRoomError();
    else if (typeof setRoomError === 'function') setRoomError(null);
  };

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
    if (joinAttemptedRef.current === code) return;
    joinAttemptedRef.current = code;
    loadRoomView().catch(() => {});
    setRoomLoading(true);
    joinRoom({ roomCode: code, name: loadListenerProfile()?.name || 'Guest', source: 'youtube', sessionToken: getRoomSessionToken(code) })
      .then(() => setRoomNotFound(null))
      .catch((err) => {
        if (/not found|expired|ROOM_NOT_FOUND/i.test(err?.message || '')) {
          setRoomNotFound(code);
        }
      })
      .finally(() => {
        setResolvingInvite(false);
        setRoomLoading(false);
      });
  }, [joinRoom, isHandlingSpotifyCallback]);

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

  const handleCreateRoom = async (source = 'youtube', track) => {
    loadRoomView().catch(() => {});
    setRoomLoading(true);
    setRoomNotFound(null);
    try {
      await createRoom({ name: 'Host', source, ...(track ? { initialTracks: [track] } : {}) });
      if (track) await sendCommand('player:play', { positionMs: 0 });
    } catch {
      // Handled by roomError
    } finally {
      setRoomLoading(false);
    }
  };

  const handleJoinRoom = async (code, source = 'youtube') => {
    loadRoomView().catch(() => {});
    const roomCode = code.trim().toUpperCase();
    const sessionToken = getRoomSessionToken(roomCode);
    setRoomLoading(true);
    setRoomNotFound(null);
    try {
      if (sessionToken) await joinRoom({ roomCode, source, sessionToken });
      else {
        const available = await availableListenerColours(roomCode, AbortSignal.timeout(12000));
        setJoinProfile({ roomCode, source, available });
      }
    } catch (err) {
      if (/not found|expired|ROOM_NOT_FOUND/i.test(err?.message || '')) setRoomNotFound(roomCode);
      else setRoomError(err.message);
    } finally {
      setRoomLoading(false);
    }
  };

  const handleOpenDemo = (track) => {
    // M6: an explicit track starts a fresh demo with THAT track. Opening the
    // plain demo (no track) preserves the previous demo state (M9).
    setDemoTrack(track || null);
    if (track) setDemoState(null);
    setRoomNotFound(null);
    setDemoActive(true);
  };

  const handleLeave = () => {
    setDemoActive(false);
    setRoomNotFound(null);
    clearError();
    if (window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    }
  };

  if (isHandlingSpotifyCallback) {
    return <LoadingFallback />;
  }

  if (demoActive) {
    return (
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
    );
  }

  if (roomState) {
    return (
      <Suspense fallback={<LoadingFallback message="Opening your room…" appearance={homeTheme} />}>
        <RoomView isDemo={false} onLeave={handleLeave} appearance={homeTheme} />
      </Suspense>
    );
  }

  if (joinProfile && !pendingApproval) {
    return <main className="min-h-screen bg-white px-5 py-8 text-zinc-900">
      <div className="mx-auto max-w-sm">
        <ListenerProfile available={joinProfile.available} joining onCancel={() => setJoinProfile(null)}
          onSave={async (profile) => {
            try {
              await joinRoom({ roomCode: joinProfile.roomCode, source: joinProfile.source, ...profile });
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
    </main>;
  }

  if (resolvingInvite && !roomNotFound) {
    return <LoadingFallback message="Joining your room…" appearance={homeTheme} />;
  }

  const page = window.location.pathname;
  const partyCode = /^\/party\/([A-Z2-9]{6})\/?$/i.exec(page)?.[1]?.toUpperCase();
  if (partyCode || page === '/scheduled') {
    return <Suspense fallback={<LoadingFallback />}><ScheduledParties roomId={partyCode} /></Suspense>;
  }
  if (page === '/recap') {
    return <Suspense fallback={<LoadingFallback />}><MonthlyRecap /></Suspense>;
  }
  if (page === '/history' || page === '/profile') {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <ListeningHistory
          settings={page === '/profile'}
          onBack={() => window.location.assign('/')}
          onReplay={async (tracks, replaySessionId) => {
            const result = await createRoom({ name: 'Host', source: 'youtube', initialTracks: tracks, replaySessionId });
            if (!result?.ok) throw new Error(result?.error || 'Could not replay this session.');
          }}
        />
      </Suspense>
    );
  }

  return (
    <>
      {roomNotFound ? (
        <RoomNotFoundScreen
          code={roomNotFound}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          roomError={roomError}
          roomLoading={roomLoading}
        />
      ) : (
        <Suspense fallback={<LoadingFallback appearance={homeTheme} />}>
          <LandingPage
            onCreateRoom={handleCreateRoom}
            onJoinRoom={handleJoinRoom}
            onOpenDemo={handleOpenDemo}
            lastRoomCode={lastRoomCode}
            roomLoading={roomLoading}
            roomError={spotifyCallbackError || roomError}
            pendingApproval={pendingApproval}
            homeTheme={homeTheme}
            setHomeTheme={setHomeTheme}
          />
        </Suspense>
      )}
      <PWAInstallBanner />
    </>
  );
}

export default function App() {
  return (
    <RoomProvider>
      <DuetAppShell />
    </RoomProvider>
  );
}
