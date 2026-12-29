import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, Bell, Headphones, House, LockKeyhole, MessageCircle, Play, Plus, Radio, Search, Ticket, UserRound, Users,
} from 'lucide-react';
import { getLiveRooms } from '../services/apiClient';
import { pollSignal, visiblePoll } from '../services/visiblePoll';
import { useDestinationEnabled, useFeature } from '../services/features';
import { useCommunityData, useCommunitySession } from '../services/communityClient';
import { curatedTrendingFallback, fetchLiveTrendingSongs } from '../services/trendingApi';
import { coverArt } from '../utils/coverArt';
import { cleanTrackTitle } from '../utils/trackTitle';
import { loadListenerProfile } from '../utils/listenerProfile';
import { getHomeTheme } from '../utils/appearance';
import './AppHome.css';

/**
 * Native-app home (Android / Capacitor only — App.jsx decides).
 *
 * The installed app should open like Instagram/Facebook do: a compact app
 * bar, a stories-style row of live rooms, the two things you came to do
 * (create / join), trending tracks, and a bottom navigation bar. It is NOT
 * the website marketing landing page, which web visitors keep seeing
 * unchanged at `/`.
 *
 * All data is real: live rooms come from the same directory API as
 * LiveRooms.jsx and trending from the same chart API as the landing shelf,
 * with honest loading / empty / error states — never invented rooms.
 */
