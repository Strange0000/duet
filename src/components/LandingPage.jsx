import { useScreenReady } from '../services/useScreenReady';
import { warmRoomConnection } from '../services/socketClient';
import { coverArt } from '../utils/coverArt';
import { useDestinationEnabled } from '../services/features';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, ChevronDown, Github, Headphones, Instagram, Linkedin, Link2, Phone,
  Bell, CalendarDays, ChartNoAxesCombined, LockKeyhole, LockKeyholeOpen, Ticket, History, MessageCircle, Settings, UserRound, Moon, Pause, Play, Radio, RotateCcw, Sun, Users, Youtube,
} from 'lucide-react';
import { heroManImage } from '../assets-hero-man.js';
import { TRENDING_CHART, TRENDING_TRACKS } from '../data/trendingTracks';
import { curatedTrendingFallback, fetchLiveTrendingSongs, TRENDING_REGIONS } from '../services/trendingApi';
import { cleanTrackTitle } from '../utils/trackTitle';
import { fetchSongArtwork } from '../utils/artworkApi';
import { canUseSpotify, getStoredSpotifyAuth } from '../utils/spotifyAuth';
import { getGlassAppearance } from '../utils/appearance';
import LiveRooms from './LiveRooms';
import ContinueListening from './ContinueListening';
import GuestAccountReminder from './GuestAccountReminder';
import StudioShell, { useStudioAppearance } from './StudioShell';
import { isAndroidApp } from '../utils/androidApp';
import { LandingOpenIntro, ScrollProgressBar, VinylSyncCanvas } from './DuetMotion';
import { previousMonth, requestHistory, requestRecap } from '../services/historyClient';
import { communityPhoto, useCommunityData, useCommunitySession } from '../services/communityClient';
import { loadListenerProfile } from '../utils/listenerProfile';
import './LandingPage.css';

const SpotifyConnectModal = React.lazy(() => import('./SpotifyConnectModal'));

function CreateRoomButton({ onClick, loading, type = "button" }) {
  return (
    <button type={type} className="home-primary home-create-room" onClick={onClick} disabled={loading} aria-busy={loading}>
      <span>{loading ? 'Creating your room…' : 'Create a Room'}</span>
      <span className="home-create-icon" aria-hidden="true">
        {loading ? <span className="home-create-spinner" /> : <ArrowRight size={18} />}
      </span>
    </button>
  );
}

function CreateRoomForm({ onCreate, loading }) {
  const [name, setName] = useState('Listening room');
  const [access, setAccess] = useState('open');
  return <form className="room-setup" onSubmit={event => {
    event.preventDefault();
    if (name.trim() && !loading) onCreate({ roomName: name.trim(), isPublic: access !== 'invite', requireApproval: access === 'approval' });
  }}>
    <label htmlFor="create-room-name">Room name</label>
    <input id="create-room-name" value={name} onChange={event => setName(event.target.value)} required pattern=".*\S.*" maxLength={60} />
    <fieldset disabled={loading}><legend>Who can join?</legend>
      {[
        ['open', LockKeyholeOpen, 'Public', 'Listed in Live. Anyone can join.'],
        ['invite', Ticket, 'Invite only', 'Only people with your link or code can join.'],
        ['approval', LockKeyhole, 'Host approval', 'Listed in Live. You approve who gets in.'],
      ].map(([value, Icon, title, hint]) => <label key={value}>
        <Icon size={19} aria-hidden="true" /><span><strong>{title}</strong><small>{hint}</small></span>
        <input type="radio" name="room-access" value={value} checked={value === access} onChange={() => setAccess(value)} />
      </label>)}
    </fieldset>
    <CreateRoomButton type="submit" loading={loading} />
  </form>;
}

function RecapBanner() {
  const [available, setAvailable] = useState(false);
  const { value, label } = previousMonth();
  useEffect(() => {
    if (new Date().getDate() > 7) return;
    const controller = new AbortController();
    requestRecap(value, controller.signal).then((recap) => setAvailable(Boolean(recap))).catch(() => {});
    return () => controller.abort();
  }, [value]);
  return available && (
    <div className="home-shell">
      <a className="inline-flex min-h-12 items-center gap-2 font-bold" href="/recap">
        Your {label} recap is ready <ArrowRight size={16} aria-hidden="true" />
      </a>
    </div>
  );
}

const CREATOR_LINKS = [
  { label: 'Instagram', href: 'https://www.instagram.com/sumit_jaiswal__', icon: Instagram },
  { label: 'Portfolio', href: 'https://strange0000.github.io/portfolio/', icon: Link2 },
  { label: 'GitHub', href: 'https://github.com/Strange0000', icon: Github },
  { label: 'LinkedIn', href: 'https://www.linkedin.com/in/sumit-jaiswal-6a3831347', icon: Linkedin },
];
const PUBLIC_NAV = [
  ['/', 'Home', 'home'],
  ['/live', 'Live rooms', 'live'],
  ['/tracks', 'Tracks', 'tracks'],
  ['/how-it-works', 'How it works', 'guide'],
  ['/install', 'Install', 'install'],
];
const LANDING_NAV = [
  ['#features', 'How it works', 'guide'],
  ['#room-features', 'Room features', 'features'],
  ['#faq', 'FAQ', 'faq'],
  ['/install', 'Install', 'install'],
];
const PLAYBACK_SOURCE_KEY = 'duet_studio_source';
const STUDIO_PATHS = { studio: '/studio', create: '/studio/create', join: '/studio/join', live: '/live', tracks: '/tracks' };
const PAGE_DETAILS = {
  create: ['Create a room', 'Start a listening session and share its invite link.'],
  join: ['Join by code', 'Enter the six-character code from your host.'],
  live: ['Find a listening room', 'Join a public listening session.'],
  tracks: ['Trending tracks', 'Choose a song to open a listening room with it in the queue.'],
  guide: ['How Duet works', 'Start a listening room and get a friend in sync.'],
  features: ['Inside a room', 'Everything you can do while you listen together.'],
};

function useLandingSection(page) {
  const [section, setSection] = useState('home');
  useEffect(() => {
    if (page !== 'home') return;
    const header = document.querySelector('.home-header');
    const sections = LANDING_NAV.filter(([href]) => href.startsWith('#'))
      .map(([href, , key]) => ({ node: document.getElementById(href.slice(1)), key }))
      .filter(({ node }) => node);
    let frame = 0;
    function update() {
      frame = 0;
      const boundary = (header?.getBoundingClientRect().height || 0) + 48;
      let closest = -Infinity;
      let current = 'home';
      for (const { node, key } of sections) {
        const top = node.getBoundingClientRect().top;
        if (top <= boundary && top > closest) { closest = top; current = key; }
      }
      setSection(current);
    }
    function schedule() { if (!frame) frame = window.requestAnimationFrame(update); }
    const initial = sections.find(({ node }) => '#' + node.id === location.hash);
    initial?.node.scrollIntoView?.();
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('hashchange', schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('hashchange', schedule);
    };
  }, [page]);
  return section;
}

const STEPS = [
  { title: 'Create a room', body: 'Start a private listening room in your browser.' },
  { title: 'Share the invite', body: 'Send your partner a link or a six-character room code.' },
  { title: 'Press play together', body: 'Play, pause, and skip from the same queue while Duet keeps you in sync.' },
];

function StepArtwork({ step }) {
  return <svg className="step-artwork" viewBox="0 0 148 60" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
    {step === 0 ? <>
      <g className="step-record"><circle cx="86" cy="30" r="23" fill="var(--deep)" /><circle cx="86" cy="30" r="8" /><circle cx="86" cy="30" r="2" /></g>
      <rect x="40" y="6" width="48" height="48" rx="3" fill="var(--raised)" /><path d="M46 44 75 15m-20 32 27-27" />
    </> : step === 1 ? <>
      <g className="step-invite-back"><rect x="36" y="10" width="52" height="33" rx="4" fill="var(--raised)" /><path d="M43 20h25m-25 8h16" /></g>
      <g className="step-invite-front"><rect x="62" y="19" width="52" height="33" rx="4" fill="var(--deep)" /><path d="M70 36h26m-7-7 7 7-7 7" /></g>
    </> : [52,96].map(x => <g key={x}>
      <rect x={x-17} y="5" width="34" height="49" rx="5" fill="var(--raised)" />
      <circle cx={x} cy="16" r="3" /><circle className="step-cone" cx={x} cy="36" r="10" /><circle cx={x} cy="36" r="3" />
    </g>)}
  </svg>;
}

function useLandingArtwork(page) {
  useEffect(() => {
    if (!window.IntersectionObserver) return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        entry.target.dataset.entered = 'true';
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.25 });
    document.querySelectorAll('.home-steps, .studio-feature-grid article').forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [page]);
}

const FAQS = [
  {
    q: 'Does my friend need Spotify Premium?',
    a: 'Your friend can use YouTube for free. For Audio Only, you need your own Spotify developer app (Client ID) and each Spotify listener needs Premium.',
  },
  {
    q: 'Does Duet work on iPhone and Android?',
    a: 'YouTube works in iOS Safari and Android Chrome. Spotify Audio Only is supported on desktop and Android Chrome.',
  },
  {
    q: 'What if playback drifts?',
    a: 'Duet uses the host’s playback position to keep listeners together. Select Resync in the room if you need to catch up.',
  },
  {
    q: 'Why do guests see “Tap to Join Audio”?',
    a: 'Mobile browsers require a tap before playing sound. It lets Duet start audio at the host’s current position.',
  },
];

/* m5: turn a bare server/join error into a friendly message with a next step. */
function friendlyRoomError(err) {
  if (!err) return '';
  const text = String(err);
  if (/not found|expired|ROOM_NOT_FOUND/i.test(text)) {
    return 'Room not found or expired. Check the code, ask the host for a new link, or start your own room.';
  }
  if (/Request timed out \(room:(create|join)\)/i.test(text)) {
    return 'The room server was waking up and took too long. Tap Create a Room again — it usually works on the second try.';
  }
  if (/full|ROOM_FULL/i.test(text)) {
    // The server error carries the real limit ("maximum 6 participants");
    // use it so this message stays correct if the limit changes again.
    const limit = text.match(/maximum (\d+) participants/i)?.[1] || '6';
    return `That room is already full (${limit} people max). Ask the host for a new link, or start your own room.`;
  }
  return text;
}