export default function AppHome({
  onCreateRoom,
  onJoinRoom,
  onNavigate,
  lastRoomCode,
  roomLoading,
  roomError,
}) {
  const enabled = useDestinationEnabled();
  const liveEnabled = useFeature('live');
  const session = useCommunitySession();
  const signedIn = Boolean(session?.access_token);
  const { data } = useCommunityData(signedIn ? '/me' : null, session?.access_token);
  const [guest] = useState(loadListenerProfile);
  const name = data?.profile?.name
    || session?.user?.user_metadata?.display_name
    || guest?.name
    || null;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  const [rooms, setRooms] = useState(null);
  const [roomsUnavailable, setRoomsUnavailable] = useState(false);
  const [roomsRetry, setRoomsRetry] = useState(0);
  useEffect(() => {
    if (!liveEnabled) return undefined;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const live = await getLiveRooms(pollSignal(controller.signal));
        if (controller.signal.aborted) return;
        setRooms(Array.isArray(live) ? live : []);
        setRoomsUnavailable(false);
      } catch {
        if (!controller.signal.aborted) setRoomsUnavailable(true);
      }
    };
    const stop = visiblePoll(refresh, 15000);
    return () => { stop(); controller.abort(); };
  }, [roomsRetry, liveEnabled]);

  const [songs, setSongs] = useState(() => curatedTrendingFallback().slice(0, 8));
  const [chartsLive, setChartsLive] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    fetchLiveTrendingSongs('global', controller.signal)
      .then((res) => {
        if (!cancelled && res.items?.length) {
          setSongs(res.items.slice(0, 8));
          setChartsLive(true);
        }
      })
      .catch(() => { /* Curated picks stay, labelled as curated. */ });
    return () => { cancelled = true; controller.abort(); };
  }, []);

  const [joinCode, setJoinCode] = useState('');
  const [joinErr, setJoinErr] = useState('');
  const joinInputRef = useRef(null);
  const handleJoin = (event) => {
    event.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) {
      setJoinErr('Enter the six-character room code.');
      return;
    }
    setJoinErr('');
    onJoinRoom(code, 'youtube');
  };

  const go = (path) => (event) => {
    event.preventDefault();
    onNavigate(path);
  };

  const navItems = [
    { path: '/', label: 'Home', Icon: House, current: true },
    ...(enabled('/live') ? [{ path: '/live', label: 'Live', Icon: Radio }] : []),
    { path: '/studio/create', label: 'Create', Icon: Plus, fab: true },
    ...(enabled('/messages') ? [{ path: '/messages', label: 'Messages', Icon: MessageCircle }] : []),
    { path: signedIn ? '/profile' : '/sign-in', label: signedIn ? 'Profile' : 'Sign in', Icon: UserRound },
  ];

  return (
    <div className="app-home" data-theme={getHomeTheme()}>
      <header className="app-home-bar">
        <a className="app-home-brand" href="/" onClick={go('/')} aria-label="Duet home">
          <img src="/duet-icon.svg" alt="" width="34" height="34" />
          <span>Duet</span>
        </a>
        <div className="app-home-bar-actions">
          {signedIn ? (
            <>
              <a className="app-home-icon-btn" href="/notifications" onClick={go('/notifications')} aria-label="Notifications">
                <Bell size={21} aria-hidden="true" />
              </a>
              {enabled('/messages') && (
                <a className="app-home-icon-btn" href="/messages" onClick={go('/messages')} aria-label="Messages">
                  <MessageCircle size={21} aria-hidden="true" />
                </a>
              )}
            </>
          ) : (
            <a className="app-home-signin" href="/sign-in" onClick={go('/sign-in')}>Sign in</a>
          )}
        </div>
      </header>

      <main className="app-home-main">
        <p className="app-home-greeting">
          {greeting}{name ? <>, <strong>{name}</strong></> : ''} · one song, same second
        </p>
        {!signedIn && session !== undefined && (
          <p className="app-home-guest-note">
            Listening as a guest.{' '}
            <a href="/sign-up" onClick={go('/sign-up')}>Create an account</a>{' '}
            to save your profile and friends.
          </p>
        )}

        {liveEnabled && (
          <section className="app-home-stories" aria-label="Live rooms">
            <ul className="app-home-story-row">
              <li>
                <a className="app-home-story" data-create="true" href="/studio/create" onClick={go('/studio/create')}>
                  <span className="app-home-ring"><span className="app-home-ring-inner"><Plus size={24} aria-hidden="true" /></span></span>
                  <small>Your room</small>
                </a>
              </li>
              {rooms?.map((room) => (
                <li key={room.roomCode}>
                  <button
                    type="button"
                    className="app-home-story"
                    disabled={roomLoading || room.full}
                    onClick={() => onJoinRoom(room.roomCode, 'youtube')}
                    aria-label={`Join ${room.roomName || room.roomCode}${room.track ? `, playing ${room.track.title}` : ''}, ${room.listenerCount} listening${room.full ? ', room full' : ''}${room.requireApproval ? ', host approval needed' : ''}`}
                  >
                    <span className="app-home-ring">
                      <span className="app-home-ring-inner">
                        {room.track?.coverImage
                          ? <img src={coverArt(room.track.coverImage)} alt="" width="54" height="54" loading="lazy" />
                          : <Headphones size={22} aria-hidden="true" />}
                      </span>
                    </span>
                    <small>{room.roomName || room.roomCode}</small>
                    <span className="app-home-story-meta">
                      {room.requireApproval && <LockKeyhole size={10} aria-hidden="true" />}
                      <Users size={10} aria-hidden="true" /> {room.listenerCount}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {roomsUnavailable && !rooms?.length ? (
              <p className="app-home-status" role="status">
                Couldn’t load live rooms.{' '}
                <button type="button" className="app-home-inline-btn" onClick={() => setRoomsRetry((v) => v + 1)}>Try again</button>
              </p>
            ) : rooms === null ? (
              <p className="app-home-status" role="status">Looking for live rooms…</p>
            ) : rooms.length === 0 ? (
              <p className="app-home-status" role="status">No live rooms yet — be the first to start one.</p>
            ) : null}
          </section>
        )}

        <section className="app-home-actions" aria-label="Start or join a room">
          <a className="app-home-action" data-variant="primary" href="/studio/create" onClick={go('/studio/create')}>
            <Plus size={19} aria-hidden="true" /> Create room
          </a>
          <button
            type="button"
            className="app-home-action"
            onClick={() => joinInputRef.current?.focus()}
          >
            <Ticket size={19} aria-hidden="true" /> Join with code
          </button>
        </section>

        <form className="app-home-join" onSubmit={handleJoin}>
          <label className="app-home-sr-only" htmlFor="app-home-room-code">Room code</label>
          <input
            id="app-home-room-code"
            ref={joinInputRef}
            type="text"
            autoCapitalize="characters"
            autoComplete="off"
            maxLength={8}
            value={joinCode}
            onChange={(event) => { setJoinCode(event.target.value.toUpperCase()); setJoinErr(''); }}
            placeholder="Enter 6-character code"
          />
          <button type="submit" disabled={roomLoading} aria-busy={roomLoading}>
            {roomLoading ? 'Joining…' : 'Join'} <ArrowRight size={15} aria-hidden="true" />
          </button>
        </form>
        {joinErr && <p className="app-home-error" role="alert">{joinErr}</p>}
        {roomError && <p className="app-home-error" role="alert">{roomError}</p>}
        {lastRoomCode && (
          <button
            type="button"
            className="app-home-rejoin"
            disabled={roomLoading}
            onClick={() => onJoinRoom(lastRoomCode, 'youtube')}
          >
            Rejoin your last room · {lastRoomCode}
          </button>
        )}

        {enabled('/tracks') && (
          <a className="app-home-search" href="/tracks" onClick={go('/tracks')}>
            <Search size={18} aria-hidden="true" />
            <span>Search songs &amp; trending tracks</span>
          </a>
        )}

        <section className="app-home-trending" aria-labelledby="app-home-trending-title">
          <header>
            <h2 id="app-home-trending-title">Trending now</h2>
            <span>{chartsLive ? 'Live charts' : 'Curated picks'} · tap a song to start a room</span>
          </header>
          <ul>
            {songs.map((song, index) => (
              <li key={song.id}>
                <button
                  type="button"
                  className="app-home-track"
                  disabled={roomLoading}
                  onClick={() => onCreateRoom('youtube', song)}
                  aria-label={`Start a room with ${cleanTrackTitle(song.title)} by ${song.artist}`}
                >
                  <span className="app-home-track-rank" aria-hidden="true">{song.rank || index + 1}</span>
                  <img
                    src={coverArt(song.coverImage)}
                    alt=""
                    width="48"
                    height="48"
                    loading={index < 4 ? 'eager' : 'lazy'}
                    onError={(event) => {
                      const image = event.currentTarget;
                      const fallback = song.fallbackCover || '/optimized/cover-soul-480.webp';
                      if (!image.src.endsWith(fallback)) image.src = fallback;
                    }}
                  />
                  <span className="app-home-track-copy">
                    <strong>{cleanTrackTitle(song.title)}</strong>
                    <small>{song.artist}</small>
                  </span>
                  <span className="app-home-track-play" aria-hidden="true"><Play size={16} fill="currentColor" /></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <nav className="app-home-nav" aria-label="Main">
        {navItems.map(({ path, label, Icon, current, fab }) => (
          <a
            key={label}
            href={path}
            onClick={go(path)}
            aria-current={current ? 'page' : undefined}
            data-fab={fab || undefined}
          >
            <span className="app-home-nav-icon"><Icon size={fab ? 24 : 21} aria-hidden="true" /></span>
            <small>{label}</small>
          </a>
        ))}
      </nav>
    </div>
  );
}