function RoomTrackShelf({ onPlayTrack, roomLoading, roomError }) {
  const [region, setRegion] = useState('global');
  const [songs, setSongs] = useState(() => curatedTrendingFallback());
  const [isLive, setIsLive] = useState(false);
  const [selectedTrack, setSelectedTrack] = useState(null);
  const [previewId, setPreviewId] = useState(null);
  const audioRef = useRef(null);
  const shelfRef = useRef(null);
  const [listView, setListView] = useState(false);

  useEffect(() => {
    setPreviewId(null);
    return () => {
      audioRef.current?.pause?.();
      audioRef.current = null;
    };
  }, [region]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    fetchLiveTrendingSongs(region, controller.signal)
      .then((res) => {
        if (!cancelled && res.items?.length) {
          setSongs(res.items);
          setIsLive(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSongs(curatedTrendingFallback());
          setIsLive(false);
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [region]);

  function togglePreview(event, song) {
    event.stopPropagation();
    if (!song.previewUrl) return;
    if (previewId === song.id) {
      audioRef.current?.pause?.();
      setPreviewId(null);
      return;
    }
    try {
      audioRef.current?.pause?.();
      const audio = new Audio(song.previewUrl);
      audio.volume = 0.7;
      const clearPreview = () => {
        if (audioRef.current === audio) setPreviewId(null);
      };
      audio.onended = clearPreview;
      audio.onerror = clearPreview;
      audioRef.current = audio;
      setPreviewId(song.id);
      audio.play()?.catch(clearPreview);
    } catch {
      setPreviewId(null);
    }
  }

  useEffect(() => {
    const shelf = shelfRef.current;
    if (listView || !shelf || !window.ResizeObserver) return;
    let frame = 0;
    const paint = () => {
      frame = 0;
      const center = shelf.scrollLeft + shelf.clientWidth / 2;
      for (const card of shelf.children) {
        const distance = (card.offsetLeft + card.offsetWidth / 2 - center) / shelf.clientWidth;
        const tilt = Math.max(-1, Math.min(1, distance * 2));
        card.style.setProperty('--cover-angle', (-tilt * 14) + 'deg');
        card.style.setProperty('--cover-scale', String(1 - Math.abs(tilt) * .04));
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
    const resize = new ResizeObserver(schedule);
    resize.observe(shelf);
    shelf.addEventListener('scroll', schedule, { passive: true });
    paint();
    return () => {
      resize.disconnect();
      shelf.removeEventListener('scroll', schedule);
      cancelAnimationFrame(frame);
    };
  }, [listView, songs]);

  return (
    <section className="home-section home-shell trending-live-section" aria-labelledby="home-room-tracks">
      <div className="home-section-intro studio-shelf-heading trending-toolbar">
        <div className="trending-meta">
          <span className="trending-live-pill" data-live={isLive}>
            <i aria-hidden="true" />
            {isLive ? 'Live Free Charts' : 'Curated Duet Picks'}
          </span>
          {isLive ? (
            <span className="studio-chart-link">
              Full-length playback · {TRENDING_REGIONS.find((r) => r.id === region)?.label || 'Global Hits'}
            </span>
          ) : (
            <a className="studio-chart-link" href={TRENDING_CHART.url}>{TRENDING_CHART.label}</a>
          )}
        </div>
        <div className="trending-regions" role="group" aria-label="Chart region">
          {TRENDING_REGIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="trending-region-pill"
              aria-pressed={region === item.id}
              onClick={() => setRegion(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="home-shelf-controls">
          <button type="button" className="home-view-toggle" onClick={() => setListView(!listView)} aria-pressed={listView}>List view</button>
          {!listView && [-1, 1].map((direction) => (
            <button
              type="button"
              key={direction}
              className="home-icon-button"
              aria-label={direction < 0 ? 'Scroll tracks left' : 'Scroll tracks right'}
              onClick={() => {
                const shelf = shelfRef.current;
                shelf?.scrollBy({ left: direction * shelf.clientWidth * 0.8 });
              }}
            >
              {direction < 0 ? <ArrowLeft size={18} /> : <ArrowRight size={18} />}
            </button>
          ))}
        </div>
      </div>

      <div className="home-shelf trending-grid-shelf" data-list={listView} ref={shelfRef}>
        {songs.map((song, index) => {
          const isPreviewing = previewId === song.id;
          return (
            <div className="trending-card-wrap" key={song.id} data-selected={selectedTrack?.id === song.id}>
              <button
                type="button"
                className="home-shelf-track"
                aria-label={`Play ${song.title} by ${song.artist} in a room`}
                disabled={roomLoading}
                onClick={() => {
                  setSelectedTrack(song);
                  onPlayTrack(song);
                }}
              >
                <span className="home-shelf-cover">
                  <span className="trending-rank" aria-hidden="true">#{song.rank || index + 1}</span>
                  <img
                    src={coverArt(song.coverImage)}
                    alt=""
                    width="240"
                    height="240"
                    loading={index < 6 ? 'eager' : 'lazy'}
                    fetchPriority={index === 0 ? 'high' : 'auto'}
                    onError={(event) => {
                      const image = event.currentTarget;
                      const fallback = song.fallbackCover || '/optimized/cover-soul-480.webp';
                      if (!image.src.endsWith(fallback)) image.src = fallback;
                    }}
                  />
                  <span className="trending-play-overlay" aria-hidden="true"><Play size={16} fill="currentColor" /></span>
                </span>
                <strong title={song.title}>{cleanTrackTitle(song.title)}</strong>
                <span>{song.artist}</span>
                {song.genre && <small className="trending-genre">{song.genre}</small>}
              </button>
              {song.previewUrl && (
                <button
                  type="button"
                  className="trending-preview-btn"
                  aria-label={isPreviewing ? `Stop preview of ${song.title}` : `Preview ${song.title}`}
                  aria-pressed={isPreviewing}
                  onClick={(event) => togglePreview(event, song)}
                >
                  {isPreviewing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
                  <span>{isPreviewing ? 'Playing' : 'Preview'}</span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {selectedTrack && (
        <div className="trending-launch-bar" role={roomError ? 'alert' : 'status'}>
          <img src={coverArt(selectedTrack.coverImage)} alt="" width="44" height="44" />
          <div>
            <strong>{roomLoading ? `Opening a room for ${cleanTrackTitle(selectedTrack.title)}…` : cleanTrackTitle(selectedTrack.title)}</strong>
            <p>{roomLoading ? 'Connecting to the room server and preparing your invite link.' : friendlyRoomError(roomError) || selectedTrack.artist}</p>
          </div>
          {!roomLoading && roomError && (
            <button type="button" data-tone="primary" onClick={() => onPlayTrack(selectedTrack)}>Retry</button>
          )}
          <button type="button" className="trending-launch-dismiss" onClick={() => setSelectedTrack(null)}>
            {roomLoading ? 'Cancel' : 'Dismiss'}
          </button>
        </div>
      )}
    </section>
  );
}

function LobbyTrendingBento({ onPlayTrack, disabled = false }) {
  const [songs, setSongs] = useState(() => curatedTrendingFallback().slice(0, 6));
  const [isLive, setIsLive] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    fetchLiveTrendingSongs('global', controller.signal)
      .then((res) => {
        if (!cancelled && res.items?.length) {
          setSongs(res.items.slice(0, 6));
          setIsLive(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  return (
    <section className="lobby-trending-bento" aria-labelledby="lobby-trending-title">
      <header>
        <div>
          <span className="trending-live-pill" data-live={isLive}><i aria-hidden="true" />{isLive ? 'Live charts' : 'Top picks'}</span>
          <h2 id="lobby-trending-title">Trending right now</h2>
        </div>
        <a href="/tracks">View all <ArrowRight size={16} aria-hidden="true" /></a>
      </header>
      <div className="lobby-trending-grid">
        {songs.map((song, idx) => (
          <button
            key={song.id}
            type="button"
            className="lobby-trending-tile"
            disabled={disabled}
            aria-busy={disabled}
            onClick={() => onPlayTrack(song)}
          >
            <img
              src={coverArt(song.coverImage)}
              alt=""
              width="56"
              height="56"
              loading="lazy"
              onError={(e) => {
                const fb = song.fallbackCover || '/optimized/cover-midnight-480.webp';
                if (!e.currentTarget.src.endsWith(fb)) e.currentTarget.src = fb;
              }}
            />
            <span className="lobby-trending-meta">
              <small>#{song.rank || idx + 1}</small>
              <strong title={song.title}>{cleanTrackTitle(song.title)}</strong>
              <span>{song.artist}</span>
            </span>
            <span className="lobby-trending-play" aria-hidden="true"><Play size={14} fill="currentColor" /></span>
          </button>
        ))}
      </div>
    </section>
  );
}

function TapeDeckArt() {
  return (
    <img
      className="tape-deck-art lobby-banner-photo"
      src="/home/twilight/lobby-friends.webp"
      alt=""
      aria-hidden="true"
      loading="eager"
    />
  );
}

function LobbyWelcome({ children }) {
  const session = useCommunitySession();
  const token = session?.access_token;
  const { data } = useCommunityData(token ? '/me' : null, token);
  const [guest] = useState(loadListenerProfile);
  const historyEnabled = useDestinationEnabled()('/history');
  const [hours, setHours] = useState(() => {
    try { const cached = Number(localStorage.getItem('duet-listening-hours')); return Number.isFinite(cached) && cached > 0 ? cached : null; } catch { return null; }
  });

  useEffect(() => {
    if (!historyEnabled) return;
    const controller = new AbortController();
    requestHistory({ signal: controller.signal }).then((sessions) => {
      if (controller.signal.aborted) return;
      const seconds = sessions.flatMap(({ plays }) => plays).reduce((sum, play) => sum + play.secondsListened, 0);
      setHours(seconds / 3600);
      try { localStorage.setItem('duet-listening-hours', String(seconds / 3600)); } catch { /* cache is best-effort */ }
    }).catch(() => { /* keep cached hours; never blank the chip */ });
    return () => controller.abort();
  }, [historyEnabled]);

  const android = isAndroidApp();
  const rawName = data?.profile?.name || session?.user?.user_metadata?.display_name || guest?.name || '';
  const name = rawName || 'listener';
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const heading = android && !rawName ? 'Listen together' : `${greeting}, ${name}`;
  const subtitle = android
    ? 'Start a room or join with a code.'
    : 'Open a room and choose the first track, or use a friend’s code to listen along.';
  const statLabel = android ? 'Listening time' : 'Total hours listened';
  return <header className="studio-lobby-welcome">
    <TapeDeckArt />
    <div className="studio-lobby-welcome-copy">
      <h1 id="studio-lobby-title">{heading}</h1>
      <p>{subtitle}</p>
      {historyEnabled && android && typeof hours === 'number' && hours > 0 && (
        <p className="duet-listening-chip" aria-label="Listening time">
          {new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(hours)} h on this device
        </p>
      )}
      {children}
    </div>
    {historyEnabled && !android && <section className="studio-lobby-stat" aria-label="Listening statistics">
      <span className="studio-stat-ring"><strong>{hours === null || hours === false ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(hours)}<small>{typeof hours === 'number' ? 'h' : ''}</small></strong></span>
      <div><h2>{statLabel}</h2><p>{hours === false ? 'Start a room to track hours' : hours === null ? 'Loading…' : 'On this device'}</p></div>
    </section>}
  </header>;
}

function LobbyCommunity() {
  const session = useCommunitySession();
  const feed = useCommunityData(session === undefined ? null : '/posts?feed=for-you&preview=lobby', session?.access_token);
  const posts = feed.data?.posts?.slice(0, isAndroidApp() ? 2 : 3) || [];
  return <section className="lobby-dispatch" aria-labelledby="dispatch-title">
    <header><h2 id="dispatch-title">From the community</h2><a href="/community">Open feed <ArrowRight size={16} aria-hidden="true" /></a></header>
    {feed.error ? <p role="status">Community feed is offline right now. <button type="button" onClick={feed.refresh}>Retry</button></p>
      : !feed.data ? <p role="status">Loading posts…</p>
      : posts.length ? <ul>{posts.map(post => <li key={post.id}>
        <a href={'/community?post=' + encodeURIComponent(post.id)}>
          {post.hasPhoto || post.song?.coverImage
            ? <img src={post.hasPhoto ? communityPhoto(post.id) : coverArt(post.song.coverImage)} alt="" loading="lazy" />
            : <span className="dispatch-initial" aria-hidden="true">{post.author.name.slice(0,1)}</span>}
          <span><strong>{post.song?.title || post.text || (post.hasVideo ? 'Video post' : 'Photo post')}</strong><small>{post.author.name}</small></span>
          <ArrowRight aria-hidden="true" size={16} />
        </a>
      </li>)}</ul> : <p>The feed is quiet. <a href="/community">Share the first post.</a></p>}
  </section>;
}

export default function LandingPage({
  onCreateRoom,
  onJoinRoom,
  lastRoomCode,
  roomLoading,
  roomError,
  page = 'home',
}) {
  useLandingArtwork(page);
  const landingSection = useLandingSection(page);
  const studio = page === 'studio';
  const landing = page === 'home';
  useScreenReady(landing ? 'home' : null, page, landing);
  const pageDetails = PAGE_DETAILS[page];
  const roomAction = page === 'create' || page === 'join';
  useEffect(() => {
    if (roomAction) return warmRoomConnection();
  }, [roomAction]);
  const [sleevePaused, setSleevePaused] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinErr, setJoinErr] = useState('');
  const [connectOpen, setConnectOpen] = useState(false);
  const [spotifyModalOpen, setSpotifyModalOpen] = useState(false);
  const [connectedSource, setConnectedSource] = useState(() => {
    try { if (localStorage.getItem(PLAYBACK_SOURCE_KEY) === 'youtube') return 'youtube'; } catch { /* Use the default source. */ }
    return canUseSpotify() ? 'spotify' : 'youtube';
  });
  const [spotifyAuth, setSpotifyAuth] = useState(getStoredSpotifyAuth);
  const [roomBusy, setRoomBusy] = useState(false);
  const [roomToast, setRoomToast] = useState('');
  const roomInFlight = useRef(false);
  const [sourceNote, setSourceNote] = useState(() => {
    // Stored Spotify source whose token expired / lost Premium must not
    // trap create/join/trending: fall back to YouTube and say so.
    try {
      if (localStorage.getItem(PLAYBACK_SOURCE_KEY) === 'spotify' && !canUseSpotify()) {
        return 'Your Spotify session expired or Premium is needed, so Duet will use YouTube. Reconnect Spotify from the playback source picker to use Audio Only.';
      }
    } catch { /* storage unavailable */ }
    return '';
  });
  const spotifyUsable = canUseSpotify(spotifyAuth);
  const effectiveSource = connectedSource === 'spotify' && !spotifyUsable ? 'youtube' : connectedSource;
  const busy = roomLoading || roomBusy;
  const enabled = useDestinationEnabled();
  const communityEnabled = enabled('/community');
  const [homeTheme, toggleHomeTheme] = useStudioAppearance();
  const connectButtonRef = useRef(null);

  useEffect(() => {
    if (!connectOpen) return;
    const closeOutside = (event) => {
      if (!event.target.closest('[data-connect-dropdown]')) setConnectOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      setConnectOpen(false);
      connectButtonRef.current?.focus();
    };
    document.addEventListener('mousedown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [connectOpen]);


  function rememberSource(source) {
    setConnectedSource(source);
    try { localStorage.setItem(PLAYBACK_SOURCE_KEY, source); } catch { /* The current page still uses this source. */ }
  }

  // Fresh expiry/Premium check at action time (the token may expire while
  // this page sits open). Falls back to YouTube instead of trapping the
  // user in a Spotify room they cannot play.
  function resolveSource() {
    if (connectedSource !== 'spotify') return connectedSource;
    const fresh = getStoredSpotifyAuth();
    setSpotifyAuth(fresh);
    if (canUseSpotify(fresh)) return 'spotify';
    const expired = fresh?.accessToken && fresh.expiresAt && fresh.expiresAt <= Date.now();
    setSourceNote(expired
      ? 'Your Spotify session expired, so this room will use YouTube. Reconnect Spotify to use Audio Only.'
      : 'Spotify Audio Only needs Premium, so this room will use YouTube.');
    rememberSource('youtube');
    return 'youtube';
  }

  // One room action at a time: a double-tap must not create/join twice.
  async function guardRoomAction(action) {
    if (roomInFlight.current || roomLoading) return;
    roomInFlight.current = true;
    setRoomBusy(true);
    setRoomToast('');
    try {
      try {
        await action();
      } catch (failure) {
        // Windows fix: cold-start timeout auto-retries once before
        // showing an error (second attempt worked in the video).
        if (!/timed out|timeout/i.test(failure?.message || '')) throw failure;
        setRoomToast('Server was waking up — trying again…');
        await action();
        setRoomToast('');
      }
    } catch (failure) {
      setRoomToast(friendlyRoomError(failure?.message || failure) || 'Could not open the room. Try again.');
    } finally {
      roomInFlight.current = false;
      setRoomBusy(false);
    }
  }
  const createWithSource = (track, options) => guardRoomAction(() => onCreateRoom(resolveSource(), track, options));
  const joinWithSource = (code) => guardRoomAction(() => onJoinRoom(code, resolveSource()));

  function markGuest() {
    try { localStorage.setItem('duet-android-guest', '1'); } catch { /* storage unavailable */ }
  }

  const selectSource = (source) => {
    setConnectOpen(false);
    if (source === 'spotify' && !canUseSpotify(getStoredSpotifyAuth())) {
      setSourceNote('Spotify Audio Only needs a connected Premium account. Until then Duet will use YouTube.');
      setSpotifyModalOpen(true);
    } else {
      rememberSource(source);
      connectButtonRef.current?.focus();
    }
  };

  const handleJoin = (event) => {
    event.preventDefault();
    const code = joinCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) {
      setJoinErr('Enter the six-character room code.');
      return;
    }
    setJoinErr('');
    void joinWithSource(code);
  };

  const joinForm = (
    <form className="home-join" onSubmit={handleJoin}>
                <label htmlFor="home-room-code">Room code</label>
                <div>
                  <input
                    id="home-room-code"
                    type="text"
                    autoCapitalize="characters"
                    autoComplete="off"
                    maxLength={8}
                    value={joinCode}
                    onChange={(event) => { setJoinCode(event.target.value.toUpperCase()); setJoinErr(''); }}
                    aria-label="Room code"
                    placeholder="Enter room code"
                  />
                  <button type="submit" data-tone="primary" disabled={busy} aria-busy={busy}>
                    {busy ? 'Joining…' : 'Join'} <ArrowRight size={15} aria-hidden="true" />
                  </button>
                </div>
              </form>
  );
  const createRoom = options => createWithSource(undefined, options);
  const [glass] = useState(getGlassAppearance);
  const playbackPicker = !studio && STUDIO_PATHS[page] && <div className="home-source" data-connect-dropdown>
              <button
                type="button"
                ref={connectButtonRef}
                className="home-source-button"
                aria-label={effectiveSource === 'youtube' ? 'Playback source: YouTube' : 'Playback source: Audio Only'}
                aria-expanded={connectOpen}
                aria-controls="home-source-options"
                onClick={() => setConnectOpen((open) => !open)}
              >
                {effectiveSource === 'youtube' ? <Youtube size={16} aria-hidden="true" /> : <Headphones size={16} aria-hidden="true" />}
                <span>{effectiveSource === 'youtube' ? 'YouTube' : 'Audio Only'}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {connectOpen && (
                <div className="home-source-dropdown" id="home-source-options" role="group" aria-label="Playback source">
                  <button type="button" aria-pressed={effectiveSource === 'youtube'} onClick={() => selectSource('youtube')}>
                    <Youtube size={20} aria-hidden="true" /><span><strong>YouTube</strong><small>Free with video</small></span>
                  </button>
                  <button type="button" aria-pressed={effectiveSource === 'spotify'} onClick={() => selectSource('spotify')}>
                    <Headphones size={20} aria-hidden="true" /><span><strong>{spotifyUsable ? 'Audio Only' : spotifyAuth?.accessToken ? 'Reconnect Spotify' : 'Set up Spotify'}</strong><small>{spotifyUsable ? 'Spotify Premium' : spotifyAuth?.accessToken && spotifyAuth.expiresAt && spotifyAuth.expiresAt <= Date.now() ? 'Session expired — YouTube will be used' : 'Premium required — YouTube will be used'}</small></span>
                  </button>
                </div>
              )}
            </div>;

  const main = <main className="home-studio-main">
        {sourceNote && <p className="home-form-error" role="status">{sourceNote}</p>}
        {roomToast && <p className="home-form-error" role="alert">{roomToast}</p>}
        {pageDetails && !roomAction && <header className="home-shell studio-page-heading">
          {(page === 'live' || page === 'tracks') && <a className="studio-back" href="/studio"><ArrowLeft size={16} aria-hidden="true" /> Back to lobby</a>}
          <h1 id={page === 'tracks' ? 'home-room-tracks' : undefined}>{pageDetails[0]}</h1>
          <p>{pageDetails[1]}</p>
        </header>}
        {landing && <section className="studio-hero home-shell" aria-labelledby="home-headline">
          <LandingOpenIntro />
          <div className="duet-hero-motion-bg" aria-hidden="true" data-paused={sleevePaused}>
            <img src="/home/duet-hero-motion.jpg" alt="" decoding="async" />
          </div>
          <VinylSyncCanvas paused={sleevePaused} />
          <div className="sleeve-pair" aria-hidden="true" data-paused={sleevePaused}>
            <img className="sleeve-crowd" src={heroManImage} alt="" />
            <div className="record-sleeve"><span className="sleeve-vinyl" /><img className="studio-hero-photo" src="/home/twilight/hero-listener.webp" width="800" height="800" fetchPriority="high" alt="" /></div>
          </div>
          <button type="button" className="sleeve-motion" aria-label={sleevePaused ? 'Play record animation' : 'Pause record animation'} onClick={() => setSleevePaused(!sleevePaused)}>
            {sleevePaused ? <Play size={15} /> : <Pause size={15} />}
          </button>
          <div className="home-hero-copy">
            <div className="studio-intro">
              <h1 id="home-headline"><span className="hero-live-dot" aria-hidden="true" />Welcome to Duet</h1>
              <p className="studio-slogan">One song. <em>Same second.</em></p>
              <p className="home-hero-lead">Start a listening room, invite a friend, and play the same song together.</p>
            </div>
            <div className="studio-account-entry" aria-label="Duet account">
              <a href="/sign-in" className="studio-account-signin">Sign in</a>
              <a href="/sign-up" className="studio-account-signup">Sign up <ArrowRight size={20} aria-hidden="true" /></a>
            </div>
            <a className="studio-guest-link" href="/studio" onClick={markGuest}>Continue as a guest <ArrowRight size={18} aria-hidden="true" /></a>
          </div>
        </section>}

        {studio && <section className="studio-lobby" aria-labelledby="studio-lobby-title">
          <LobbyWelcome>
            <div className="lobby-room-launcher">
              <a className="studio-app-button" data-variant="primary" href="/studio/create">Create a room <ArrowRight size={17} aria-hidden="true" /></a>
              {joinForm}
            </div>
            {(joinErr || roomError) && <p role="alert">{joinErr || friendlyRoomError(roomError)}</p>}
          </LobbyWelcome>
          <ContinueListening lastRoomCode={lastRoomCode} busy={busy}
            historyEnabled={enabled('/history')}
            onJoinRoom={(code) => void joinWithSource(code)}
            onPlaySong={(track) => createWithSource(track)} />
          {enabled('/tracks') && <LobbyTrendingBento disabled={busy} onPlayTrack={(track) => createWithSource(track)} />}
          {communityEnabled && <LobbyCommunity />}
          {!isAndroidApp() && <div className="studio-lobby-links">
            <h2 id="studio-discover-title">Discover</h2>
            <nav className="studio-lobby-discover" aria-labelledby="studio-discover-title">
              {enabled('/live') && <a href="/live"><Radio size={20} aria-hidden="true" /><span><strong>Live rooms</strong>See who’s listening now</span><ArrowRight size={17} aria-hidden="true" /></a>}
              {communityEnabled && <a href="/community"><Users size={20} aria-hidden="true" /><span><strong>Community</strong>Find songs to share</span><ArrowRight size={17} aria-hidden="true" /></a>}
              {enabled('/tracks') && <a href="/tracks"><Headphones size={20} aria-hidden="true" /><span><strong>Trending tracks</strong>Find your first song</span><ArrowRight size={17} aria-hidden="true" /></a>}
              <a href="/scheduled"><CalendarDays size={20} aria-hidden="true" /><span><strong>Scheduled rooms</strong>Plan a session for later</span><ArrowRight size={17} aria-hidden="true" /></a>
            </nav>
            <div className="lobby-directory">
              {[
                ['Social activity', [[Users, 'Friends', '/friends'], [MessageCircle, 'Messages', '/messages'], [Bell, 'Notifications', '/notifications'], [UserRound, 'Profile', '/profile']].filter(([, , href]) => enabled(href))],
                ['Your listening', [[History, 'Listening history', '/history'], [ChartNoAxesCombined, 'Monthly recap', '/recap'], [Settings, 'Settings', '/settings']].filter(([, , href]) => enabled(href))],
              ].map(([group, links]) => <section key={group}>
                <h2>{group}</h2>
                {links.map(([Icon, label, href]) => <a key={href} href={href}><Icon size={19} aria-hidden="true" />{label}<ArrowRight size={16} aria-hidden="true" /></a>)}
              </section>)}
            </div>
            {enabled('/recap') && <RecapBanner />}
          </div>}
        </section>}

        {roomAction && <>
          <a className="studio-back" href="/studio"><ArrowLeft size={16} aria-hidden="true" /> Back to lobby</a>
          <section className="home-shell studio-room-actions studio-action-art" aria-labelledby="studio-room-action-title">
          <div>
            <h1 id="studio-room-action-title">{pageDetails[0]}</h1>
            <p className="studio-action-intro">{pageDetails[1]}</p>
            {page === 'create' ? <CreateRoomForm onCreate={createRoom} loading={busy} /> : <>
              {joinForm}
              {lastRoomCode && (
                <button type="button" className="home-link home-rejoin" onClick={() => void joinWithSource(lastRoomCode)} disabled={busy} aria-busy={busy}>
                  <RotateCcw size={14} aria-hidden="true" /> Rejoin {lastRoomCode}
                </button>
              )}
            </>}
            {(joinErr || roomError) && <p className="home-form-error" role="alert">{joinErr || friendlyRoomError(roomError)}</p>}
          </div>
          {!isAndroidApp() && <img src={page === 'create' ? '/home/twilight/feature-desk.webp' : '/home/twilight/lobby-friends.webp'} alt="" />}
          </section>
        </>}

        {page === 'live' && <LiveRooms onJoin={(code) => void joinWithSource(code)} roomLoading={busy} />}

        {page === 'tracks' && <RoomTrackShelf
          onPlayTrack={(track) => createWithSource(track)}
          roomLoading={busy}
          roomError={roomError}
        />}


        {(landing || page === 'features') && <section className="home-section home-shell home-story" id="story">
          <img className="story-listeners" src="/home/twilight/listening-bar.webp" width="1200" height="800" alt="" loading="lazy" />
          <div className="home-story-copy">
            <h2>Hear the drop together.</h2>
            <p>Queue up the tracks you keep coming back to and chat while you listen. When a friend joins, Duet catches them up to the host’s spot in the song.</p>
          </div>
          <div className="home-story-sources">
            <h3>Pick your playback source</h3>
            <p>Use YouTube for free. Spotify Audio Only requires your own Spotify developer app (Client ID) and a Premium account for each Spotify listener.</p>
          </div>
        </section>}

        {(landing || page === 'guide') && <section id="features" className="home-section home-shell">
          <div className="home-section-intro"><h2>From invite to play.</h2></div>
          <div className="home-steps">
            {STEPS.map(({ title, body }, index) => (
              <div key={title}>
                <StepArtwork step={index} />
                <h3>{title}</h3>
                <p>{body}</p>
              </div>
            ))}
          </div>
        </section>}

        {(landing || page === 'features') && <section id="room-features" className="home-section home-shell studio-features">
          <h2>Make the room yours</h2>
          <div className="studio-feature-grid">
            {[
              ['/home/twilight/sleeves-still-life.webp', 'Playback in sync', 'Play, pause, seek, or resync together. Follow synced lyrics when available.'],
              ['/home/twilight/hero-vinyl.webp', 'A queue you share', 'Add a track, import a playlist, request a song, vote on what’s next, or take a turn as DJ.'],
              ['/home/twilight/feature-karaoke.webp', 'Sing karaoke together', 'Live synced lyrics, mic echo, duet turns, and free in-app instrumental backing tracks.'],
              ['/home/twilight/listening-bar.webp', 'Open or private sessions', 'List a room live, schedule one for later, or use an invite with host approval.'],
              ['/home/twilight/feature-night.webp', 'Settle in for the night', 'Set a sleep timer, change the room backdrop, or switch between YouTube and Spotify Audio Only.'],
              ...(!landing && communityEnabled ? [
                ['/home/twilight/hero-listener.webp', 'A feed for your music', 'Share songs, photos, and videos. Save a post to your profile, or open a room from a track.'],
                ['/home/twilight/lobby-friends.webp', 'Keep in touch', 'Follow a listener, send a private message, and see replies and reactions in Notifications.'],
              ] : []),
              ['/home/twilight/hero-listener.webp', 'Find your next listen', 'Browse trending tracks, explore live rooms, or make plans in Scheduled rooms.'],
              ['/home/twilight/feature-desk.webp', 'Make it yours', 'Upload your photo, set your username and bio, and track your posts, saved songs, and drafts.'],
            ].map(([image, title, description]) => (
              <article key={title}>
                <img src={image} alt="" loading="lazy" decoding="async" />
                <h3>{title}</h3>
                <p>{description}</p>
              </article>
            ))}
          </div>
        </section>}

        {(landing || page === 'guide') && <section id="faq" className="home-section home-shell home-faq">
          <h2>Common questions.</h2>
          <div>
            {FAQS.map(({ q, a }) => (
              <details key={q}>
                <summary>{q}<ChevronDown size={18} aria-hidden="true" /></summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>}

        {landing && <section className="home-shell studio-finish" aria-labelledby="studio-finish-title">
          <h2 id="studio-finish-title">Start your first session</h2>
          <p>Create an account to save your profile, or head straight to the lobby as a guest.</p>
          <div><a href="/studio/create" onClick={markGuest}>Create a room <ArrowRight size={18} aria-hidden="true" /></a><a href="/studio/join" onClick={markGuest}>Join by code</a><a href="/studio" onClick={markGuest}>Go to the lobby</a></div>
        </section>}

        {(page === 'guide' || page === 'features') && <section className="home-shell home-close">
          <div>
            <h2>Ready to press play?</h2>
            <a className="studio-app-button" data-variant="primary" href="/studio/create">Create a room <ArrowRight size={17} aria-hidden="true" /></a>
          </div>
        </section>}
      </main>;

  return (
    <div className="duet-home duet-studio-home" data-page={page} data-workspace={Boolean(STUDIO_PATHS[page])} data-theme={homeTheme} data-glass={glass ? 'on' : 'off'} id="home">
      {STUDIO_PATHS[page] ? <>
        {spotifyModalOpen && <React.Suspense fallback={<p role="status">Opening Spotify settings…</p>}>
          <SpotifyConnectModal
            open
            onClose={() => { setSpotifyModalOpen(false); connectButtonRef.current?.focus(); }}
            onConnected={() => { setSpotifyAuth(getStoredSpotifyAuth()); rememberSource('spotify'); }}
            onDisconnected={() => {
              setSpotifyAuth(null);
              if (connectedSource === 'spotify') rememberSource('youtube');
            }}
          />
        </React.Suspense>}
        <StudioShell path={STUDIO_PATHS[page]} theme={homeTheme} onThemeChange={toggleHomeTheme} toolbar={playbackPicker}>{main}</StudioShell>
      </> : <>
      <header className="home-header">
        {landing && <ScrollProgressBar />}
        <div className="home-shell home-header-inner">
          <a href="/" className="home-brand" aria-label="Duet home"><img src="/duet-icon.svg" alt="" width="32" height="32" />Duet</a>
          <nav className="home-nav" aria-label="Main navigation">
            {(landing ? LANDING_NAV : PUBLIC_NAV).filter(([href]) => enabled(href)).map(([href, label, key]) => <a key={key} href={href} className={key === 'install' ? 'home-install-link' : undefined} aria-current={landing ? (landingSection === key ? 'location' : undefined) : (page === key ? 'page' : undefined)}>{label}</a>)}
          </nav>
          <div className="home-header-actions">
            <a href="/studio" className="home-account-link">Studio</a>
            <button type="button" className="home-theme-toggle"
              aria-label={`Switch to ${homeTheme === 'light' ? 'dark' : 'light'} mode`} onClick={toggleHomeTheme}>
              {homeTheme === 'light' ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>
      {main}
      <footer className="home-shell home-footer">
        <div className="home-footer-contact">
          <a href="/" className="home-brand" aria-label="Duet home"><img src="/duet-icon.svg" alt="" width="32" height="32" />Duet</a>
          <p>Built by <strong>Sumit Jaiswal (Strange)</strong></p>
          <a className="home-link" href="tel:+917005319072"><Phone size={17} aria-hidden="true" />7005319072</a>
        </div>
        <div>
          <h2>Duet</h2>
          <div className="studio-footer-links">
            <a href="/how-it-works">How it works</a><a href="/features">Room features</a>{communityEnabled && !landing && <a href="/community">Community</a>}
            {landing ? <><a href="/sign-in">Sign in</a><a href="/sign-up">Sign up</a><a href="/studio">Listening lobby</a></> : <>
              <a href="/scheduled">Scheduled rooms</a><a href="/studio">Listening lobby</a>{enabled('/tracks') && <a href="/tracks">Tracks</a>}
              {enabled('/history') && <a href="/history">History</a>}<a href="/profile">Profile</a>
            </>}
          </div>
        </div>
        <div>
          <h2>Find me online</h2>
          <ul className="home-footer-socials">
            {CREATOR_LINKS.map(({ label, href, icon: Icon }) => (
              <li key={label}><a className="home-link" href={href}><Icon size={17} aria-hidden="true" />{label}</a></li>
            ))}
          </ul>
        <a className="home-link" href="/privacy">Privacy &amp; storage</a>
        <a className="home-link" href="/refund-policy">Billing and refunds</a>
        </div>
      </footer>

      {landing && <GuestAccountReminder />}

      </>}
    </div>
  );
}
