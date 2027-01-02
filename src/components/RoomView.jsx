import { displayHandle } from './CommunityIdentity';
import { coverArt } from '../utils/coverArt';
import { addRecentSearch, cleanRecentSearches } from '../utils/recentSearches';
import { useFeature } from '../services/features';
import ListenerProfile, { ListenerAvatar, ListenerDot } from './ListenerProfile';
import { listenerColours } from '../utils/listenerProfile';
import { SongNoteComposer, SongNoteList, SongNotePopups, useSongNotes } from './SongNotes';
import ChatSongRequest from './ChatSongRequest';
import ChatMediaAttachment, { CHAT_MEDIA_ACCEPT, MediaDraftBar, ReplyDraftBar, ReplyQuote, validateChatMediaFile } from './ChatMediaAttachment';
import { API_URL } from '../services/apiClient';
import PlaylistImport from './PlaylistImport';
import SavedPlaylists from './SavedPlaylists';
import { recordRecentRoom } from '../utils/continueListening';
import { clearIntentKey, intentKey } from '../services/idempotency';
import { shareWithNativeSheet } from '../services/nativePlatform';
import './ImproveB.css';
import RoomVoice from './RoomVoice';
import './RoomDock.css';
import SleepTimer from './SleepTimer';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AudioLines,
  Bell,
  Check,
  Clock,
  Copy,
  Disc3,
  House,
  Headphones,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Flame,
  GripVertical,
  Heart,
  History,
  ImagePlus,
  ListMusic,
  MicVocal,
  MoreHorizontal,
  Lock,
  Maximize,
  MessageCircle,
  Minimize,
  Moon,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Reply,
  Search,
  Send,
  Settings,
  Share2,
  Shield,
  SlidersHorizontal,
  SkipBack,
  SkipForward,
  Smartphone,
  Sun,
  Loader2,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { INITIAL_TRACKS, SEARCH_CATALOG, formatTime } from '../data/mockTracks';
import { usesAppleMobilePlayback } from '../players/YouTubePlayer';
import { resolveNowPlayingDurationSec } from '../utils/playbackSync';
import { createAudioFocusState, handleAudioFocus, notePlaybackStarted, notePlaybackStopped, noteUserMuteToggle } from '../utils/audioFocus';
import { useRoom } from '../context/RoomContext';
import RoomUpload from './RoomUpload';
import { mixResults, searchAudius } from '../services/roomAudio';
import { audioId, roomPlaybackSource, saavn, saavnSearchEnabled } from '../players/SaavnPlayer';
import { searchMusicBackend } from '../services/apiClient';
import { accountSessionToken, onAccountProfileSaved, requestAccount, saveAccountProfile } from '../services/accountClient';
import { generateCommandId } from '../services/socketClient';
import { resolvePlayableTrack, resolveYouTubeTrack, searchRealSongs } from '../utils/artworkApi';
import { canUseSpotify, getStoredSpotifyAuth } from '../utils/spotifyAuth';
import AudioVisualizerCanvas from './AudioVisualizerCanvas';
import SpotifyConnectModal from './SpotifyConnectModal';
import { communityRequest, useCommunityData, useCommunitySession } from '../services/communityClient';
import RoomLobby from './RoomLobby';
import RoomLyrics from './RoomLyrics';
import KaraokeStage from './KaraokeStage';
import { RoomReactionBar, RoomReactionFloats } from './RoomReactions';
import RoomSwitch from './RoomSwitch';
import RoomQrCode from './RoomQrCode';
import GlassSlider from './GlassSlider';
import ThemeBackground, { THEME_CONFIG, themeConfig } from './ThemeBackground';
import BackdropPicker from './BackdropPicker';
import './RoomView.css';
import './RoomDesktop.css';
import './RoomGlass.css';
import './RoomAndroid.css';
import { isAndroidApp } from '../utils/androidApp';
import { postAndroidNotification, cancelAndroidNotification, notificationId, loadNotificationPrefs, saveNotificationPrefs, NOTIFICATION_TOGGLES, notificationPermissionState, openAndroidNotificationSettings, relativeNotificationTime } from '../services/androidNotifications';
import { getPublicOrigin, isDesktopApp, notifyDesktop } from '../desktop/desktop.js';
import { getGlassAppearance, getHomeTheme, getRoomAppearance, saveGlassAppearance, ROOM_APPEARANCE_KEY } from '../utils/appearance';
import ListeningStats from './ListeningStats';
import {
  ART_TINT_KEY, PLUM_TINT, addListeningSeconds, extractArtworkTint, readPref,
  recordSongPlayed, recordTogetherDay, tintCss, writePref,
} from '../utils/localFeatures';

const THEME_STYLES = THEME_CONFIG;

const ROOM_MOBILE_MEDIA = '(max-width: 767px), (max-width: 1023px) and (max-height: 500px) and (pointer: coarse)';

const ROOM_NAVIGATION = [
  { id: 'player', label: 'Listen', icon: AudioLines },
  { id: 'queue', label: 'Queue', icon: ListMusic },
  { id: 'search', label: 'Add', icon: Plus },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'lobby', label: 'Lobby', icon: Users },
];

const [listenTab, queueTab, addTab, chatTab, lobbyTab] = ROOM_NAVIGATION;
const MOBILE_ROOM_NAVIGATION = [
  listenTab, queueTab, { id: 'lyrics', label: 'Lyrics', icon: MicVocal }, chatTab, addTab, lobbyTab,
];

// R2(b): queue:add failures where the socket is simply not adopted (yet) —
// the server rejected the command before room:reconnect re-established
// membership. These are transient, never a statement about the participant,
// so the add is retried once and the raw lookup error is never shown.
const MEMBERSHIP_ERROR_CODES = ['NOT_IN_ROOM', 'PARTICIPANT_NOT_FOUND', 'UNAUTHORIZED'];

function PersonalRoomInvites() {
  const invitesEnabled = useFeature('invites');
  const account = useCommunitySession();
  const token = account?.access_token;
  const activity = useCommunityData(token && invitesEnabled ? '/activity' : null, token, { pollMs: 15000 });
  const invites = activity.data?.entries.filter(item => item.type === 'roomInvite') || [];
  if (!invites.length) return null;
  return <section className="room-private-invites"><h3>Invites for you</h3>
    {invites.map(invite => <a key={invite.id} href={'/room/' + invite.roomCode}>
      {invite.actor.name} invited you to room {invite.roomCode}
    </a>)}
  </section>;
}

function ShareActivity({ token, roomSession: { roomCode, sessionToken } }) {
  const [state, setState] = useState(null);
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    communityRequest('/presence', token, { method: 'POST', signal: controller.signal, body: { roomCode, sessionToken } })
      .then(result => setState(result.enabled)).catch(error => { if (!controller.signal.aborted) setFailure(error.message); });
    return () => controller.abort();
  }, [roomCode, sessionToken, token]);
  async function toggle() {
    setPending(true);
    setFailure('');
    try {
      const result = await communityRequest('/presence', token, { method: 'POST', body: { roomCode, sessionToken, enabled: !state } });
      setState(result.enabled);
    } catch (error) { setFailure(error.message); }
    finally { setPending(false); }
  }
  return <div className="room-friend-invite">
    <button className="room-button" aria-pressed={!!state} disabled={state === null || pending} onClick={toggle}>
      {state ? 'Stop sharing activity' : 'Show in Friends'}</button>
    <p role="status">{failure || 'Mutual followers can see this public room and song until you disconnect.'}</p>
  </div>;
}

function InviteDialog({ invite, roomSession, onClose, isPublic }) {
  const friendsEnabled = useFeature('friends');
  const liveEnabled = useFeature('live');
  const invitesEnabled = useFeature('invites');
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }, []);

  const account = useCommunitySession();
  const token = account?.access_token;
  const me = useCommunityData(token && invitesEnabled ? '/me' : null, token);
  const handle = me.data?.profile?.handle;
  const friends = useCommunityData(handle ? '/profiles/' + encodeURIComponent(handle) + '/following' : null, token);
  const [recipient, setRecipient] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [shareNotice, setShareNotice] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);
  async function send(event) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    try {
      const receipt = await communityRequest('/room-invites?receipt=1', token, { method: 'POST', body: {
        roomCode: roomSession.roomCode, sessionToken: roomSession.sessionToken, recipient,
      } });
      setNotice(receipt?.sent === false
        ? 'You already invited @' + recipient + '. You can resend after 30 seconds.'
        : 'Invitation sent to @' + recipient + '.');
    } catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }
  const message = encodeURIComponent(`${invite.text}\n${invite.url}`);

  return (
    <dialog ref={dialogRef} className="room-share-dialog" aria-labelledby="room-share-title" onClose={onClose}>
      <div className="room-share-heading">
        <h2 id="room-share-title">Share invite</h2>
        <button type="button" onClick={onClose} aria-label="Close share invite"><X size={19} /></button>
      </div>
      {token && friendsEnabled && liveEnabled && isPublic && <ShareActivity token={token} roomSession={roomSession} />}
      {token && invitesEnabled && <form className="room-friend-invite" onSubmit={send}>
        <label htmlFor="room-invite-recipient">Invite someone you follow</label>
        <select id="room-invite-recipient" value={recipient} disabled={busy} onChange={e => { setRecipient(e.target.value); setNotice(''); }}>
          <option value="">Select a listener</option>
          {friends.data?.profiles.map(friend => <option key={friend.handle} value={friend.handle}>{friend.name}{displayHandle(friend) ? ` (${displayHandle(friend)})` : ''}</option>)}
        </select>
        <button type="submit" className="room-button" disabled={!recipient || busy}>{busy ? 'Sending…' : 'Send invite'}</button>
        <p role="status">{notice || me.error || friends.error || (friends.data && !friends.data.profiles.length ? 'Follow a listener to invite them here.' : me.data && !handle ? 'Set up your listener profile to invite friends.' : '')}</p>
      </form>}
      <div className="room-share-qr-row">
        <RoomQrCode url={invite.url} roomCode={roomSession?.roomCode}
          label={roomSession?.roomCode ? `Scan to join ${roomSession.roomCode}` : 'Scan to join this room'} />
        {roomSession?.roomCode && <>
          <span className="room-share-code" aria-label={`Room code ${roomSession.roomCode}`}>{roomSession.roomCode}</span>
          <span className="room-share-code-hint">Scan the QR, open the link, or enter this code</span>
        </>}
      </div>
      <div className="room-share-actions">
        <button type="button" className="room-button" data-tone="primary" onClick={async () => {
          setShareNotice('');
          // Android app: the native share sheet. Web/desktop:
          // navigator.share when present, else the targets below.
          if (shareWithNativeSheet({ title: 'Duet — listen together', text: invite.text, url: invite.url })) return;
          if (typeof navigator.share === 'function') {
            try { await navigator.share({ title: 'Duet — listen together', ...invite }); }
            catch (error) { if (error.name !== 'AbortError') setShareNotice('Sharing did not open — use the invite link below.'); }
          } else {
            setShareNotice('Use WhatsApp, Email, or copy the invite link below.');
          }
        }}><Share2 size={16} aria-hidden="true" />More sharing options</button>
        <a href={`https://wa.me/?text=${message}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
        <a href={`mailto:?subject=${encodeURIComponent('Join my Duet room')}&body=${message}`}>Email</a>
      </div>
      <label htmlFor="room-share-url">Invite link</label>
      <div className="room-share-link-row">
        <input id="room-share-url" type="url" readOnly value={invite.url} onFocus={(event) => event.currentTarget.select()} />
        <button type="button" className="room-button" aria-label="Copy invite link" onClick={async () => {
          try {
            await navigator.clipboard.writeText(invite.url);
            setLinkCopied(true);
            setShareNotice('Invite link copied.');
            setTimeout(() => setLinkCopied(false), 2000);
          } catch {
            setShareNotice('Copy did not work — long-press the link to copy it.');
          }
        }}>{linkCopied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          {linkCopied ? 'Copied' : 'Copy'}</button>
      </div>
      <p className="room-share-status" role="status">{shareNotice}</p>
    </dialog>
  );
}

function SessionSummary({ roomCode, duration, tracksPlayed, queueSize, syncCorrections, onStay, onLeave }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="room-share-dialog room-session-summary"
      aria-labelledby="room-session-title"
      onClose={onStay}
    >
      <header className="room-session-heading">
        <span className="room-session-icon"><Clock size={22} aria-hidden="true" /></span>
        <div>
          <h2 id="room-session-title">Session Summary</h2>
          <p>Room {roomCode}</p>
        </div>
      </header>
      <dl className="room-session-stats">
        <div className="room-session-duration">
          <dt>Duration</dt>
          <dd>{duration}</dd>
        </div>
        <div>
          <dt>Tracks played</dt>
          <dd>{tracksPlayed}</dd>
        </div>
        <div>
          <dt>Songs in queue</dt>
          <dd>{queueSize}</dd>
        </div>
        {syncCorrections != null && (
          <div className="room-session-sync">
            <dt>Sync corrections</dt>
            <dd>{syncCorrections}</dd>
          </div>
        )}
      </dl>
      <footer className="room-session-actions">
        <button className="room-button" type="button" onClick={onStay}>Stay</button>
        <button className="room-button" data-tone="danger" type="button" onClick={onLeave}>Leave Room</button>
      </footer>
    </dialog>
  );
}

function TransferHostDialog({ participant, onClose, onConfirm }) {
  const dialogRef = useRef(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }, []);

  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await onConfirm();
      onClose();
    } catch (failure) {
      setError(failure.message);
      setPending(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="room-share-dialog room-transfer-dialog"
      aria-labelledby="room-transfer-title"
      onClose={onClose}
      onCancel={(event) => { if (pending) event.preventDefault(); }}
    >
      <h2 id="room-transfer-title">Make {participant.name} host?</h2>
      <p>They’ll control room settings and playback. You’ll stay in the room as a guest.</p>
      {error && <p role="alert" className="room-transfer-error">{error}</p>}
      <div className="room-transfer-actions">
        <button type="button" className="room-button" autoFocus disabled={pending} onClick={onClose}>Cancel</button>
        <button type="button" className="room-button" data-tone="primary" disabled={pending} onClick={confirm}>
          {pending ? 'Transferring…' : 'Make host'}
        </button>
      </div>
    </dialog>
  );
}

function DjOfferDialog({ onRespond }) {
  const dialogRef = useRef(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }, []);

  const respond = async (action) => {
    if (pending) return;
    setPending(true);
    try {
      await onRespond(action);
    } finally {
      setPending(false);
    }
  };

  return (
    <dialog ref={dialogRef} className="room-share-dialog room-transfer-dialog" aria-labelledby="room-dj-offer-title"
      onCancel={(event) => {
        event.preventDefault();
        respond('decline');
      }}
    >
      <h2 id="room-dj-offer-title">You are now the DJ?</h2>
      <div className="room-transfer-actions">
        <button type="button" className="room-button min-h-12" disabled={pending} onClick={() => respond('decline')}>Not now</button>
        <button type="button" className="room-button min-h-12" data-tone="primary" disabled={pending} onClick={() => respond('accept')}>Accept</button>
      </div>
    </dialog>
  );
}

export default function RoomView({ docked = false, onBrowseDuet, onRestoreRoom, isDemo = false, onLeave, demoTrack = null, demoState = null, onDemoStateChange, appearance = getHomeTheme() }) {
  const {
    roomState,
    session,
    myParticipant,
    partnerParticipant,
    // R3: derived presence from RoomContext (server flag + recent partner
    // traffic). Falls back to the raw server flag for hand-built contexts
    // that do not provide it.
    partnerConnected: ctxPartnerConnected,
    currentTrack: realTrack,
    connectionStatus,
    roomError,
    playerError,
    audioUnlocked: realAudioUnlocked,
    syncMetrics,
    reactions,
    sendReaction,
    unreadChatCount,
    setUnreadChatCount,
    partnerTyping,
    initPlayerForSource,
    unlockAudio,
    startYouTubeFromGesture,
    sleepTimer,
    setVoiceDucking,
    voiceDuckingEnabled,
    setVoiceDuckingEnabled,
    locallySleeping,
    changeSleepTimer,
    resumeLocalPlayback,
    runClockSync,
    getPlaybackLeadMs,
    sendCommand,
    sendMicState,
    leaveRoom,
    setPlayerError,
    setRoomError,
    // Optional APIs exposed by the client-core round (volume/syncStatus/
    // getCurrentPositionMs/clearRoomError). They may be undefined until that
    // round lands — every use below falls back gracefully.
    volume: ctxVolume,
    muted: ctxMuted,
    setVolume: ctxSetVolume,
    toggleMute: ctxToggleMute,
    syncStatus: ctxSyncStatus,
    // R4: this tab's local player state — the ground truth for the Play/Pause
    // button. May be undefined with an older context value; every use below
    // falls back to the server playback state.
    playerState: ctxPlayerState,
    getCurrentPositionMs,
    getSyncedPositionMs,
    clearRoomError,
    // Round 4: full in-app player reset (what a page reload does). May be
    // undefined with an older context value — the "Reload player" button
    // only renders when it exists.
    reloadPlayer: ctxReloadPlayer,
  } = useRoom();

  // ——— Demo Mode Fallback State (only used when isDemo === true) ———
  // M9: demo state is lifted to App.jsx (demoState) so leaving/re-entering
  // the demo preserves pause state, track, queue and chat while the page is
  // open. M6: a trending card passes demoTrack, which becomes the first track.
  const [demoRole, setDemoRole] = useState(demoState?.role || 'host');
  const [demoSource, setDemoSource] = useState(demoState?.source || 'local');
  const [demoPartnerSource] = useState(demoState?.partnerSource || 'youtube');
  const [demoUnlocked, setDemoUnlocked] = useState(demoState?.unlocked ?? true);
  const [demoQueue, setDemoQueue] = useState(
    demoState?.queue ||
      (demoTrack
        ? [demoTrack, ...INITIAL_TRACKS.filter((t) => t.id !== demoTrack.id)]
        : INITIAL_TRACKS)
  );
  const [demoIdx, setDemoIdx] = useState(demoState?.idx || 0);
  const [demoPlaying, setDemoPlaying] = useState(demoState?.playing ?? true);
  const [demoTime, setDemoTime] = useState(demoState?.time ?? (demoTrack ? 0 : 102));
  const [demoTheme, setDemoTheme] = useState(demoState?.theme || 'midnight');
  const [demoStartMs] = useState(() => demoState?.startedAtMs || Date.now());
  const [demoChat, setDemoChat] = useState(demoState?.chat || []);
  const [demoReactions, setDemoReactions] = useState([]);

  // Persist demo state back to App.jsx whenever it changes (M9).
  useEffect(() => {
    if (!isDemo || typeof onDemoStateChange !== 'function') return;
    onDemoStateChange({
      role: demoRole,
      source: demoSource,
      partnerSource: demoPartnerSource,
      unlocked: demoUnlocked,
      queue: demoQueue,
      idx: demoIdx,
      playing: demoPlaying,
      time: demoTime,
      theme: demoTheme,
      startedAtMs: demoStartMs,
      chat: demoChat,
    });
  }, [isDemo, demoRole, demoSource, demoPartnerSource, demoUnlocked, demoQueue, demoIdx, demoPlaying, demoTime, demoTheme, demoStartMs, demoChat, onDemoStateChange]);

  useEffect(() => {
    if (!isDemo || !demoPlaying) return;
    const t = setInterval(() => {
      setDemoTime((p) => {
        const dur = demoQueue[demoIdx]?.durationSec || 200;
        if (p + 1 >= dur) {
          setDemoIdx((i) => (i + 1) % demoQueue.length);
          return 0;
        }
        return p + 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [isDemo, demoPlaying, demoIdx, demoQueue]);

  // ——— Shared UI State ———
  const [copied, setCopied] = useState(false);
  const [shareInvite, setShareInvite] = useState(null);
  // LiveKit active speakers (participant ids), reported by RoomVoice.
  const [speakingIds, setSpeakingIds] = useState([]);
  const handleSpeakingChange = useCallback((ids) => {
    setSpeakingIds((current) => (
      current.length === ids.length && current.every((id, index) => id === ids[index]) ? current : ids
    ));
  }, []);
  // Round 4: disables the "Reload player" button while a reload is running.
  const [reloadingPlayer, setReloadingPlayer] = useState(false);
  const [activeTab, setActiveTab] = useState(isDemo ? 'queue' : 'search');
  const defaultTabRoomRef = useRef(null);
  const [activityInView, setActivityInView] = useState(false);
  const [isMobileLayout, setIsMobileLayout] = useState(() => window.matchMedia?.(ROOM_MOBILE_MEDIA).matches ?? false);
  // Android APK only: the redesigned room. Website/Windows never match.
  const androidRoom = isAndroidApp() && !docked;
  useEffect(() => {
    if (!isMobileLayout && activeTab === 'lyrics') setActiveTab('queue');
  }, [activeTab, isMobileLayout]);
  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const update = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  const chatInView = !docked && pageVisible && activeTab === 'chat' && (!isMobileLayout || activityInView);
  const [englishOnly, setEnglishOnly] = useState(false);
  const [provider, setProvider] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [dedication, setDedication] = useState('');
  const [liveResults, setLiveResults] = useState([]);
  const [youtubeApiConfigured, setYoutubeApiConfigured] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [chatText, setChatText] = useState('');
  const [chatReplyTo, setChatReplyTo] = useState(null);
  const sleepDefaultAppliedRef = useRef(false);
  useEffect(() => {
    if (sleepDefaultAppliedRef.current || isDemo || !changeSleepTimer || sleepTimer) return;
    sleepDefaultAppliedRef.current = true;
    try {
      const saved = localStorage.getItem('duet-sleep-timer-default');
      if (saved && saved !== 'off') changeSleepTimer(saved === 'end' ? 'end' : Number(saved));
    } catch { /* no default */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changeSleepTimer]);
  const [chatMediaDraft, setChatMediaDraft] = useState(null);
  const [chatMediaBusy, setChatMediaBusy] = useState(false);
  const [chatMediaError, setChatMediaError] = useState('');
  const [chatHighlightId, setChatHighlightId] = useState(null);
  const chatFileRef = useRef(null);
  const chatKey = useRef(null); // D3: retry of the same chat draft reuses its clientMsgId
  const [showSettings, setShowSettings] = useState(false);
  const [roomAppearance, setRoomAppearance] = useState(getRoomAppearance);
  const [followHost, setFollowHost] = useState(() => readPref('duet-follow-host-mode', true));
  const guestMode = !isDemo && session?.role === 'guest';
  const activeAppearance = (guestMode && followHost ? roomState?.settings?.appearance : null)
    ?? roomAppearance ?? appearance;
  const followMode = enabled => {
    setFollowHost(enabled);
    writePref('duet-follow-host-mode', enabled);
  };
  const chooseRoomAppearance = (mode) => {
    if (guestMode) followMode(false);
    if (!isDemo && session?.role === 'host') sendCommand('room:settings', { appearance: mode });
    setRoomAppearance(mode);
    try {
      localStorage.setItem(ROOM_APPEARANCE_KEY, mode);
    } catch {
      // The setting still applies for this visit.
    }
  };
  const [glass, setGlass] = useState(getGlassAppearance);
  const toggleGlass = (enabled) => {
    setGlass(enabled);
    saveGlassAppearance(enabled);
  };
  const [showNotifications, setShowNotifications] = useState(false);
  const [respondingToJoin, setRespondingToJoin] = useState(false);
  const [chatToast, setChatToast] = useState(null);
  const [dismissedJoinIds, setDismissedJoinIds] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [showMetrics, setShowMetrics] = useState(false);
  const [showSessionSummary, setShowSessionSummary] = useState(false);
  const leavingRef = useRef(false);
  const [showSpotifyModal, setShowSpotifyModal] = useState(false);
  const chatTypingTimerRef = useRef(null);
  const chatNotificationHistoryRef = useRef(null);
  const knownParticipantIdsRef = useRef(null);
  const knownPendingJoinIdsRef = useRef(new Set());
  const toastTimerRef = useRef(null);
  const actionToastTimerRef = useRef(null);
  const armTimerRef = useRef(null);
  const seekTimerRef = useRef(null);
  const scrubSecRef = useRef(null);
  const rightPanelRef = useRef(null);
  const headerRef = useRef(null);
  useEffect(() => {
    const header = headerRef.current;
    if (!isMobileLayout || !header || typeof ResizeObserver === 'undefined') return;
    const room = header.parentElement;
    const syncHeaderHeight = () => room.style.setProperty('--room-top', `${header.offsetHeight}px`);
    syncHeaderHeight();
    const observer = new ResizeObserver(syncHeaderHeight);
    observer.observe(header);
    return () => {
      observer.disconnect();
      room.style.removeProperty('--room-top');
    };
  }, [isMobileLayout]);
  const activityHeadingRef = useRef(null);
  const playerHeadingRef = useRef(null);
  const chatMessagesRef = useRef(null);
  const followChatRef = useRef(true);
  const [toast, setToast] = useState(null);
  // Duet fullscreen for the YouTube stage: fullscreen the Duet container
  // (reactions + our controls stay), not the bare YouTube iframe.
  const videoStageRef = useRef(null);
  const [videoFullscreen, setVideoFullscreen] = useState(false);
  const [androidFullscreen, setAndroidFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () => setVideoFullscreen(
      Boolean(document.fullscreenElement) && document.fullscreenElement === videoStageRef.current,
    );
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleVideoFullscreen = async () => {
    // Android WebView has no element fullscreen (requestFullscreen
    // rejects -> the old "not available in this browser" toast in the
    // app). Use a native immersive landscape stage instead: CSS pins
    // the stage full-screen, the bridge rotates + hides system bars.
    if (androidRoom) {
      const next = !androidFullscreen;
      // R5 sequence: pre-class first (stage drops radius/aspect lock),
      // then state, then native rotate/immersive after layout settles —
      // rotating first produced the diagonal glitch / tiny letterbox.
      document.documentElement.classList.toggle('duet-fs-pre', next);
      setAndroidFullscreen(next);
      setVideoFullscreen(next);
      requestAnimationFrame(() => {
        try { window.DuetNative?.setImmersiveFullscreen?.(next); } catch { /* older APK bridge */ }
      });
      return;
    }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (videoStageRef.current?.requestFullscreen) await videoStageRef.current.requestFullscreen();
      else showToast('Fullscreen is not available in this browser');
    } catch {
      showToast('Fullscreen is not available in this browser');
    }
  };
  // Leaving the room / unmounting must not leave the phone rotated.
  useEffect(() => () => {
    try { window.DuetNative?.setImmersiveFullscreen?.(false); } catch { /* ignore */ }
  }, []);
  // N-06: local scrub position while dragging, so the slider follows the
  // drag immediately while the server seek is debounced (see handleSeek).
  const [scrubSec, setScrubSec] = useState(null);
  const [playLoading, setPlayLoading] = useState(false);
  const [armedAction, setArmedAction] = useState(null);
  const [transferTargetId, setTransferTargetId] = useState(null);
  // M3: volume falls back to local state until the context exposes it.
  const [localVolume, setLocalVolume] = useState(0.8);
  const [localMuted, setLocalMuted] = useState(false);
  const volume = ctxVolume ?? localVolume;
  const muted = ctxMuted ?? localMuted;

  const showToast = (msg, action = null) => {
    setToast(action ? { msg, ...action } : msg);
    if (actionToastTimerRef.current) clearTimeout(actionToastTimerRef.current);
    actionToastTimerRef.current = setTimeout(() => setToast(null), action ? 8000 : 2500);
  };
  const haptic = () => { if (androidRoom) { try { window.DuetNative?.hapticTap?.(); } catch { /* optional */ } } };
  const [dataSaver, setDataSaver] = useState(() => { try { return localStorage.getItem('duet-data-saver') === '1'; } catch { return false; } });
  const toggleDataSaver = (on) => { setDataSaver(on); try { localStorage.setItem('duet-data-saver', on ? '1' : '0'); } catch { /* ignore */ } };
  const [recentSongs, setRecentSongs] = useState(() => { try { const v = JSON.parse(localStorage.getItem('duet-recent-songs') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } });
  const [recentSearches, setRecentSearches] = useState(() => { try { const v = JSON.parse(localStorage.getItem('duet-recent-searches') || '[]'); return cleanRecentSearches(Array.isArray(v) ? v : []); } catch { return []; } });
  // Keep the FULL source identity, not youtubeId only: a JioSaavn/Audius/
  // upload recent must re-add as that source, not fall through to a
  // YouTube re-resolve (or fail) because only title/artist survived.
  const rememberSong = (track) => {
    if (!track?.title) return;
    const source = track.saavnId ? 'jiosaavn'
      : track.audiusId ? 'audius'
        : track.uploadId ? 'upload'
          : track.youtubeId ? 'youtube'
            : track.source || 'youtube';
    const sourceId = track.saavnId || track.audiusId || track.uploadId || track.youtubeId || track.id || null;
    const entry = {
      id: track.id || (sourceId ? `${source}-${sourceId}` : undefined),
      source,
      sourceId,
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: track.coverImage || track.artwork || null,
      coverImage: track.coverImage || track.artwork || null,
      coverGradient: track.coverGradient,
      durationSec: track.durationSec ?? null,
      // Exactly one playback id (server rejects multi-source tracks).
      youtubeId: source === 'youtube' ? track.youtubeId || undefined : undefined,
      saavnId: source === 'jiosaavn' ? track.saavnId : undefined,
      audiusId: source === 'audius' ? track.audiusId : undefined,
      uploadId: source === 'upload' ? track.uploadId : undefined,
      sourceAttribution: track.sourceAttribution,
      attributionUrl: track.attributionUrl,
    };
    const keyOf = (t) => `${t.source || ''}:${t.sourceId || t.saavnId || t.audiusId || t.uploadId || t.youtubeId || t.id || `${t.title}|${t.artist}`}`;
    setRecentSongs((prev) => {
      const next = [entry, ...prev.filter((t) => keyOf(t) !== keyOf(entry))].slice(0, 8);
      try { localStorage.setItem('duet-recent-songs', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  // Only submitted (Enter) or selected (song added from results)
  // searches are saved — never partial typing. Prefix junk already
  // stored by older builds is cleaned on load.
  const rememberSearch = (query) => {
    setRecentSearches((prev) => {
      const next = addRecentSearch(prev, query);
      try { localStorage.setItem('duet-recent-searches', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const forgetSearch = (query) => {
    setRecentSearches((prev) => {
      const next = prev.filter((q) => q !== query);
      try { localStorage.setItem('duet-recent-searches', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const clearSearches = () => {
    setRecentSearches([]);
    try { localStorage.setItem('duet-recent-searches', '[]'); } catch { /* ignore */ }
  };
  const applyVolume = (v) => {
    if (typeof ctxSetVolume === 'function') ctxSetVolume(v);
    else setLocalVolume(v);
    if (v > 0) setLocalMuted(false);
  };
  const audioFocusStateRef = useRef(createAudioFocusState());
  const toggleMuteRaw = () => {
    if (typeof ctxToggleMute === 'function') ctxToggleMute();
    else setLocalMuted((m) => !m);
  };
  // User taps: their mute choice is theirs — an interruption-resume
  // must never override it (see utils/audioFocus.js).
  const applyToggleMute = () => {
    noteUserMuteToggle(audioFocusStateRef.current);
    toggleMuteRaw();
  };
  // N-24: tap once to arm, tap again to confirm a destructive action.
  const armOrRun = (action, run) => {
    if (armedAction === action) {
      if (armTimerRef.current) clearTimeout(armTimerRef.current);
      setArmedAction(null);
      run();
      return;
    }
    setArmedAction(action);
    if (armTimerRef.current) clearTimeout(armTimerRef.current);
    armTimerRef.current = setTimeout(() => setArmedAction(null), 4000);
  };

  const ytContainerRef = useRef(null);

  // Derived active values
  const roomCode = isDemo ? 'DEMO-K7' : roomState?.roomCode || '------';
  useEffect(() => {
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [roomCode]);
  const isHost = isDemo ? demoRole === 'host' : session?.role === 'host';
  const roomConnected = isDemo || connectionStatus === 'connected';
  useEffect(() => {
    if (isDemo || !roomConnected) return;
    let active = true;
    const unsubscribe = onAccountProfileSaved(async (accountId) => {
      if (!accountId) return;
      const accountToken = await accountSessionToken(accountId);
      if (active && accountToken) await sendCommand('participant:update', { accountToken }).catch(() => {});
    }, { includeCurrentTab: false });
    return () => { active = false; unsubscribe(); };
  }, [isDemo, roomConnected, sendCommand]);
  const stage = isDemo ? null : roomState?.karaoke;
  const hasRoomControl = isHost || (!stage && !isDemo && Boolean(roomState?.settings?.allowGuestControl));
  const djId = isDemo || stage ? null : roomState?.currentDjId;
  const isDj = Boolean(djId && djId === session?.participantId);
  // Bug 6 DJ model, mirroring the server: while a DJ is active, playback
  // and queue control are the DJ's alone; the host keeps admin (settings,
  // approvals, end room, take back DJ). No DJ: host / guest-full-control.
  const canControlPlayback = roomConnected && (djId ? isDj : hasRoomControl);
  const canControlQueue = canControlPlayback;
  const showTransport = isDemo || hasRoomControl || isDj;
  const canAddTracks = isDemo || (roomConnected && (isDj || (!djId && hasRoomControl) || Boolean(roomState?.settings?.allowGuestQueue)));
  const showSaavnSearch = !isDemo && roomState?.saavnAvailable !== false &&
    (saavnSearchEnabled || (isHost && roomState?.saavnAvailable === true));
  const searchSource = isDemo ? 'YouTube' : provider === 'JioSaavn' && !showSaavnSearch ? 'All' : provider;
  const saavnSearch = searchSource === 'JioSaavn';
  const mySource = isDemo ? demoSource : roomPlaybackSource(realTrack, myParticipant?.source);
  const audioUnlocked = isDemo ? demoUnlocked : realAudioUnlocked;
  const currentTrack = isDemo ? demoQueue[demoIdx] || demoQueue[0] : realTrack;
  const hasVideo = !isDemo && mySource === 'youtube' && Boolean(currentTrack);
  const spotifyAuth = getStoredSpotifyAuth();
  const spotifyAvailable = isDemo || canUseSpotify(spotifyAuth);
  const usesSpotify = mySource === 'spotify' || mySource === 'audio';
  const queue = isDemo
    ? demoQueue.map((t, i) => ({ queueItemId: `demo-${i}`, track: t, addedByName: 'Demo' }))
    : roomState?.queue || [];
  useEffect(() => {
    if (!isDemo && (!roomState || roomCode === '------')) return;
    if (defaultTabRoomRef.current === roomCode) return;
    defaultTabRoomRef.current = roomCode;
    setActiveTab(queue.length === 0 ? 'search' : 'queue');
  }, [isDemo, roomState, roomCode, queue.length]);
  const canPlay = canControlPlayback && Boolean(currentTrack);
  const canStep = canControlPlayback && Boolean(currentTrack) && queue.length > 1;
  const skipVote = roomState?.skipVote;
  const skipVoters = skipVote?.voterIds.map((id) => roomState.participants.find((member) => member.id === id)).filter(Boolean) ?? [];
  const voiceEnabled = useFeature('voice');
  const djOffer = !isDemo && session && roomState?.djOffer?.targetId === session.participantId ? roomState.djOffer : null;
  const currentQueueItemId = isDemo
    ? `demo-${demoIdx}`
    : roomState?.currentQueueItemId;

  const currentQueueIndex = queue.findIndex((item) => item.queueItemId === currentQueueItemId);
  // Batch B: no wrap — at the last song playback stops at the queue
  // boundary (stopAtEnd), so the first song is not "next up".
  const nextUp = !isDemo && currentQueueIndex !== -1 && currentQueueIndex < queue.length - 1
    ? queue[currentQueueIndex + 1].queueItemId
    : null;
  const canArrangeQueue = canControlQueue;

  // v0.3.7 local features: artwork tint, drag-reorder, streak + stats.
  const [artTintEnabled, setArtTintEnabled] = useState(() => readPref(ART_TINT_KEY, true));
  const [artTint, setArtTint] = useState(PLUM_TINT);
  const [dragIndex, setDragIndex] = useState(null);
  const [dropIndex, setDropIndex] = useState(null);
  const [togetherStreak, setTogetherStreak] = useState(null);
  const countedTrackRef = useRef(null);
  useEffect(() => {
    if (!artTintEnabled) return undefined;
    let active = true;
    extractArtworkTint(currentTrack?.coverImage ? coverArt(currentTrack.coverImage, 240) : null)
      .then((tint) => { if (active) setArtTint(tint); });
    return () => { active = false; };
  }, [artTintEnabled, currentTrack?.coverImage]);
  useEffect(() => {
    if (isDemo || !currentTrack || !currentQueueItemId) return;
    if (countedTrackRef.current === currentQueueItemId) return;
    countedTrackRef.current = currentQueueItemId;
    recordSongPlayed(currentTrack);
  }, [isDemo, currentTrack, currentQueueItemId]);
  const dropQueueItem = (fromIndex, toIndex) => {
    if (fromIndex === null || toIndex === null || fromIndex === toIndex) return;
    if (toIndex === currentQueueIndex || fromIndex === currentQueueIndex) return;
    if (isDemo) {
      setDemoQueue((items) => {
        const next = [...items];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return next;
      });
      setDemoIdx((idx) => (idx === fromIndex ? toIndex
        : fromIndex < idx && toIndex >= idx ? idx - 1
        : fromIndex > idx && toIndex <= idx ? idx + 1 : idx));
    } else if (canArrangeQueue) {
      sendCommand('queue:reorder', { fromIndex, toIndex });
    }
  };

  // R4: the Play/Pause icon follows the LOCAL player, not the server's
  // playback flag, which lagged in the live test (guest showed "Paused"
  // while playing). 'buffering' counts as playing — the video is on its way
  // and Pause is the honest action. With no live local state yet
  // (idle / ready / context without playerState), fall back to the server.
  const serverPlaying = !isDemo && roomState?.playback?.playbackState === 'playing';
  const nativeAppleStart = hasVideo && usesAppleMobilePlayback() && !audioUnlocked;
  const isPlaying = isDemo
    ? demoPlaying
    : ctxPlayerState === 'playing' || ctxPlayerState === 'buffering'
      ? true
      : ctxPlayerState === 'paused' || ctxPlayerState === 'ended' || ctxPlayerState === 'error'
        ? false
        : serverPlaying;
  // R5 + flicker: prefer the server playback duration (set atomically with
  // the track on every change) over the track's stored durationSec — the
  // UI's currentTrack still points at the PREVIOUS track until queue:updated
  // lands, so durationSec flashed the old track's length after each switch.
  useEffect(() => {
    if (isDemo || !isPlaying) return undefined;
    const timer = setInterval(() => addListeningSeconds(15), 15000);
    return () => clearInterval(timer);
  }, [isDemo, isPlaying]);
  const durationKnown = roomState?.playback?.durationMs > 0 || currentTrack?.durationSec > 0;
  const durationSec = resolveNowPlayingDurationSec({
    trackDurationSec: currentTrack?.durationSec,
    playbackDurationMs: roomState?.playback?.durationMs,
  });
  const currentSec = isDemo
    ? demoTime
    : Math.round((syncMetrics.reportedPositionMs || 0) / 1000);
  const keepVideoPoster = currentSec === 0 && !isPlaying && !serverPlaying && !playerError;
  // N-06: while scrubbing, show the dragged position instead of the
  // server-reported one so the slider does not snap back mid-drag.
  const displaySec = scrubSec ?? currentSec;
  // M4: the room theme comes from roomState.settings.theme (server truth),
  // so it survives a refresh instead of reverting to the dark default.
  const theme = isDemo ? demoTheme : roomState?.settings?.theme || 'midnight';
  // Same theme in the room until changed: the theme confirmed in
  // Settings/sidebar is saved, and the host applies it to their room
  // once per room. Changing it in the room saves the new choice.
  const appliedSavedThemeFor = useRef(null);
  useEffect(() => {
    if (isDemo || !isHost || !roomConnected || !roomCode) return;
    if (appliedSavedThemeFor.current === roomCode) return;
    let saved = null;
    try { saved = localStorage.getItem('duet_lobby_backdrop'); } catch { /* ignore */ }
    if (!saved || !THEME_CONFIG[saved]) return;
    appliedSavedThemeFor.current = roomCode;
    if (saved !== theme) sendCommand('room:settings', { theme: saved });
  }, [isDemo, isHost, roomConnected, roomCode, theme, sendCommand]);
  // R3: presence shown for the partner. Prefer the derived value from the
  // context (live socket state + recent partner traffic); the raw server
  // flag is only a fallback for contexts that do not provide it.
  const partnerConnected = ctxPartnerConnected ?? partnerParticipant?.connected ?? false;
  const partnerName = partnerParticipant?.name || null;
  useEffect(() => {
    if (isDemo || !partnerName || !partnerConnected) return;
    setTogetherStreak(recordTogetherDay(`partner:${partnerName.trim().toLowerCase()}`, partnerName));
  }, [isDemo, partnerName, partnerConnected]);

  // Initialize real player adapter when source or room changes
  useEffect(() => {
    if (isDemo || !roomState) return;
    initPlayerForSource(mySource, ytContainerRef.current);
  }, [isDemo, mySource, hasVideo, Boolean(roomState), initPlayerForSource]);

  // Clear unread chat count when opening chat tab
  useEffect(() => {
    if (chatInView && unreadChatCount > 0) setUnreadChatCount(0);
  }, [chatInView, unreadChatCount, setUnreadChatCount]);

  useEffect(() => {
    if (chatInView) setChatToast((toast) => toast?.type === 'chat' ? null : toast);
  }, [chatInView]);

  useEffect(() => {
    if (isDemo || !session?.participantId || !roomState?.roomCode) return;

    const messages = roomState.chat || [];
    const previous = chatNotificationHistoryRef.current;
    const sameRoom = previous?.roomCode === roomState.roomCode;
    const known = sameRoom ? previous.ids : new Set();
    const received = [];
    for (const message of messages) {
      if (known.has(message.id)) continue;
      known.add(message.id);
      if (message.senderId !== session.participantId) received.push({ type: 'chat', createdAt: message.createdAt || new Date().toISOString(), ...message });
    }
    chatNotificationHistoryRef.current = {
      roomCode: roomState.roomCode,
      ids: new Set(messages.map((message) => message.id)),
    };

    if (received.length === 0) return;
    setNotifications((current) => [...received.slice().reverse(), ...current].slice(0, 15));
    if (sameRoom && !chatInView) {
      const latest = received.at(-1);
      void notifyDesktop(latest.senderName || 'Someone', latest.text || 'Open Duet to reply', {
        type: 'chat', avatar: latest.senderAvatar,
        context: `Room ${roomState.roomCode}`, roomCode: roomState.roomCode, route: `/room/${roomState.roomCode}`,
      });
      if (isAndroidApp() && (document.hidden || !chatInView)) {
        postAndroidNotification('chat', {
          senderName: latest.senderName, text: latest.text, avatar: latest.senderAvatar,
          roomCode: roomState.roomCode, messageId: latest.id,
          songTitle: currentTrack?.title ? `${currentTrack.title} playing` : '',
        });
      }
      setChatToast(latest);
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setChatToast(null), 5000);
    }
  }, [isDemo, roomState?.roomCode, roomState?.chat, session?.participantId, chatInView, currentTrack?.title]);

  // Notify when a partner joins or requests to join
  useEffect(() => {
    if (isDemo || !roomState) return;

    // 1. Pending join requests (when requireApproval is enabled) — rendered in their own priority slot so chat never overwrites them.
    const pending = roomState.pendingJoins || [];
    for (const req of pending) {
      if (!knownPendingJoinIdsRef.current.has(req.id)) {
        knownPendingJoinIdsRef.current.add(req.id);
        void notifyDesktop(req.name || 'Someone', 'Wants to join your room — open Duet to accept or decline', {
          type: 'join_request', avatar: req.avatar,
          context: `Room ${roomState.roomCode}`, roomCode: roomState.roomCode, route: `/room/${roomState.roomCode}`,
        });
        if (isAndroidApp()) {
          postAndroidNotification('join', {
            name: req.name, avatar: req.avatar, requestId: req.id,
            roomCode: roomState.roomCode,
            listening: (roomState.participants || []).filter((person) => person.connected !== false).length,
          });
        }
      }
    }

    // 2. Partner joined directly
    const currentIds = new Set((roomState.participants || []).map((p) => p.id));
    if (knownParticipantIdsRef.current === null) {
      knownParticipantIdsRef.current = currentIds;
      return;
    }
    for (const p of roomState.participants || []) {
      if (!knownParticipantIdsRef.current.has(p.id) && p.id !== session?.participantId) {
        const note = {
          id: `join_${p.id}_${Date.now()}`,
          type: 'joined',
          createdAt: new Date().toISOString(),
          senderName: p.name,
          text: `${p.name} joined the room`,
        };
        setNotifications((prev) => [note, ...prev].slice(0, 15));
        void notifyDesktop(p.name || 'Someone', 'Joined your room', {
          type: 'join', avatar: p.avatar,
          context: `Room ${roomState.roomCode}`, roomCode: roomState.roomCode, route: `/room/${roomState.roomCode}`,
        });
        setChatToast(note);
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => setChatToast(null), 5000);
      }
    }
    knownParticipantIdsRef.current = currentIds;
  }, [isDemo, roomState, session?.participantId]);

  // A resolved join request must not stay actionable in the shade.
  const pendingJoinIdsRef = useRef(new Set());
  useEffect(() => {
    if (!isAndroidApp()) return;
    const current = new Set((roomState?.pendingJoins || []).map((req) => req.id));
    for (const id of pendingJoinIdsRef.current) {
      if (!current.has(id)) cancelAndroidNotification(notificationId(`join:${id}`));
    }
    pendingJoinIdsRef.current = current;
  }, [roomState?.pendingJoins]);

  // Karaoke turn: mic passed to me (stage order head changed to me).
  const karaokeTurnRef = useRef(null);
  useEffect(() => {
    if (isDemo || !isAndroidApp() || !stage?.order?.length || !session?.participantId) return;
    const head = stage.order[0];
    const previous = karaokeTurnRef.current;
    karaokeTurnRef.current = head;
    if (head === session.participantId && previous && previous !== head) {
      const from = roomState?.participants?.find((person) => person.id === previous);
      postAndroidNotification('karaoke', {
        roomCode: roomState?.roomCode, fromName: from?.name, avatar: from?.avatar,
        turnId: `${stage.sessionId}:${Date.now()}`,
      });
    }
  }, [isDemo, stage?.order, stage?.sessionId, session?.participantId, roomState?.roomCode, roomState?.participants]);

  // Close notification popover on outside click
  useEffect(() => {
    if (!showNotifications) return;
    const onDown = (e) => {
      if (!e.target.closest('[data-notifications-menu]')) setShowNotifications(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showNotifications]);

  // Windows titlebar bell: open the room notifications panel in place.
  // It must never route to the Lobby while a room is open.
  useEffect(() => {
    const open = () => { setShowNotifications(true); setShowSettings(false); setShowMetrics(false); };
    document.addEventListener('duet:open-room-notifications', open);
    return () => document.removeEventListener('duet:open-room-notifications', open);
  }, []);

  useEffect(() => {
    if (!showSettings) return;
    const onDown = (event) => {
      if (!event.target.closest('.room-settings, [aria-label="Room settings"], [aria-label="Room menu"]')) setShowSettings(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showSettings]);

  useEffect(() => {
    const media = window.matchMedia?.(ROOM_MOBILE_MEDIA);
    if (!media) return;
    const updateLayout = (event) => setIsMobileLayout(event.matches);
    media.addEventListener?.('change', updateLayout);
    return () => media.removeEventListener?.('change', updateLayout);
  }, []);

  useEffect(() => {
    if (!rightPanelRef.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      // Only scrolling AWAY from the activity panel may flip back to
      // Listen. Scrolling down within Listen (or the programmatic
      // scroll-to-top on tapping Listen) must never flip INTO the
      // activity tab — tab changes are explicit taps (navigateRoom
      // sets activityInView), otherwise Listen scroll hijacked the tab.
      ([entry]) => { if (!entry.isIntersecting) setActivityInView(false); },
      { rootMargin: '0px 0px -60% 0px' }
    );
    observer.observe(rightPanelRef.current);
    return () => observer.disconnect();
  }, []);

  const chatMessages = isDemo ? demoChat : roomState?.chat;
  const latestChatId = chatMessages?.at(-1)?.id;
  useEffect(() => {
    const messages = chatMessagesRef.current;
    if (chatInView && messages && followChatRef.current) messages.scrollTop = messages.scrollHeight;
  }, [chatInView, latestChatId, partnerTyping]);

  const navigateRoom = (destination) => {
    haptic();
    if (destination !== 'player') setActiveTab(destination);
    if (isMobileLayout || androidRoom) {
      setActivityInView(destination !== 'player');
      setShowSettings(false);
      setShowMetrics(false);
      setShowNotifications(false);
    }
    if (destination === 'chat') followChatRef.current = true;
    if (destination === 'lobby') setChatToast((toast) => toast?.type === 'join_request' ? null : toast);
    requestAnimationFrame(() => {
      const heading = destination === 'player' ? playerHeadingRef.current : activityHeadingRef.current;
      if (isMobileLayout) heading?.focus({ preventScroll: true });
      if (destination === 'player') {
        window.scrollTo({ top: 0, behavior: 'instant' });
      } else {
        rightPanelRef.current?.scrollIntoView?.({ block: isMobileLayout ? 'start' : 'nearest', behavior: 'instant' });
      }
    });
  };

  const openChatFromNotification = () => {
    navigateRoom('chat');
    setUnreadChatCount(0);
    setChatToast(null);
    setShowNotifications(false);
  };

  // Query independent catalogs in parallel. A failed provider must not hide other matches.
  useEffect(() => {
    const q = searchQuery.trim();
    setLiveResults([]);
    setSearchError('');
    if (activeTab !== 'search' || (q.length < 2 && !(saavnSearch && englishOnly && !q))) {
      setIsSearching(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setIsSearching(true);
    const timer = setTimeout(async () => {
      const link = /^(?:https?:|(?:www\.)?youtu(?:be\.com|\.be)\/)/i.test(q);
      const sources = searchSource !== 'All' ? [searchSource]
        : link ? ['YouTube'] : ['YouTube', ...(showSaavnSearch ? ['JioSaavn'] : []), 'Audius'];
      async function find(source) {
        if (isDemo) return searchRealSongs(q, 8);
        if (source === 'Audius') return searchAudius(q, signal);
        if (source === 'JioSaavn') return saavn.search(q, signal, saavnSearch && englishOnly);
        try {
          const data = await searchMusicBackend(q, AbortSignal.any([signal, AbortSignal.timeout(8000)]));
          if (!signal.aborted) setYoutubeApiConfigured(data.youtubeConfigured !== false);
          if (data.error && !data.items?.length) throw new Error(data.error);
          return data.items || [];
        } catch (error) {
          if (signal.aborted || searchSource === 'All') throw error;
          return searchRealSongs(q, 8);
        }
      }
      // Keep already visible rows stable while slower catalogs arrive.
      const results = await Promise.allSettled(sources.map(async source => {
        const tracks = await find(source);
        if (!signal.aborted) setLiveResults(rows => [...rows, ...tracks.slice(0, 3)]);
        return tracks.slice(3);
      }));
      if (signal.aborted) return;
      const failed = sources.filter((_, i) => results[i].status === 'rejected');
      setLiveResults(rows => [...rows, ...mixResults(results.map(r => r.value || []))]);
      if (failed.length) setSearchError('Search unavailable on ' + failed.join(', ') + '.');
      setIsSearching(false);
    }, searchSource === 'All' ? 500 : 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [activeTab, searchQuery, isDemo, searchSource, saavnSearch, showSaavnSearch, englishOnly]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (searchSource === 'Audius' || searchSource === 'JioSaavn') return liveResults;
    if (!q) return SEARCH_CATALOG;
    if (isSearching || liveResults.length > 0) return liveResults;
    return SEARCH_CATALOG.filter(t => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q));
  }, [searchQuery, liveResults, searchSource, isSearching]);

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(roomCode).catch(() => {});
    setCopied(true);
    showToast('Room code copied');
    setTimeout(() => setCopied(false), 1800);
  };

  const handleShareInvite = async () => {
    // Always the public website origin — never localhost (Android
    // WebView / desktop / local dev), so QR + share links just work.
    const url = `${getPublicOrigin()}/room/${roomCode}`;
    const track = currentTrack?.title
      ? ` We’re listening to “${currentTrack.title}”${currentTrack.artist ? ` by ${currentTrack.artist}` : ''}.`
      : '';
    const text = `Join my Duet room (code ${roomCode}).${track}`;

    setShareInvite({ text, url });
  };

  const handleLeaveClick = async () => {
    setShowSessionSummary(true);
  };

  // 1.0.34 phone back on Listen: confirm leaving, same as the leave
  // button (session summary), never a silent exit.
  useEffect(() => {
    const onExitConfirm = () => { if (!docked) setShowSessionSummary(true); };
    window.addEventListener('duet:room-exit-confirm', onExitConfirm);
    return () => window.removeEventListener('duet:room-exit-confirm', onExitConfirm);
  }, [docked]);

  const confirmLeave = async () => {
    // Idempotent: the session-summary button and the tray duet-end-room
    // event can both fire; only the first ends the room.
    if (leavingRef.current) return;
    leavingRef.current = true;
    // Clear every overlay first so no session summary / invite / menu can
    // stick over the Lobby after navigation.
    setShowSessionSummary(false);
    setShareInvite(null);
    setShowNotifications(false);
    setShowMetrics(false);
    setShowSpotifyModal(false);
    setChatToast(null);
    if (!isDemo) {
      try {
        localStorage.removeItem('duet-now-playing');
        localStorage.removeItem('duet-last-room');
        localStorage.removeItem('duet_last_room');
      } catch { /* storage unavailable */ }
    }
    // Navigate to the Lobby immediately, without waiting for the
    // room:leave ack: awaiting it first let resetRoom() clear roomState
    // while the URL was still /room/<code>, which rendered the landing
    // page and looked stuck there (for up to the 5s ack timeout, or
    // forever if leaving threw). The leave still completes in the
    // background; App hides this room view as soon as onLeave runs.
    const leaving = isDemo ? null : leaveRoom().catch(() => {});
    onLeave?.();
    await leaving;
  };

  const handleSourceSwitch = async (nextSource) => {
    if (!roomConnected) return;
    if (isDemo) {
      setDemoSource(nextSource);
      return;
    }
    if (nextSource === 'spotify' && !spotifyAvailable) {
      setShowSpotifyModal(true);
      return;
    }
    await sendCommand('participant:update', { source: nextSource });
  };

  const handlePlayPause = async () => { haptic();
    if (locallySleeping) return resumeLocalPlayback();
    if (!canPlay) return;
    if (isDemo) {
      setDemoPlaying((p) => !p);
      return;
    }
    // Bug 8: toggle from the ROOM state, anchored at the room position —
    // never the local player's. A stalled local tab used to send Play with
    // its old position and rewind everyone. If the room is playing but
    // this tab is not, the tap rejoins the room instead of re-playing it.
    if (serverPlaying && !isPlaying) {
      showToast('Rejoining the room position…');
      await runClockSync();
      return;
    }
    setPlayLoading(true);
    try {
      const posMs = Math.round(syncMetrics.expectedPositionMs ?? currentSec * 1000);
      // Keep the immediate YouTube call inside the mobile Play tap.
      const cancelLocalStart = isMobileLayout && hasVideo && !serverPlaying && connectionStatus === 'connected'
        ? startYouTubeFromGesture?.(posMs)
        : null;
      const command = serverPlaying
        ? sendCommand('player:pause', { positionMs: posMs })
        : sendCommand('player:play', { positionMs: posMs, scheduleLeadMs: getPlaybackLeadMs?.() ?? 0 })
          .then((result) => {
            if (!result?.ok || result.skipped === 'stale_version') cancelLocalStart?.();
          }, () => cancelLocalStart?.());
      // R1/R4: the command ack can take up to 60s on a flaky socket —
      // never let the button spin on "Loading…" that long.
      await Promise.race([command, new Promise((resolve) => setTimeout(resolve, 3000))]);
    } finally {
      setPlayLoading(false);
    }
  };

  // R4: the loading state must clear as soon as playback actually starts —
  // not when the (possibly 60s) command ack eventually returns.
  useEffect(() => {
    if (isPlaying && (isDemo || serverPlaying)) setPlayLoading(false);
  }, [isPlaying, isDemo, serverPlaying]);

  // m2: Resync with a brief confirmation.
  const handleResync = async () => {
    if (isDemo) {
      setDemoTime(currentSec);
    } else {
      await runClockSync();
    }
    showToast('Resynced — clocks re-measured');
  };
  // Reconnect UI only after a REAL disconnect that followed a
  // successful connect. First join starts disconnected, so the old
  // logic showed "Reconnecting…"/"Reconnected" on every first join.
  const everConnectedRef = useRef(false);
  const disconnectedAfterConnectRef = useRef(false);
  const [showReconnectBanner, setShowReconnectBanner] = useState(false);
  useEffect(() => {
    if (isDemo) return;
    if (!roomConnected) {
      if (everConnectedRef.current) {
        disconnectedAfterConnectRef.current = true;
        setShowReconnectBanner(true);
      }
      return;
    }
    everConnectedRef.current = true;
    setShowReconnectBanner(false);
    if (disconnectedAfterConnectRef.current) {
      disconnectedAfterConnectRef.current = false;
      void runClockSync?.().catch?.(() => {});
      showToast('Reconnected — playback resynced');
    }
  }, [roomConnected, isDemo]);

  // Bug 19: removing the PLAYING song needs a confirming second tap and
  // says what happens next (next song starts, same play/pause state; the
  // last song stops playback). Other removals are one tap with Undo.
  const handleRemoveTrack = (queueItemId) => {
    const item = queue.find((entry) => entry.queueItemId === queueItemId);
    if (!item || !canControlQueue) return;
    const wasCurrent = queueItemId === currentQueueItemId;
    const resumeMs = Math.max(0, Math.round(syncMetrics.expectedPositionMs ?? currentSec * 1000));
    const wasPlaying = serverPlaying;
    const remove = async () => {
      const res = await sendCommand('queue:remove', { queueItemId });
      if (!res?.ok) return;
      showToast(wasCurrent ? 'Removed the playing song' : 'Removed from queue', {
        label: 'Undo',
        run: async () => {
          const addRes = await sendCommand('queue:add', { track: item.track });
          const addedId = addRes?.addedItem?.queueItemId
            || addRes?.state?.queue?.find((entry) => entry.track?.id === item.track.id)?.queueItemId;
          if (wasCurrent && addedId) {
            await sendCommand('queue:select', { queueItemId: addedId, positionMs: resumeMs, autoplay: wasPlaying });
          }
          showToast(addRes?.ok ? 'Song restored' : 'Could not restore the song');
        },
      });
    };
    if (wasCurrent) {
      const next = queue[currentQueueIndex + 1] || queue[currentQueueIndex - 1];
      armOrRun(`remove-current:${queueItemId}`, remove);
      if (armedAction !== `remove-current:${queueItemId}`) {
        showToast(next
          ? `Tap remove again — “${next.track.title}” will ${wasPlaying ? 'play' : 'be cued'} next`
          : 'Tap remove again — playback will stop');
      }
    } else {
      void remove();
    }
  };

  // N-06: scrubber drag is debounced — the slider follows the drag
  // immediately (scrubSec), but player:seek is only sent 250ms after the
  // last movement (or immediately on release), so a drag does not spam
  // the server with a seek per input event.
  const flushSeek = useCallback(async () => {
    if (seekTimerRef.current) {
      clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
    }
    const sec = scrubSecRef.current;
    if (sec == null) return;
    scrubSecRef.current = null;
    setScrubSec(null);
    await sendCommand('player:seek', { positionMs: sec * 1000 });
  }, [sendCommand]);

  const handleSeek = async (e) => {
    if (!canControlPlayback) return;
    const sec = Number(e.target.value);
    if (isDemo) {
      setDemoTime(sec);
      return;
    }
    // Show the dragged position at once; send the seek once the user
    // stops moving the scrubber for 250ms.
    scrubSecRef.current = sec;
    setScrubSec(sec);
    if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    seekTimerRef.current = setTimeout(() => {
      seekTimerRef.current = null;
      flushSeek();
    }, 250);
  };

  // Clear any pending debounced seek when the room view unmounts.
  useEffect(
    () => () => {
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    },
    []
  );

  const handleStep = async (dir) => {
    if (!canStep) return;
    if (isDemo) {
      setDemoIdx((i) => (i + dir + demoQueue.length) % demoQueue.length);
      setDemoTime(0);
      return;
    }
    // E-25: immediately snap progress display to 00:00 when clicking Next/Prev
    setScrubSec(0);
    scrubSecRef.current = 0;
    const res = await sendCommand(dir > 0 ? 'player:next' : 'player:previous', {});
    // Batch B: clear the optimistic 0 when no new track takes over —
    // a failed step, or Next on the last song (stopAtEnd keeps the same
    // trackVersion, so the track-change effect never fires) left the
    // progress stuck at 0:00 even after pressing Play again.
    if (!res?.ok || res.skipped ||
        res.state?.playback?.trackVersion === roomState?.playback?.trackVersion) {
      setScrubSec(null);
      scrubSecRef.current = null;
    }
  };

  // Media keys + desktop mini-player bridge + last-room memory.
  const transportRef = useRef({});
  transportRef.current = { handlePlayPause, handleStep, isPlaying, serverPlaying: isDemo ? isPlaying : serverPlaying, hasTrack: Boolean(currentTrack), muted, toggleMute: toggleMuteRaw };
  // PiP bridge: heartbeat while a track is loaded, playing OR paused, so
  // pause / next-while-paused update the mini player instead of leaving a
  // stale title/icon (the old effect removed the entry on pause and the
  // PiP kept rendering the last state). Removal happens only when the
  // track/room goes away (below + unmount), which hides the PiP.
  const pipToggleReason = canPlay ? '' : (djId && !isDj
    ? 'Only the DJ can play or pause'
    : 'Only the host can play or pause — guest control is off');
  const pipNextReason = canStep ? '' : (queue.length <= 1
    ? 'No next song in the queue'
    : (djId && !isDj
      ? 'Only the DJ can skip songs'
      : 'Only the host can skip songs — guest control is off'));
  useEffect(() => {
    if (!currentTrack) {
      try { localStorage.removeItem('duet-now-playing'); } catch { }
      return undefined;
    }
    const writeNowPlaying = () => {
      try {
        localStorage.setItem('duet-now-playing', JSON.stringify({
          title: currentTrack.title, artist: currentTrack.artist,
          cover: currentTrack.coverImage ? coverArt(currentTrack.coverImage, 240) : '',
          playing: isPlaying, roomCode, at: Date.now(),
          canToggle: canPlay, toggleReason: pipToggleReason,
          canNext: canStep, nextReason: pipNextReason,
        }));
      } catch { /* storage unavailable */ }
    };
    writeNowPlaying();
    const heartbeat = setInterval(writeNowPlaying, 5000);
    return () => clearInterval(heartbeat);
  }, [currentTrack?.id, currentTrack?.title, currentTrack?.artist, currentTrack?.coverImage, isPlaying, roomCode, canPlay, canStep, pipToggleReason, pipNextReason]);
  useEffect(() => () => {
    try { localStorage.removeItem('duet-now-playing'); } catch { }
  }, []);
  useEffect(() => {
    if (!currentTrack) return undefined;
    try {
      if (!isDemo && roomCode && roomCode !== '------') {
        localStorage.setItem('duet-last-room', JSON.stringify({ code: roomCode, at: Date.now() }));
        // Continue listening: remember this real room (name, current
        // song, who is here) for a fast rejoin from home/lobby. This
        // list survives leaving, unlike the last-room banner keys.
        recordRecentRoom({
          code: roomCode,
          name: roomState?.roomName,
          trackTitle: currentTrack.title,
          trackArtist: currentTrack.artist,
          coverImage: currentTrack.coverImage,
          people: (roomState?.participants ?? []).filter((person) => person.connected).map((person) => person.name),
        });
      }
    } catch { /* storage unavailable */ }
    // Media keys / MediaSession have ONE owner: RoomContext via
    // backgroundAudio (DJ + guest-control rules, seek, position, and
    // clearing on leave). This view used to install a second set of
    // handlers/metadata that overwrote them with different rules.
    return undefined;
  }, [currentTrack?.id, currentTrack?.title, isPlaying, roomCode, isDemo]);
  // Arm the audio self-steal guard on every play start / track change.
  useEffect(() => {
    if (isPlaying && currentTrack) notePlaybackStarted(audioFocusStateRef.current);
    else notePlaybackStopped(audioFocusStateRef.current);
  }, [isPlaying, currentTrack?.id]);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.DuetNative) return undefined;
    import('../services/nativePlatform.js')
      .then(({ syncNativeMediaNotification, syncNativePipSourceRect }) => {
        syncNativeMediaNotification({
          title: currentTrack?.title,
          artist: currentTrack?.artist,
          // PiP/auto-PiP eligibility follows the ROOM playing state:
          // the local player pauses when backgrounded, and syncing that
          // pause disarmed auto-PiP before Home/app-switch could enter.
          isPlaying: Boolean(currentTrack && (isPlaying || serverPlaying)),
          hasMic: Boolean(myParticipant?.micOn),
          canControl: Boolean(canPlay),
          canStep: Boolean(canStep),
          hasVideo: Boolean(hasVideo),
          artwork: currentTrack?.coverImage ? coverArt(currentTrack.coverImage, 240) : '',
          roomCode: isDemo ? '' : roomCode,
          hostName: roomState?.participants?.find((person) => person.role === 'host')?.name || '',
          positionMs: Math.round((currentSec || 0) * 1000),
          durationMs: Math.round((durationSec || 0) * 1000),
        });
        if (currentTrack && isPlaying) {
          import('../services/nativePlatform.js')
            .then(({ requestNotificationPermissionOnce }) => requestNotificationPermissionOnce())
            .catch(() => {});
        }
        // PiP morphs from the stage rect; re-measure after layout settles.
        requestAnimationFrame(() => syncNativePipSourceRect());
      })
      .catch(() => {});
    return undefined;
  }, [currentTrack?.id, currentTrack?.title, currentTrack?.artist, currentTrack?.coverImage, isPlaying, serverPlaying, myParticipant?.micOn, canPlay, canStep, hasVideo, activeTab, roomCode, isDemo, durationSec]);
  useEffect(() => () => {
    if (typeof window !== 'undefined' && window.DuetNative) {
      import('../services/nativePlatform.js')
        .then(({ syncNativeMediaNotification }) => syncNativeMediaNotification({}))
        .catch(() => {});
    }
  }, []);
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== 'duet-pip-command' || !event.newValue) return;
      if (!transportRef.current.hasTrack) return;
      try {
        const { action } = JSON.parse(event.newValue);
        if (action === 'toggle') void transportRef.current.handlePlayPause();
        if (action === 'next') void transportRef.current.handleStep(1);
      } catch { /* ignore */ }
    };
    const onNativeMediaAction = (event) => {
      if (!transportRef.current.hasTrack) return;
      const action = event?.detail?.action;
      // Batch B: gate on the ROOM state, not the local player. PiP /
      // notification show Pause while the room plays even when this
      // tab's player is paused/buffering; gating on isPlaying made
      // that Pause a silent no-op (and Play likewise in reverse).
      if (action === 'play' && !transportRef.current.serverPlaying) void transportRef.current.handlePlayPause();
      if (action === 'pause' && transportRef.current.serverPlaying) void transportRef.current.handlePlayPause();
      if (action === 'next') void transportRef.current.handleStep(1);
      if (action === 'previous') void transportRef.current.handleStep(-1);
    };
    const onNativeAudioFocus = (event) => {
      const state = event?.detail?.state;
      const effects = handleAudioFocus(audioFocusStateRef.current, state, {
        isPlaying: transportRef.current.isPlaying,
        muted: transportRef.current.muted,
        volume,
      });
      for (const effect of effects) {
        if (effect.type === 'mute' || effect.type === 'already-muted') {
          // Own device only: mute THIS phone, room keeps playing in
          // sync. Toast carries a real Unmute action (there was no
          // speaker button on Listen/Queue to tap before).
          if (effect.type === 'mute') transportRef.current.toggleMute?.();
          const label = effect.reason === 'noisy' ? 'Headphones disconnected' : 'Audio interrupted';
          showToast(
            effect.type === 'already-muted'
              ? `${label} — already muted on this phone. The room keeps playing.`
              : `${label} — muted on this phone only. The room keeps playing.`,
            {
              label: 'Unmute',
              run: () => {
                noteUserMuteToggle(audioFocusStateRef.current);
                if (transportRef.current.muted) transportRef.current.toggleMute?.();
              },
            },
          );
        } else if (effect.type === 'unmute') {
          if (transportRef.current.muted) transportRef.current.toggleMute?.();
        } else if (effect.type === 'duck' || effect.type === 'restore-volume') {
          if (typeof ctxSetVolume === 'function') ctxSetVolume(effect.volume);
          else setLocalVolume(effect.volume);
        }
      }
    };
    // Android update-available is shown by AndroidUpdateBanner
    // (App-level, with a Download button) — no duplicate toast here.
    window.addEventListener('storage', onStorage);
    window.addEventListener('duet:native-media-action', onNativeMediaAction);
    window.addEventListener('duet:native-audio-focus', onNativeAudioFocus);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('duet:native-media-action', onNativeMediaAction);
      window.removeEventListener('duet:native-audio-focus', onNativeAudioFocus);
    };
  }, [volume, ctxSetVolume]);
  const confirmLeaveRef = useRef(confirmLeave);
  confirmLeaveRef.current = confirmLeave;
  useEffect(() => {
    const onEnd = () => { void confirmLeaveRef.current(); };
    window.addEventListener('duet-end-room', onEnd);
    return () => window.removeEventListener('duet-end-room', onEnd);
  }, []);

  const [smartSwitching, setSmartSwitching] = useState(false);

  const handleSmartFormatSwitch = async (targetMode) => {
    if (!currentTrack || smartSwitching || isDemo) return;
    if (!canControlPlayback) {
      showToast(djId ? 'Only the DJ can switch this song’s format' : 'Only the host can switch this song’s format');
      return;
    }
    // Bug 6: capture where the room is NOW; the select below resumes the
    // matched format at this position with the same play/pause state, in
    // one command — no restart at 0:00, no second play to be rejected.
    const resumeMs = Math.max(0, Math.round(syncMetrics.expectedPositionMs ?? currentSec * 1000));
    const wasPlaying = serverPlaying;
    setSmartSwitching(true);
    try {
      showToast(targetMode === 'audio' ? `Finding free audio for "${currentTrack.title}"…` : `Finding YouTube video for "${currentTrack.title}"…`);
      const matched = await resolvePlayableTrack(
        { title: currentTrack.title, artist: currentTrack.artist, coverImage: currentTrack.coverImage, durationSec: currentTrack.durationSec },
        { prefer: targetMode === 'audio' ? 'audio' : 'youtube' }
      );
      if (!matched?.track) {
        showToast(targetMode === 'audio' ? 'No free audio match found for this song.' : 'No embeddable YouTube video found — staying on audio.');
        return;
      }
      const addRes = await sendCommand('queue:add', { track: matched.track });
      if (addRes?.ok && addRes.state?.queue?.length) {
        // M3: queue items carry queueItemId + a nested track — the ack's
        // addedItem is authoritative; already-in-queue matches by track id.
        // Never fall back to an unrelated (last) queue item.
        const foundItem =
          (addRes.addedItem?.queueItemId
            ? addRes.state.queue.find((item) => item.queueItemId === addRes.addedItem.queueItemId)
            : null) ||
          addRes.state.queue.find((item) => item.track?.id === matched.track.id);
        if (!foundItem?.queueItemId) {
          showToast('Could not switch format — the matched song was not added.');
          return;
        }
        const selectRes = await sendCommand('queue:select', {
          queueItemId: foundItem.queueItemId, positionMs: resumeMs, autoplay: wasPlaying,
        });
        if (!selectRes?.ok) {
          showToast('Could not switch format — please try again.');
          return;
        }
        showToast(
          matched.source === 'youtube'
            ? `Switched to YouTube video for "${currentTrack.title}"`
            : `Switched to free ${matched.source === 'saavn' ? 'JioSaavn' : 'Audius'} audio`
        );
      } else if (addRes && !addRes.ok) {
        showToast('Could not switch format — please try again.');
      }
    } finally {
      setSmartSwitching(false);
    }
  };

  // Clear any optimistic step/scrub once the new track or version takes over
  useEffect(() => {
    setScrubSec(null);
    scrubSecRef.current = null;
  }, [currentTrack?.id, roomState?.playback?.trackVersion]);

  // Auto-skip unplayable / embed-blocked / missing-ID tracks to the next queued track
  // Bug 2: key by track.id:trackVersion (so the same song played later can still
  // auto-skip) and send expectedTrackVersion so concurrent controllers only skip once.
  const autoSkippedRef = useRef(null);
  useEffect(() => {
    // The DJ (not only host/guest-control) may step tracks server-side, so
    // a DJ guest must be able to auto-skip when the host is away.
    if (isDemo || !canControlPlayback || !playerError || !currentTrack?.id) return;
    const trackVersion = roomState?.playback?.trackVersion;
    const skipKey = `${currentTrack.id}:${trackVersion ?? 0}`;
    const unplayable = Boolean(playerError.isEmbedBlocked)
      || [2, 5, 100, 101, 150].includes(Number(playerError.code))
      // Batch B: dead JioSaavn/Audius/upload audio (SAAVN_AUDIO etc.)
      // never matched, so the room sat on a silent track until a manual
      // skip — same treatment as an unplayable YouTube video.
      || /_AUDIO$/.test(String(playerError.code || ''))
      || /verified embeddable|no playable|unavailable|removed|private|embedding|could not play|unable to play/i.test(String(playerError.message || ''));
    if (!unplayable || autoSkippedRef.current === skipKey) return;
    if ((queue?.length || 0) <= 1) return;
    showToast('Track unavailable — skipping to next song…');
    const timer = setTimeout(() => {
      // Mark only once the skip is actually sent: marking up front meant
      // an effect re-run inside the delay (queue length change, error
      // object refresh) cancelled the timer and blocked every retry,
      // leaving the unplayable track stuck.
      autoSkippedRef.current = skipKey;
      setPlayerError(null);
      void sendCommand('player:next', Number.isInteger(trackVersion) ? { expectedTrackVersion: trackVersion } : {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [isDemo, canControlPlayback, playerError, currentTrack?.id, roomState?.playback?.trackVersion, queue?.length, sendCommand, setPlayerError]);

  // Paste-a-YouTube-link: extract the video ID from a pasted URL and add
  // it directly (fetching the title from YouTube's public oEmbed endpoint).
  // This does not depend on the backend's /api/youtube/resolve endpoint,
  // so pasting a link works even before the PR #4 backend is deployed.
  const extractYouTubeId = (input) => {
    const trimmed = String(input || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
    try {
      const url = new URL(trimmed);
      const host = url.hostname.replace(/^www\./, '');
      if (host === 'youtu.be') {
        const id = url.pathname.replace(/^\//, '').slice(0, 11);
        return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
      }
      if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
        const v = url.searchParams.get('v');
        if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
        const parts = url.pathname.split('/').filter(Boolean);
        const idx = parts.findIndex((p) => p === 'shorts' || p === 'embed' || p === 'live');
        if (idx !== -1 && parts[idx + 1] && /^[A-Za-z0-9_-]{11}$/.test(parts[idx + 1])) {
          return parts[idx + 1];
        }
      }
    } catch {
      // Not a URL
    }
    return null;
  };

  const handleAddYouTubeLink = async (url) => {
    if (!canAddTracks) return false;
    const videoId = extractYouTubeId(url);
    if (!videoId) return false;
    setSearchError('');
    // Get the title/author from YouTube's public oEmbed (no API key).
    let title = 'YouTube Track';
    let artist = 'YouTube';
    let coverImage = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    try {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(
          `https://www.youtube.com/watch?v=${videoId}`
        )}&format=json`
      );
      if (res.ok) {
        const data = await res.json();
        title = data.title || title;
        artist = (data.author_name || artist).replace(/\s*-\s*Topic$/i, '');
        coverImage = data.thumbnail_url || coverImage;
      }
    } catch {
      // Keep the fallback title — the video ID is what matters.
    }
    await handleAddTrack({
      id: `yt-${videoId}`,
      title,
      artist,
      album: 'YouTube',
      durationSec: null,
      coverImage,
      youtubeId: videoId,
      sourceAttribution: 'YouTube (oEmbed)',
      attributionUrl: `https://www.youtube.com/watch?v=${videoId}`,
    });
    return true;
  };

  const handleAddTrack = async (track) => {
    if (!canAddTracks) return;
    // Recents are recorded only after a successful real add (below) —
    // not on tap, not on a failed resolve/add, and not in the demo.
    const trackPayload = {
      ...track,
      durationSec: track.durationSec > 0 ? track.durationSec : null,
      dedication: dedication.trim() || undefined,
    };
    if (isDemo) {
      // Demo playback is simulated, so no YouTube resolution is needed.
      setDemoQueue((prev) => [...prev, trackPayload]);
      setDedication('');
      navigateRoom('queue');
      return;
    }
    // N-01: never add a track with no verified YouTube ID. Resolve it first;
    // if no playable version exists, say so and do NOT add the broken track.
    if (!trackPayload.youtubeId && !audioId(trackPayload)) {
      setSearchError('');
      const resolved = await resolveYouTubeTrack(trackPayload.title, trackPayload.artist);
      if (resolved?.item?.youtubeId) {
        trackPayload.youtubeId = resolved.item.youtubeId;
        if (resolved.item.durationSec) trackPayload.durationSec = resolved.item.durationSec;
      } else {
        setSearchError('No playable YouTube version found — paste a YouTube link instead');
        return;
      }
    }
    // R2(a/b): a guest add can fail for two very different reasons, and the
    // user must never see the misleading 'Participant not found' text.
    // - GUEST_QUEUE_DISABLED: the host turned guest adds off — say so honestly.
    // - Membership codes: the socket is not adopted (yet). socket.io flushes
    //   buffered emits BEFORE the connect handler re-adopts the socket via
    //   room:reconnect, so an add sent during a reconnect can land first.
    //   Retry once after a pause; if it still fails, show a neutral retry
    //   message. (sendCommand already put the raw error in the banner, so
    //   clear it whenever we show our own message instead.)
    let res = await sendCommand('queue:add', { track: trackPayload });
    if (res?.ok) {
      rememberSong(trackPayload);
      if (searchQuery.trim()) rememberSearch(searchQuery);
      setDedication('');
      navigateRoom('queue');
      showToast(res.alreadyInQueue ? 'Already in the queue' : 'Added to queue');
      return;
    }
    if (res?.code === 'GUEST_QUEUE_DISABLED') {
      setRoomError(null);
      setSearchError('Guest queue additions are disabled by the host');
      return;
    }
    if (res && MEMBERSHIP_ERROR_CODES.includes(res.code)) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      res = await sendCommand('queue:add', { track: trackPayload });
      if (res?.ok) {
        rememberSong(trackPayload);
        if (searchQuery.trim()) rememberSearch(searchQuery);
        setDedication('');
        navigateRoom('queue');
        showToast(res.alreadyInQueue ? 'Already in the queue' : 'Added to queue');
        return;
      }
      if (res?.code === 'GUEST_QUEUE_DISABLED') {
        setRoomError(null);
        setSearchError('Guest queue additions are disabled by the host');
        return;
      }
      if (res && MEMBERSHIP_ERROR_CODES.includes(res.code)) {
        setRoomError(null);
        setSearchError('Still reconnecting to the room — please try adding again in a moment.');
      }
      // Any other failure keeps the banner error sendCommand already set.
    }
  };

  const handleChatInputChange = (e) => {
    setChatText(e.target.value);
    // Send typing indicator (throttled to once per 2s)
    if (!isDemo && roomConnected && !chatTypingTimerRef.current) {
      sendCommand('chat:typing', {}).catch(() => {});
      chatTypingTimerRef.current = setTimeout(() => {
        chatTypingTimerRef.current = null;
      }, 2000);
    }
  };

  const handlePickChatMedia = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const checked = validateChatMediaFile(file);
    if (!checked.ok) {
      setChatMediaError(checked.error);
      return;
    }
    setChatMediaError('');
    setChatMediaDraft((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return { file, kind: checked.kind, contentType: checked.contentType, previewUrl: URL.createObjectURL(file) };
    });
  };

  const jumpToRoomMessage = (id) => {
    const el = chatMessagesRef.current?.querySelector(`[data-msg-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setChatHighlightId(id);
    setTimeout(() => setChatHighlightId((curr) => (curr === id ? null : curr)), 1400);
  };

  const sendChatText = async (rawText) => {
    const txt = String(rawText || '').trim();
    const attached = chatMediaDraft;
    const replying = chatReplyTo;
    if ((!txt && !attached) || !roomConnected || chatMediaBusy) return false;
    haptic();
    followChatRef.current = true;
    setChatMediaError('');
    if (isDemo) {
      // M9: demo chat is local-only, like a real room's ephemeral chat.
      setDemoChat((prev) => [
        ...prev,
        {
          id: `demo-msg-${Date.now()}`,
          senderId: 'demo-self',
          senderName: isHost ? 'Host' : 'Guest',
          text: txt,
          ...(replying && { replyTo: replying }),
          ...(attached && {
            media: { id: `demo-media-${Date.now()}`, kind: attached.kind, contentType: attached.contentType, localUrl: attached.previewUrl },
          }),
          createdAtMs: Date.now(),
        },
      ]);
      setChatText('');
      setChatReplyTo(null);
      setChatMediaDraft(null);
      return true;
    }

    let mediaId;
    if (attached) {
      setChatMediaBusy(true);
      try {
        const res = await fetch(`${API_URL}/api/rooms/${encodeURIComponent(roomCode)}/media`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session?.sessionToken}`,
            'Content-Type': attached.contentType || attached.file.type || 'application/octet-stream',
          },
          body: attached.file,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.id) {
          setChatMediaError(data?.error || 'Could not upload attachment.');
          setChatMediaBusy(false);
          return false;
        }
        mediaId = data.id;
      } catch {
        setChatMediaError('Could not upload attachment. Check your connection.');
        setChatMediaBusy(false);
        return false;
      }
      setChatMediaBusy(false);
    }

    // F2: only clear drafts once the message actually sent.
    const keySeed = txt + (replying ? `\n${replying.id}` : '') + (mediaId ? `\n${mediaId}` : '');
    const res = await sendCommand('chat:send', {
      text: txt,
      clientMsgId: intentKey(chatKey, keySeed),
      ...(replying?.id && { replyToId: replying.id }),
      ...(mediaId && { mediaId }),
    });
    if (res?.ok) {
      clearIntentKey(chatKey);
      setChatText('');
      setChatReplyTo(null);
      if (attached?.previewUrl) URL.revokeObjectURL(attached.previewUrl);
      setChatMediaDraft(null);
    } else if (res?.error) {
      setChatMediaError(res.error);
    }
    return Boolean(res?.ok);
  };

  const handleSendChat = async (e) => {
    e.preventDefault();
    await sendChatText(chatText);
    // F: keep keyboard/focus in the composer after sending.
    e.currentTarget.querySelector('input[type="text"]')?.focus();
  };

  // Bug 19: Clear All is destructive — first tap arms it and says how
  // much will go, second tap clears, and Undo re-adds the queue and
  // resumes the song that was playing where it was.
  const handleClearQueue = () => {
    if (!canControlQueue || queue.length === 0) return;
    haptic();
    if (isDemo) {
      armOrRun('clear-queue', () => { setDemoQueue([]); setDemoIdx(0); });
      if (armedAction !== 'clear-queue') showToast(`Tap Clear All again to remove ${queue.length} songs`);
      return;
    }
    const snapshot = queue.map((entry) => entry.track);
    const currentId = currentTrack?.id;
    const resumeMs = Math.max(0, Math.round(syncMetrics.expectedPositionMs ?? currentSec * 1000));
    const wasPlaying = serverPlaying;
    armOrRun('clear-queue', async () => {
      const res = await sendCommand('queue:clear', {});
      if (!res?.ok) return;
      showToast(`Queue cleared (${snapshot.length} songs)`, {
        label: 'Undo',
        run: async () => {
          let resumeItemId = null;
          let restored = 0;
          for (const track of snapshot) {
            const addRes = await sendCommand('queue:add', { track });
            if (addRes?.ok) restored += 1;
            if (track.id === currentId) resumeItemId = addRes?.addedItem?.queueItemId || resumeItemId;
          }
          if (resumeItemId) {
            await sendCommand('queue:select', { queueItemId: resumeItemId, positionMs: resumeMs, autoplay: wasPlaying });
          }
          showToast(restored === snapshot.length ? 'Queue restored' : `Restored ${restored} of ${snapshot.length} songs`);
        },
      });
    });
    if (armedAction !== 'clear-queue') {
      showToast(`Tap Clear All again to remove ${queue.length} songs and stop playback`);
    }
  };

  // Session duration — m7: real elapsed time (demo uses its actual start,
  // real rooms use the server-created timestamp). Never hardcoded.
  const sessionStartMs = isDemo ? demoStartMs : roomState?.createdAtMs;
  const sessionDurationSec = sessionStartMs ? Math.max(0, Math.floor((Date.now() - sessionStartMs) / 1000)) : 0;
  const sessionDurationStr = `${Math.floor(sessionDurationSec / 60)}m ${sessionDurationSec % 60}s`;
  const tracksPlayedCount = isDemo ? demoIdx + 1 : roomState?.stats?.tracksPlayed || 0;

  const sendDemoReaction = (emoji) => {
    const reaction = { id: generateCommandId(), emoji };
    setDemoReactions((previous) => [...previous.slice(-4), reaction]);
    setTimeout(() => {
      setDemoReactions((previous) => previous.filter(({ id }) => id !== reaction.id));
    }, 2000);
  };

  const roomReactions = isDemo ? demoReactions : (reactions ?? []).filter((item) => item.roomCode === roomCode);
  const lastReceivedReaction = roomReactions.findLast((reaction) => reaction.senderId);
  const lastReactionSender = lastReceivedReaction
    ? roomState?.participants?.find(({ id }) => id === lastReceivedReaction.senderId)?.name
    : undefined;
  const reactionFloats = <RoomReactionFloats reactions={roomReactions} />;

  const changeTheme = (nextTheme) => {
    try { localStorage.setItem('duet_lobby_backdrop', nextTheme); } catch { /* ignore */ }
    if (isDemo) setDemoTheme(nextTheme);
    else sendCommand('room:settings', { theme: nextTheme });
  };
  const syncLabel = !currentTrack && !isDemo ? 'Waiting for a song' : isDemo
    ? 'Simulated'
    : playerError?.code === 'PLAY_STALLED'
      ? 'Playback stalled'
    : connectionStatus === 'reconnecting'
      ? 'Reconnecting…'
    : ctxSyncStatus
      ? { waiting: 'Waiting for partner', buffering: 'Buffering', 'in-sync': 'In sync', paused: 'Paused', syncing: 'Syncing', error: 'Playback error' }[ctxSyncStatus] || ctxSyncStatus
      : partnerParticipant ? roomState?.lifecycleState || connectionStatus : 'Waiting for partner';
  const activityTitle = { queue: 'Queue', search: 'Add a song', chat: 'Chat', lobby: 'Lobby', lyrics: 'Lyrics' }[activeTab];
  const showDesktopLyrics = !isMobileLayout && Boolean(currentTrack);
  const noteVersion = roomState?.playback?.trackVersion;
  const notes = useSongNotes(isDemo ? null : session, noteVersion);
  const profileDialog = useRef(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [canUploadPicture, setCanUploadPicture] = useState(false);
  function openListenerProfile() {
    setEditingProfile(true);
    setCanUploadPicture(false);
    profileDialog.current.showModal();
    accountSessionToken().then((token) => token && requestAccount(token, 'profile'))
      .then((account) => setCanUploadPicture(Boolean(account?.canUpload))).catch(() => {});
  }
  const [toolDetails, setToolDetails] = useState(null);
  const [demoStage, setDemoStage] = useState(false);
  const dockRef = useRef(null);
  const [dockPos, setDockPos] = useState(null);
  const [dockWidth, setDockWidth] = useState(null);
  const dockDragRef = useRef(null);
  const dockPinchRef = useRef(null);
  const dockMovedRef = useRef(0);
  const [dockVoice,setDockVoice] = useState(null);

  const clampDockPos = (x, y, el = dockRef.current, size = null) => {
    // Batch B: resize/pinch pass the NEW size — clamping with the old
    // element size let the popup grow off the right/bottom edge.
    const w = size?.width || el?.offsetWidth || dockWidth || 320;
    const h = size?.height || el?.offsetHeight || 240;
    const maxX = Math.max(8, (window.innerWidth || 390) - w - 8);
    const maxY = Math.max(8, (window.innerHeight || 844) - h - 8);
    return { x: Math.min(maxX, Math.max(8, x)), y: Math.min(maxY, Math.max(8, y)) };
  };

  useEffect(() => {
    if (!docked || !dockPos) return undefined;
    const onResize = () => setDockPos((pos) => pos ? clampDockPos(pos.x, pos.y) : pos);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // clampDockPos reads live refs/DOM; dockPos presence is the gate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docked, Boolean(dockPos)]);

  const handleDockBarPointerDown = (e) => {
    if (!docked || e.target.closest('button')) return;
    const rect = dockRef.current?.getBoundingClientRect();
    if (!rect) return;
    dockDragRef.current = {
      id: e.pointerId,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleDockBarPointerMove = (e) => {
    const drag = dockDragRef.current;
    if (!drag || drag.id !== e.pointerId) return;
    setDockPos(clampDockPos(e.clientX - drag.offsetX, e.clientY - drag.offsetY));
  };

  const handleDockBarPointerUp = (e) => {
    if (dockDragRef.current?.id === e.pointerId) {
      dockDragRef.current = null;
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
  };

  const dockPointersRef = useRef(new Map());
  const handleDockPointerDown = (e) => {
    if (!docked) return;
    dockPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = dockRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (dockPointersRef.current.size === 2) {
      const [a, b] = [...dockPointersRef.current.values()];
      dockDragRef.current = null;
      dockPinchRef.current = { dist: Math.max(20, Math.hypot(b.x - a.x, b.y - a.y)), width: rect.width, height: rect.height, left: rect.left, top: rect.top };
    } else if (!e.target.closest('.dock-end,.dock-mic,.dock-badge,button')) {
      // Drag from anywhere incl. the wide restore/title area (it used
      // to block one-finger moves); click is suppressed after a drag.
      // Batch B: play/mute/fullscreen buttons are excluded — dragging
      // from one used to fire its click on release (pause/mute/open).
      const edgeEl = e.target.closest('[data-dock-edge]');
      const resizing = Boolean(edgeEl);
      dockDragRef.current = { id: e.pointerId, offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top, startX: e.clientX, startY: e.clientY, left: rect.left, top: rect.top, width: rect.width, height: rect.height, resizing, edge: edgeEl?.dataset.dockEdge || 'se' };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
  };
  const handleDockPointerMove = (e) => {
    if (!docked || !dockPointersRef.current.has(e.pointerId)) return;
    dockPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (dockPointersRef.current.size === 2 && dockPinchRef.current) {
      const [a, b] = [...dockPointersRef.current.values()];
      const scale = Math.hypot(b.x - a.x, b.y - a.y) / dockPinchRef.current.dist;
      const maxW = Math.max(180, (window.innerWidth || 390) - 16);
      const width = Math.round(Math.min(maxW, Math.max(180, dockPinchRef.current.width * scale)));
      setDockWidth(width);
      const grown = width - dockPinchRef.current.width;
      setDockPos(clampDockPos(dockPinchRef.current.left, dockPinchRef.current.top, dockRef.current,
        { width, height: (dockPinchRef.current.height || 240) + grown * 9 / 16 }));
      return;
    }
    const drag = dockDragRef.current;
    if (!drag || drag.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 6) dockMovedRef.current = Date.now();
    if (drag.resizing) {
      const maxW = Math.max(140, (window.innerWidth || 390) - 16);
      const dx = e.clientX - drag.startX; const dy = e.clientY - drag.startY;
      const edge = drag.edge || 'se';
      let delta = 0;
      if (edge.includes('e')) delta = dx; else if (edge.includes('w')) delta = -dx;
      else if (edge.includes('s')) delta = dy * 16 / 9; else if (edge.includes('n')) delta = -dy * 16 / 9;
      if ((edge.includes('e') || edge.includes('w')) && (edge.includes('n') || edge.includes('s'))) delta = Math.abs(dx) >= Math.abs(dy) ? delta : (edge.includes('s') ? dy * 16 / 9 : -dy * 16 / 9);
      const width = Math.round(Math.min(maxW, Math.max(140, drag.width + delta)));
      setDockWidth(width);
      // Every edge: keep the grown popup fully on screen (east/south
      // growth used to overflow with no position clamp at all).
      const grown = width - drag.width;
      setDockPos(clampDockPos(
        drag.left - (edge.includes('w') ? grown : 0),
        drag.top - (edge.includes('n') ? grown * 9 / 16 : 0),
        dockRef.current,
        { width, height: (drag.height || 240) + grown * 9 / 16 },
      ));
    } else {
      setDockPos(clampDockPos(e.clientX - drag.offsetX, e.clientY - drag.offsetY));
    }
  };
  const handleDockPointerUp = (e) => {
    dockPointersRef.current.delete(e.pointerId);
    if (dockPointersRef.current.size < 2) dockPinchRef.current = null;
    if (dockDragRef.current?.id === e.pointerId) dockDragRef.current = null;
  };
  const [screenNode, setScreenNode] = useState(null);
  const [stageVoice, setStageVoice] = useState(null);
  const [hiddenStage, setHiddenStage] = useState(null);
  const stageKey = stage ? JSON.stringify([roomState.roomCode, roomState.createdAtMs, stage.sessionId]) : null;
  const karaokeOpen = isDemo ? demoStage : Boolean(stage && hiddenStage !== stageKey);
  const updateStage = (action, data = {}) => sendCommand('karaoke:update', {
    action, sessionId: stage?.sessionId, ...data,
  });
  const selectStageSong = queueItemId => updateStage('select', { queueItemId });
  const playBacking = async item => {
    const [provider, id] = item.id.split(':');
    const track = {
      id: item.id, title: item.title, artist: item.artist, durationSec: item.durationSec || null,
      coverImage: item.coverImage, [provider === 'saavn' ? 'saavnId' : 'audiusId']: id,
    };
    const result = await updateStage('backing', { track });
    return Boolean(result?.ok);
  };
  const karaokeButton = (
    <button
      type="button"
      className="room-karaoke-launch"
      aria-label="Open full-screen Karaoke mode"
      disabled={!isDemo && (!roomConnected || (!stage && !isHost))}
      title={stage ? 'Return to karaoke' : isHost || isDemo ? 'Start karaoke for everyone' : 'The host starts karaoke'}
      onClick={() => {
        if (isDemo) setDemoStage(true);
        else if (stage) setHiddenStage(null);
        else if (isHost) void updateStage('start');
      }}
    >
      <MicVocal size={14} aria-hidden="true" />
      <span>{stage ? 'Return to Karaoke' : 'Karaoke'}</span>
    </button>
  );
  // Karaoke shortcut intent (/studio/karaoke sets the flag): once the
  // host is connected in a room with no karaoke running, start it —
  // the shortcut should land in karaoke, not just in a room. Guests
  // keep the flag until a stage exists (it opens by itself then) or
  // the host-start toast explains; the flag is one-shot either way.
  const karaokeIntentHandledRef = useRef(false);
  useEffect(() => {
    if (isDemo || karaokeIntentHandledRef.current) return;
    let intent = false;
    try { intent = sessionStorage.getItem('duet-karaoke-intent') === '1'; } catch { /* ignore */ }
    if (!intent) return;
    if (stage) {
      karaokeIntentHandledRef.current = true;
      try { sessionStorage.removeItem('duet-karaoke-intent'); } catch { /* ignore */ }
      setHiddenStage(null);
      return;
    }
    if (!roomConnected) return;
    karaokeIntentHandledRef.current = true;
    try { sessionStorage.removeItem('duet-karaoke-intent'); } catch { /* ignore */ }
    if (isHost) void updateStage('start');
    else showToast('Karaoke opens when the host starts it.');
    // updateStage/showToast are stable enough for this one-shot effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemo, stage, roomConnected, isHost]);
  const lyrics = (
    <>
      <RoomLyrics
        track={isDemo ? currentTrack : roomState?.playback?.trackId === currentTrack?.id ? currentTrack : null}
        duration={durationKnown ? durationSec : 0}
        playback={isDemo ? { playbackState: demoPlaying ? 'playing' : 'paused', anchorPositionMs: currentSec * 1000 } : roomState?.playback}
        getSyncedPositionMs={isDemo ? (playback) => playback.anchorPositionMs : getSyncedPositionMs}
      />
      {currentTrack && <SongNoteComposer session={isDemo ? null : session} version={noteVersion} getSecond={() => Math.floor((isDemo ? currentSec * 1000 : getSyncedPositionMs()) / 1000)} />}
      {currentTrack && <SongNoteList notes={notes} session={session} isHost={isHost} version={noteVersion} />}
    </>
  );
  const pendingJoins = roomState?.pendingJoins || [];
  const badgeCount = { chat: unreadChatCount, lobby: pendingJoins.length };
  const respondToJoin = async (requestId, approve) => {
    if (respondingToJoin) return;
    setRespondingToJoin(true);
    try {
      const response = await sendCommand('room:join-respond', { requestId, approve });
      if (response?.ok) setChatToast((toast) => toast?.id === requestId ? null : toast);
    } finally {
      setRespondingToJoin(false);
    }
  };

  // Lock-screen / shade actions for this room (reply, approve, karaoke).
  const notificationActionRef = useRef(null);
  notificationActionRef.current = async (action) => {
    if (!action?.id || isDemo) return;
    if (action.id === 'reply-room-chat' && action.replyText?.trim()) {
      const res = await sendCommand('chat:send', {
        text: action.replyText.trim(), clientMsgId: intentKey(chatKey, action.replyText.trim()),
      });
      if (res?.ok) clearIntentKey(chatKey);
      if (!res?.ok) showToast('Reply could not be sent — check your connection.');
    } else if (action.id === 'join-approve' || action.id === 'join-decline') {
      await respondToJoin(action.data?.requestId, action.id === 'join-approve');
    } else if (action.id === 'karaoke-sing') {
      setHiddenStage(null);
    } else if (action.id === 'karaoke-pass') {
      const next = stage?.order?.[1];
      if (isHost && next) void updateStage('singer', { singerId: next });
      else { setHiddenStage(null); showToast('Only the host can pass the mic — karaoke opened.'); }
    }
  };
  useEffect(() => {
    if (!isAndroidApp()) return undefined;
    const onAction = (event) => void notificationActionRef.current?.(event.detail);
    window.addEventListener('duet:notification-room-action', onAction);
    // Action queued before this room opened (app was killed / elsewhere).
    try {
      const raw = localStorage.getItem('duet-pending-room-action');
      if (raw) {
        const action = JSON.parse(raw);
        if (action?.data?.roomCode === roomCode && session?.participantId) {
          localStorage.removeItem('duet-pending-room-action');
          void notificationActionRef.current?.(action);
        }
      }
    } catch { /* ignore */ }
    return () => window.removeEventListener('duet:notification-room-action', onAction);
  }, [roomCode, session?.participantId]);

  const lobbyParticipants = [{
    id: session?.participantId || 'self',
    name: isDemo ? (isHost ? 'Demo host' : 'Demo guest') : myParticipant?.name || (isHost ? 'Host' : 'Guest'),
    role: isHost ? 'host' : 'guest',
    color: myParticipant?.color,
    avatar: myParticipant?.avatar,
    micOn: myParticipant?.micOn,
    speaking: speakingIds.includes(session?.participantId),
    source: mySource,
    isSelf: true,
    connected: isDemo || connectionStatus === 'connected',
  }];
  if (isDemo) {
    lobbyParticipants.push({
      id: 'demo-partner',
      name: isHost ? 'Demo guest' : 'Demo host',
      role: isHost ? 'guest' : 'host',
      source: demoPartnerSource,
      connected: true,
      canTransferHost: isHost,
    });
  } else {
    for (const participant of roomState?.participants || (partnerParticipant ? [partnerParticipant] : [])) {
      if (participant.id === session?.participantId) continue;
      const connected = participant.id === partnerParticipant?.id ? partnerConnected : participant.connected;
      const position = participant.positionReportedAtMs
        ? ` · Reported ${formatTime(Math.round(participant.reportedPositionMs / 1000))}`
        : '';
      lobbyParticipants.push({
        ...participant,
        connected,
        speaking: speakingIds.includes(participant.id),
        canTransferHost: participant.connected && participant.role === 'guest',
        detail: connected ? `${participant.ready ? 'Ready' : 'Loading'}${position}` : null,
      });
    }
  }

  const connectedCount = lobbyParticipants.filter(person => person.connected).length;
  const reconnectingCount = lobbyParticipants.length - connectedCount;
  const presenceLabel = `${connectedCount} online` + (reconnectingCount ? `, ${reconnectingCount} reconnecting` : '');
  const speakingPeople = lobbyParticipants.filter((person) => person.speaking);
  const speakingLabel = speakingPeople.length
    ? `${speakingPeople.map((person) => person.isSelf ? 'You' : person.name).join(', ')} speaking`
    : '';

  const transferTarget = isHost && roomConnected
    ? lobbyParticipants.find((participant) => participant.id === transferTargetId && participant.canTransferHost)
    : null;

  const transferHost = async () => {
    if (!transferTarget) throw new Error('This listener is no longer available.');
    if (isDemo) {
      setDemoRole('guest');
      return;
    }
    const response = await sendCommand('room:transfer-host', { targetParticipantId: transferTarget.id });
    const newHost = response?.state?.participants.find((participant) => participant.id === transferTarget.id);
    if (!response?.ok || newHost?.role !== 'host') {
      throw new Error(response?.error || 'The room changed. Try selecting the listener again.');
    }
  };

  // Android redesign: volume + playback source live in the ••• menu;
  // everywhere else they stay under the player, exactly as before.
  const volumeControl = !currentTrack ? null : (
    <>
              {/* M3: Duet volume control (works for host and guest) + m3 loading note */}
              <div className="room-volume mt-4 flex items-center gap-3">
                {androidRoom && <span className="room-volume-heading">Volume</span>}
                {!androidRoom && <button
                  onClick={applyToggleMute}
                  aria-label={muted ? 'Unmute song' : 'Mute song'}
                  title={muted ? 'Unmute song' : 'Mute song'}
                  className="room-button room-volume-toggle"
                >
                  {muted ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
                  <span className="room-volume-label">{muted ? 'Unmute song' : 'Mute song'}</span>
                </button>}
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round((muted ? 0 : volume) * 100)}
                  onChange={(e) => applyVolume(Number(e.target.value) / 100)}
                  aria-label="Volume"
                  className="room-range h-1.5 flex-1 cursor-pointer appearance-none rounded-full accent-white"
                  style={{ '--room-range-fill': `${Math.round((muted ? 0 : volume) * 100)}%` }}
                />
                <span className="w-10 text-right font-mono text-xs font-semibold text-zinc-400">
                  {Math.round((muted ? 0 : volume) * 100)}%
                </span>
                {playLoading && <span className="text-xs font-semibold text-zinc-400">Loading…</span>}
              </div>
    </>
  );
  const playbackOptions = (
              <div className="room-playback-options">
                <div className="room-source flex flex-col gap-3 border-b border-white/5 pb-4 sm:flex-row sm:items-center sm:justify-between sm:pb-5">
                  <div>
                    <p className="room-source-role text-[11px] font-bold tracking-widest text-zinc-500 uppercase">
                      {isDesktopApp ? 'Your device' : 'Your Phone'} ({isHost ? 'Host' : 'Guest'})
                    </p>
                    <p className="text-sm font-bold text-white">Playback Source</p>
                  </div>
                  {!isDemo && audioId(currentTrack) ? (
                    <div className="room-smart-switch-row">
                      <span className="room-source-pill-active">{{ saavn: 'JioSaavn', audius: 'Audius', upload: 'Room upload' }[mySource]} · Audio</span>
                      {canControlPlayback && currentTrack && (
                        <button
                          type="button"
                          className="room-button room-smart-switch-btn"
                          disabled={smartSwitching || !roomConnected}
                          onClick={() => handleSmartFormatSwitch('youtube')}
                        >
                          {smartSwitching ? 'Matching…' : 'Switch to Video'}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div role="group" aria-label="Playback source" className="room-source-options">
                      <button
                        type="button"
                        disabled={!roomConnected}
                        onClick={() => handleSourceSwitch('youtube')}
                        aria-pressed={mySource === 'youtube'}
                        className="room-button"
                      >
                        YouTube
                      </button>
                      {!isDemo && canControlPlayback && currentTrack ? (
                        <button
                          type="button"
                          disabled={!roomConnected || smartSwitching}
                          onClick={() => handleSmartFormatSwitch('audio')}
                          className="room-button"
                        >
                          {smartSwitching ? 'Finding…' : 'Audio (Free)'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!roomConnected}
                          onClick={() => handleSourceSwitch('spotify')}
                          aria-pressed={usesSpotify || (isDemo && mySource === 'local')}
                          title="Full tracks with Spotify Premium"
                          className="room-button"
                        >
                          <span>
                            <span className="block">{spotifyAvailable ? 'Audio Only' : spotifyAuth?.accessToken ? 'Manage Spotify' : 'Set up Spotify'}</span>
                            <span className="block text-[10px]">{spotifyAvailable ? 'Spotify Premium' : spotifyAuth?.accessToken ? 'Premium required' : 'Client ID + Premium'}</span>
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {usesSpotify && !isDemo && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 text-xs leading-relaxed text-zinc-300">
                    <p>Original tracks via Spotify Premium</p>
                    <button
                      type="button"
                      className="min-h-11 font-semibold text-violet-300 hover:text-violet-100 cursor-pointer"
                      onClick={() => setShowSpotifyModal(true)}
                    >
                      {getStoredSpotifyAuth()?.accessToken ? 'Manage Spotify' : 'Connect Spotify'}
                    </button>
                  </div>
                )}
              </div>
  );

  const progressPct = durationKnown ? Math.min(100, (displaySec / durationSec) * 100) : 0;
  const nextUpTrack = nextUp ? queue.find((item) => item.queueItemId === nextUp)?.track : null;
  const totalQueueSec = queue.reduce((sum, item) => sum + (item.track?.durationSec > 0 ? item.track.durationSec : 0), 0);

  return (
    <div
      ref={dockRef}
      className={`duet-room studio-room relative min-h-screen overflow-x-hidden${androidRoom ? ' duet-android-room' : ''}`}
      data-android-tab={androidRoom ? (activityInView ? activeTab : 'player') : undefined}
      data-docked={docked || undefined}
      data-dock-free={docked && dockPos ? 'true' : undefined}
      data-compact={isMobileLayout}
      data-demo={isDemo}
      data-appearance={activeAppearance}
      data-glass={glass ? 'on' : 'off'}
      data-art-tint={artTintEnabled ? 'on' : 'off'}
      onPointerDown={docked && !isDesktopApp ? handleDockPointerDown : undefined}
      onPointerMove={docked && !isDesktopApp ? handleDockPointerMove : undefined}
      onPointerUp={docked && !isDesktopApp ? handleDockPointerUp : undefined}
      onPointerCancel={docked && !isDesktopApp ? handleDockPointerUp : undefined}
      style={{
        ...(artTintEnabled ? { '--art-tint': tintCss(artTint), '--art-tint-soft': tintCss(artTint, 0.45) } : {}),
        ...(docked && dockPos ? { left: `${dockPos.x}px`, top: `${dockPos.y}px` } : {}),
        ...(docked && dockWidth ? { '--dock-w': `${dockWidth}px` } : {}),
        '--theme-accent': themeConfig(theme).accent,
        '--theme-secondary': themeConfig(theme).secondary,
        '--theme-canvas': themeConfig(theme).canvas,
        '--theme-paper': themeConfig(theme).paper,
      }}
    >
      {isDesktopApp && !docked && (
        <nav className="duet-desktop-rail" aria-label="Duet desktop navigation">
          {[
            ['/studio', 'Lobby', House],
            ['/live', 'Live', Radio],
            ['/community', 'Community', Users],
            ['/messages', 'Messages', MessageCircle],
            ['/friends', 'Friends', Heart],
            ['/scheduled', 'Scheduled', CalendarDays],
            ['/tracks', 'Trending', Headphones],
            ['/history', 'History', History],
            ['/settings', 'App settings', Settings],
          ].map(([path, label, Icon]) => (
            <button key={path} type="button" className={path === '/studio' ? 'active' : undefined}
              onClick={() => onBrowseDuet ? onBrowseDuet(path) : window.location.assign(path)}>
              <Icon size={20} aria-hidden="true" /><span>{label}</span>
            </button>
          ))}
          <div className="duet-desktop-rail-spacer" />
          <button type="button" aria-label={activeAppearance === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={activeAppearance === 'dark' ? 'Light mode' : 'Dark mode'}
            onClick={() => chooseRoomAppearance(activeAppearance === 'dark' ? 'light' : 'dark')}>
            {activeAppearance === 'dark' ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
            <span>{activeAppearance === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
          <div className="duet-desktop-rail-theme">
            <BackdropPicker popupConfirm theme={theme} canChoose={isDemo || (isHost && roomConnected)} onChange={changeTheme} />
            <span aria-hidden="true">Theme</span>
          </div>
          <button type="button" aria-label="Room settings" aria-expanded={showSettings}
            title="Room settings" onClick={() => { setShowSettings((open) => !open); setShowNotifications(false); }}>
            <SlidersHorizontal size={20} aria-hidden="true" /><span>Room set.</span>
          </button>
          <button type="button" onClick={() => onBrowseDuet ? onBrowseDuet('/profile') : window.location.assign('/profile')}>
            <Users size={20} aria-hidden="true" /><span>Profile</span>
          </button>
        </nav>
      )}
      {docked && <><div className="dock-catcher" aria-hidden="true" />{['n','s','e','w','nw','ne','sw','se'].map(edge => <div key={edge} className={`dock-edge dock-edge-${edge}`} data-dock-edge={edge} aria-hidden="true" />)}</>}
      {docked && <div
        className="room-dock-bar"
        onPointerDown={isDesktopApp ? undefined : handleDockBarPointerDown}
        onPointerMove={isDesktopApp ? undefined : handleDockBarPointerMove}
        onPointerUp={isDesktopApp ? undefined : handleDockBarPointerUp}
        onPointerCancel={isDesktopApp ? undefined : handleDockBarPointerUp}
      >
        <span className="dock-cover-wrap" aria-hidden="true">
          <span className="dock-cover dock-cover-fallback"><Disc3 size={20} /></span>
          {currentTrack?.coverImage && <img key={currentTrack.coverImage} className="dock-cover dock-cover-img"
            src={coverArt(currentTrack.coverImage, 96)} alt="" width="44" height="44" draggable="false"
            onError={(event) => { event.currentTarget.hidden = true; }} />}
        </span>
        <button className="dock-restore" type="button" onClick={() => { setDockPos(null); setDockWidth(null); const el = dockRef.current; if (el) { delete el.dataset.duetDockMoved; el.style.removeProperty('--duet-dock-x'); el.style.removeProperty('--duet-dock-y'); el.style.removeProperty('width'); el.style.removeProperty('min-height'); } onRestoreRoom?.(); }}>
          <strong>{roomConnected ? 'Return' : 'Reconnecting…'}</strong>
          <span>{currentTrack?.title || 'Waiting for a song'}</span>
        </button>
        {(pendingJoins.length > 0 || unreadChatCount > 0) && (
          <button
            type="button"
            className="dock-badge"
            data-urgent={pendingJoins.length > 0 ? 'true' : undefined}
            aria-label={pendingJoins.length > 0
              ? `${pendingJoins.length} pending join request${pendingJoins.length === 1 ? '' : 's'}`
              : `${unreadChatCount} unread message${unreadChatCount === 1 ? '' : 's'}`}
            onClick={() => {
              if (pendingJoins.length > 0) setActiveTab('lobby');
              else openChatFromNotification();
              onRestoreRoom?.();
            }}
          >
            {pendingJoins.length > 0 ? `${pendingJoins.length} waiting` : `${unreadChatCount} new`}
          </button>
        )}
        <div ref={setDockVoice} className="dock-voice"/>
        {canPlay && <button type="button" aria-label={isPlaying ? 'Pause song' : 'Play song'} onClick={handlePlayPause}>
          {isPlaying ? <Pause size={17}/> : <Play size={17}/>}
        </button>}
        <button type="button" aria-label={muted ? 'Unmute song' : 'Mute song'} onClick={applyToggleMute}>
          {muted ? <VolumeX size={17}/> : <Volume2 size={17}/>}
        </button>
        <button
          type="button"
          className="dock-end"
          data-armed={armedAction === 'dock-end'}
          aria-label={!isDemo && isHost ? (armedAction === 'dock-end' ? 'Confirm end room' : 'End room') : 'Leave room'}
          title={!isDemo && isHost ? 'End room' : 'Leave room'}
          onClick={() => {
            if (!isDemo && isHost) {
              armOrRun('dock-end', () => {
                void (async () => {
                  try {
                    await Promise.race([
                      sendCommand('room:close', {}),
                      new Promise((resolve) => setTimeout(resolve, 1500)),
                    ]);
                  } catch { /* leave anyway */ }
                  onLeave?.();
                })();
              });
            } else {
              onLeave?.();
            }
          }}
        >
          {armedAction === 'dock-end' ? 'End?' : <X size={16} aria-hidden="true" />}
        </button>
      </div>}
      {/* Theme Living Ambient Stage */}
      <ThemeBackground theme={theme} />
      {shareInvite && <InviteDialog isPublic={roomState?.settings?.isPublic} invite={shareInvite} roomSession={session} onClose={() => setShareInvite(null)} />}
      {transferTarget && (
        <TransferHostDialog
          participant={transferTarget}
          onClose={() => setTransferTargetId(null)}
          onConfirm={transferHost}
        />
      )}
      {djOffer && (
        <DjOfferDialog key={djOffer.id} onRespond={(action) => sendCommand('room:transfer-dj', { action, offerId: djOffer.id })} />
      )}
      {/* Spotify Connect Modal */}
      <SpotifyConnectModal
        open={showSpotifyModal}
        onClose={() => setShowSpotifyModal(false)}
        onConnected={() => sendCommand('participant:update', { source: 'spotify' })}
        onDisconnected={() => {
          if (usesSpotify) {
            sendCommand('participant:update', { source: 'youtube' });
          }
        }}
      />

      {showSessionSummary && (
        <SessionSummary
          roomCode={roomCode}
          duration={sessionDurationStr}
          tracksPlayed={tracksPlayedCount}
          queueSize={queue.length}
          syncCorrections={isDemo ? undefined : syncMetrics.correctionCount}
          onStay={() => setShowSessionSummary(false)}
          onLeave={confirmLeave}
        />
      )}

      {/* Privacy Notice Modal */}
      {/* Pop-up Incoming Message / Join Notification (separate slots so chat never clobbers join requests) */}
      {(() => {
        const activeJoinToast = isDemo ? null : pendingJoins.find((req) => !dismissedJoinIds.includes(req.id));
        const showChatToast = Boolean(chatToast && chatToast.type !== 'join_request');
        if (!activeJoinToast && !showChatToast) return null;
        return (
          <div className={`room-incoming fixed top-20 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 animate-fade-up sm:right-6 ${activeJoinToast ? 'room-incoming-has-join' : ''}`}>
            {activeJoinToast && (
              <div className="room-incoming-card rounded-2xl border border-violet-500/40 bg-zinc-900/95 p-3.5 shadow-2xl backdrop-blur-xl">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-white">{activeJoinToast.name} wants to join</p>
                    <p className="mt-0.5 text-[11px] text-zinc-400">Source: {activeJoinToast.source}</p>
                  </div>
                  <button
                    onClick={() => setDismissedJoinIds((prev) => prev.includes(activeJoinToast.id) ? prev : [...prev, activeJoinToast.id])}
                    className="room-toast-dismiss shrink-0 text-zinc-500 hover:text-white cursor-pointer"
                    aria-label="Dismiss"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-3 flex gap-2">
                  <button
                    disabled={respondingToJoin}
                    onClick={() => respondToJoin(activeJoinToast.id, false)}
                    className="room-toast-action flex-1 rounded-full border border-white/10 bg-white/5 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-white/10 cursor-pointer"
                  >
                    Decline
                  </button>
                  <button
                    disabled={respondingToJoin}
                    onClick={() => respondToJoin(activeJoinToast.id, true)}
                    className="room-toast-action flex-1 rounded-full bg-violet-600 py-1.5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                  >
                    Accept
                  </button>
                </div>
              </div>
            )}
            {showChatToast && (
              <div
                onClick={chatToast.type === 'joined' ? () => setChatToast(null) : openChatFromNotification}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    if (chatToast.type === 'joined') setChatToast(null);
                    else openChatFromNotification();
                  }
                }}
                className="room-incoming-card flex cursor-pointer items-start gap-3 rounded-2xl border border-violet-500/30 bg-zinc-900/95 p-3.5 shadow-2xl backdrop-blur-xl transition hover:border-violet-400/50 hover:bg-zinc-900"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-600/20 text-violet-400">
                  <MessageCircle className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-xs font-bold text-white">{chatToast.senderName}</p>
                    {chatToast.type !== 'joined' && (
                      <span className="text-[10px] font-medium text-violet-400">Tap to reply</span>
                    )}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-zinc-300">{chatToast.text}</p>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setChatToast(null);
                  }}
                  className="room-toast-dismiss shrink-0 text-zinc-500 hover:text-white cursor-pointer"
                  aria-label="Dismiss notification"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* m1/m2: confirmation toast (copy code, resync, remove, add) */}
      {toast && (
        <div role="status" className="room-toast fixed bottom-6 left-1/2 z-[70] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-full border border-white/10 bg-zinc-900/95 px-4 py-2 text-center text-xs font-semibold text-white shadow-2xl backdrop-blur-md">
          {typeof toast === 'string' ? toast : toast.msg}
          {typeof toast !== 'string' && toast.label && (
            <button type="button" className="ml-2 font-bold underline underline-offset-2"
              onClick={() => { setToast(null); void toast.run?.(); }}>
              {toast.label}
            </button>
          )}
        </div>
      )}

      {androidRoom && !isDemo && showReconnectBanner && !roomConnected && (
        <div className="room-reconnect-banner" role="status">Reconnecting… playback will resync automatically</div>
      )}
      {/* Header */}
      <header ref={headerRef} className="room-header sticky top-0 z-30 border-b border-white/5 bg-zinc-950/90 backdrop-blur-xl">
        {/* Room identity and actions */}
        <div className="room-header-row mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5 sm:px-8">
          <div className="room-header-identity flex items-center gap-2">
            <button
              onClick={onBrowseDuet ? () => onBrowseDuet() : handleLeaveClick}
              className="room-header-action room-back-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-300 transition hover:bg-white/10 cursor-pointer"
              aria-label={onBrowseDuet ? 'Back — browse Duet while staying in the room' : 'Back — leave room'} title={onBrowseDuet ? 'Back (stay in room)' : 'Back'}
            >
              <ArrowLeft className="room-back-arrow h-3.5 w-3.5" aria-hidden="true" />
              <span className="room-back-label" aria-hidden="true">Back</span>
            </button>
            <div className="room-wordmark flex shrink-0 items-center gap-1.5 sm:gap-2" role="img" aria-label="Duet">
              <span className="room-brand-icon flex h-7 w-7 items-center justify-center rounded-lg bg-white text-zinc-950" aria-hidden="true">
                <img src="/duet-icon.svg" alt="" width="24" height="24" />
              </span>
              <span className="room-brand-name font-display text-base font-bold tracking-tight" aria-hidden="true">Duet</span>
            </div>
            {myParticipant && <span className="room-header-listener">
              <ListenerAvatar avatar={myParticipant.avatar} />
              <span title={myParticipant.name}><ListenerDot color={myParticipant.color} />{myParticipant.name}</span>
            </span>}

            {isDemo && (
              <span className="room-demo-badge shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold tracking-wide text-amber-300 ring-1 ring-amber-500/30">
                DEMO
              </span>
            )}

            <button
              onClick={handleCopyCode}
              className="room-code inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-bold tracking-wider text-white transition hover:bg-white/10 cursor-pointer"
              aria-label={copied ? 'Room code copied' : `Copy room code ${roomCode}`}
            >
              <span>{roomCode}</span>
              {copied ? (
                <Check className="h-3 w-3 text-violet-300" />
              ) : (
                <Copy className="h-3 w-3 text-zinc-500" />
              )}
            </button>
          </div>

          <div className="room-header-actions flex shrink-0 items-center gap-1.5 sm:gap-2">
                    {voiceEnabled && !isDemo && session?.sessionToken && setVoiceDucking && (
                      <RoomVoice key={session.roomCode} session={session} participants={roomState?.participants ?? []}
                        screenNode={screenNode} dockNode={dockVoice} stageNode={stageVoice} karaoke={Boolean(stage)} onDucking={setVoiceDucking} onMicState={sendMicState} onSpeakingChange={handleSpeakingChange} connected={roomConnected} />
                    )}
            {typeof window !== 'undefined' && window.DuetNative?.isPipSupported?.() && currentTrack && (
              <button
                type="button"
                className="room-header-action inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-300 transition hover:bg-white/10 cursor-pointer"
                aria-label="Picture in picture"
                title="Picture in picture"
                onClick={() => window.DuetNative?.enterPip?.()}
              >
                <Minimize size={16} aria-hidden="true" />
              </button>
            )}
            {!isDesktopApp && (<div className="room-header-appearance" role="group" aria-label="Room appearance">
              <button
                type="button"
                className="room-button grid min-h-11 min-w-11 place-items-center"
                aria-label={activeAppearance === 'dark' ? 'Switch room to light mode' : 'Switch room to dark mode'}
                title={activeAppearance === 'dark' ? 'Switch room to light mode' : 'Switch room to dark mode'}
                onClick={() => chooseRoomAppearance(activeAppearance === 'dark' ? 'light' : 'dark')}
              >
                {activeAppearance === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
              </button>
              <BackdropPicker theme={theme} canChoose={isDemo || (isHost && roomConnected)} onChange={changeTheme} />
            </div>)}
            {!isDemo && (
              <button
                onClick={handleShareInvite}
                className="room-invite inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-zinc-300 transition hover:bg-white/10 cursor-pointer"
                aria-label="Share invite link"
              >
                <span className="inline-flex items-center gap-1 sm:hidden">
                  <Share2 size={16} aria-hidden="true" />
                  <span className="room-invite-short-label">Share</span>
                </span>
                <span className="hidden sm:inline">Share invite</span>
              </button>
            )}

            {!isDemo && (
              <div className="room-header-menu relative flex items-center gap-1.5" data-notifications-menu>
                {!isDesktopApp && (<button
                  onClick={() => {
                    setShowNotifications((n) => !n);
                    setShowSettings(false);
                    setShowMetrics(false);
                  }}
                  className="room-header-action room-bell-btn relative inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-300 transition hover:bg-white/10 cursor-pointer"
                  aria-label="Notifications"
                  aria-expanded={showNotifications}
                  title="Notifications"
                >
                  <Bell className="h-3.5 w-3.5" />
                  {(unreadChatCount + pendingJoins.length) > 0 && (
                    <span className="room-bell-badge absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-rose-500 px-0.5 text-[9px] font-bold text-white">
                      {unreadChatCount + pendingJoins.length > 9
                        ? '9+'
                        : unreadChatCount + pendingJoins.length}
                    </span>
                  )}
                </button>)}

                {showNotifications && (
                  <div className="room-notifications absolute top-10 right-0 z-50 w-72 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900 p-2 shadow-2xl backdrop-blur-xl sm:w-80">
                    <div className="flex items-center justify-between px-3 py-2">
                      <span className="text-[11px] font-bold tracking-widest text-zinc-500 uppercase">Notifications</span>
                      <div className="flex items-center gap-2">
                        {notifications.length > 0 && (
                          <button
                            onClick={() => {
                              setNotifications([]);
                              setUnreadChatCount(0);
                            }}
                            className="text-[11px] font-semibold text-zinc-400 hover:text-white cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                        <button type="button" className="room-panel-close" aria-label="Close notifications" onClick={() => setShowNotifications(false)}>
                          <X size={18} aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {pendingJoins.length > 0 && (
                      <div className="mb-2 space-y-1.5 border-b border-white/5 pb-2">
                        {pendingJoins.map((req) => (
                          <div key={req.id} className="rounded-xl bg-violet-500/10 p-2.5">
                            <p className="text-xs font-bold text-white">{req.name} wants to join</p>
                            <p className="text-[11px] text-zinc-400">{androidRoom ? `Your room ${roomState?.roomCode}` : `Source: ${req.source}`}</p>
                            <div className="mt-2 flex gap-2">
                              <button
                                disabled={respondingToJoin}
                                onClick={() => respondToJoin(req.id, false)}
                                className="room-toast-action flex-1 rounded-full bg-white/5 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10 cursor-pointer"
                              >
                                Decline
                              </button>
                              <button
                                disabled={respondingToJoin}
                                onClick={() => respondToJoin(req.id, true)}
                                className="room-toast-action flex-1 rounded-full bg-violet-600 py-1 text-[11px] font-semibold text-white hover:bg-violet-700 cursor-pointer"
                              >
                                Accept
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <PersonalRoomInvites />
                    {notifications.length === 0 && pendingJoins.length === 0 ? (
                      androidRoom ? (
                        <div className="duet-notif-empty">
                          <span className="duet-notif-bell" aria-hidden="true">🔔</span>
                          <h3>All caught up</h3>
                          <p>Join requests, chat messages and karaoke turns will show up here.</p>
                        </div>
                      ) : <p className="px-3 py-6 text-center text-xs text-zinc-500">No new room updates</p>
                    ) : (
                      <div className="max-h-64 space-y-1 overflow-y-auto">
                        {notifications.map((n) => (
                          <button
                            key={n.id}
                            onClick={() => {
                              if (n.type === 'joined') setShowNotifications(false);
                              else openChatFromNotification();
                            }}
                            className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left transition hover:bg-white/5 cursor-pointer"
                          >
                            <MessageCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-400" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-white">{n.senderName}</p>
                              <p className="truncate text-xs text-zinc-400">{n.text}</p>
                              {androidRoom && n.createdAt && <p className="text-[11px] text-zinc-500">{relativeNotificationTime(n.createdAt)}</p>}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                    {androidRoom && (
                      <div className="mt-2 border-t border-white/5 pt-2">
                        <a className="duet-notif-settings-link" href="/settings/notifications">
                          Notification settings →
                        </a>
                      </div>
                    )}
                  </div>
                )}

                {!isDesktopApp && (<button
                  onClick={() => {
                    setShowSettings((s) => !s);
                    setShowNotifications(false);
                    setShowMetrics(false);
                  }}
                  className={`room-header-action room-menu-btn inline-flex h-8 w-8 items-center justify-center rounded-full border transition cursor-pointer ${
                    showSettings
                      ? 'border-white/30 bg-white text-zinc-950'
                      : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                  }`}
                  aria-label={androidRoom ? 'Room menu' : 'Room settings'}
                  aria-expanded={showSettings}
                >
                  {androidRoom ? <MoreHorizontal className="h-3.5 w-3.5" /> : <Settings className="h-3.5 w-3.5" />}
                </button>)}
              </div>
            )}

            {isDemo && !isDesktopApp && (
              <button
                type="button"
                className="room-header-action room-menu-btn"
                aria-label={androidRoom ? 'Room menu' : 'Room settings'}
                aria-expanded={showSettings}
                onClick={() => setShowSettings((open) => !open)}
              >
                {androidRoom ? <MoreHorizontal size={16} /> : <Settings size={16} />}
              </button>
            )}

            {/* Demo perspective switcher */}
            {isDemo && (
              <div className="room-demo-roles inline-flex items-center rounded-full border border-white/10 bg-white/5 p-0.5">
                <button
                  onClick={() => {
                    setDemoRole('host');
                    setDemoUnlocked(true);
                  }}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                    isHost ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Host
                </button>
                <button
                  onClick={() => setDemoRole('guest')}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                    !isHost ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Guest
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Expandable Sync Metrics */}
        {showMetrics && !isDemo && (
          <div id="room-sync-metrics" className="room-metrics border-t border-white/5 bg-zinc-900/80 px-4 py-2.5 sm:px-8">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 text-xs text-zinc-400">
              <div className="flex flex-wrap gap-5 font-mono">
                <span>RTT: <strong className="text-white">{syncMetrics.rttMs}ms</strong></span>
                <span>Clock Offset: <strong className="text-white">{syncMetrics.clockOffsetMs}ms</strong></span>
                <span>Est. Drift: <strong className="text-white">{syncMetrics.driftMs}ms</strong></span>
                <span>Corrections: <strong className="text-white">{syncMetrics.correctionCount}</strong></span>
                <span>Reconnects: <strong className="text-white">{syncMetrics.reconnectCount}</strong></span>
              </div>
              <button
                onClick={runClockSync}
                className="inline-flex items-center gap-1 font-semibold text-violet-400 hover:text-violet-300 cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" /> Recalibrate Clock
              </button>
            </div>
          </div>
        )}

        {showSettings && androidRoom && (
          <button type="button" className="room-settings-backdrop" aria-label="Close room menu"
            onClick={() => setShowSettings(false)} />
        )}
        {showSettings && (
          <div className="room-settings">
            <div className="room-settings-heading">
              <h2>Settings</h2>
              <button type="button" className="room-panel-close" aria-label="Close settings" onClick={() => setShowSettings(false)}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="room-settings-inner">
              {androidRoom && (
                <section className="room-settings-section" aria-labelledby="room-android-menu">
                  <h2 id="room-android-menu">Playback</h2>
                  <div className="room-settings-group">
                    {/* No Share / Screen share here: Lobby "Share
                        invite" and the top-bar screen icon are the
                        single entry points (duplicate-entry fix). */}
                    <RoomSwitch checked={dataSaver} onChange={toggleDataSaver}>
                      Data saver (lower video quality)
                    </RoomSwitch>
                    <div className="room-android-menu-theme">
                      <span>Room theme</span>
                      <BackdropPicker inline theme={theme} canChoose={isDemo || (isHost && roomConnected)} onChange={changeTheme} />
                    </div>
                    {volumeControl}
                    {playbackOptions}
                  </div>
                </section>
              )}
              {!isDemo && isHost && (
                <section className="room-settings-section" aria-labelledby="room-guest-settings">
                  <h2 id="room-guest-settings">Guest permissions</h2>
                  <div className="room-settings-group">
                    {[
                      ['allowGuestQueue', 'Allow guest to add songs'],
                      ['allowSongRequests', 'Allow song requests in chat'],
                      ['allowGuestControl', 'Allow guest full control'],
                      ['requireApproval', 'Require approval to join'],
                    ].filter(([setting]) => setting !== 'allowSongRequests' || isHost).map(([setting, label]) => (
                      <RoomSwitch
                        key={setting}
                        checked={setting === 'allowSongRequests' ? roomState?.settings?.[setting] !== false : Boolean(roomState?.settings?.[setting])}
                        disabled={!roomConnected}
                        onChange={(enabled) => sendCommand('room:settings', { [setting]: enabled })}
                      >
                        {label}
                      </RoomSwitch>
                    ))}
                  </div>
                </section>
              )}
              {!isDemo && isHost && (
                <section className="room-settings-section" aria-labelledby="room-visibility-settings">
                  <h2 id="room-visibility-settings">Room visibility</h2>
                  <p className="text-sm">Rooms appear in Live rooms automatically. Turn this off to unlist — your invite link and code still work.</p>
                  <RoomSwitch
                    checked={roomState?.settings?.isPublic !== false}
                    disabled={!roomConnected}
                    onChange={(enabled) => sendCommand('room:settings', { isPublic: enabled })}
                  >
                    Show in Live rooms
                  </RoomSwitch>
                </section>
              )}
              <section className="room-settings-section" aria-labelledby="room-appearance-settings">
                <h2 id="room-appearance-settings">Appearance and session</h2>
                <div className="room-settings-group">
                  {guestMode && <RoomSwitch checked={followHost} onChange={followMode}>Follow host light and dark mode</RoomSwitch>}
                  <div className="room-settings-group room-color-mode" role="group" aria-label="Room color mode">
                    <button type="button" className="room-button" aria-pressed={activeAppearance === 'light'} onClick={() => chooseRoomAppearance('light')}>
                      <Sun size={15} aria-hidden="true" /> Light
                    </button>
                    <button type="button" className="room-button" aria-pressed={activeAppearance === 'dark'} onClick={() => chooseRoomAppearance('dark')}>
                      <Moon size={15} aria-hidden="true" /> Dark
                    </button>
                  </div>
                  <div className="room-glass-slider-row">
                    <GlassSlider onChange={(val) => toggleGlass(val > 0)} />
                  </div>
                  <RoomSwitch checked={artTintEnabled} onChange={(enabled) => {
                    setArtTintEnabled(enabled); writePref(ART_TINT_KEY, enabled);
                  }}>Tint room from album art</RoomSwitch>
                  {!isDemo && setVoiceDuckingEnabled && (
                    <RoomSwitch checked={voiceDuckingEnabled !== false} onChange={setVoiceDuckingEnabled}>
                      Lower music while someone is speaking
                    </RoomSwitch>
                  )}
                  {!isDemo && myParticipant && <button type="button" className="room-button" onClick={() => {
                    setShowSettings(false);
                    openListenerProfile();
                  }}>Edit listener profile</button>}
                  <a href={(isDesktopApp || isAndroidApp()) ? "https://duet-music-app.pages.dev/privacy" : "/privacy"} target="_blank" rel="noopener noreferrer" className="room-button" aria-label="Privacy (opens in a new tab)">
                    <Shield size={15} aria-hidden="true" /> Privacy
                  </a>
                  {!isDemo && isHost && (
                    <button
                      type="button"
                      onClick={() => armOrRun('end', () => {
                        // Navigate straight to the Lobby now; waiting for
                        // the server close cleared roomState at the
                        // /room/<code> URL and flashed the landing page.
                        void (async () => {
                          try {
                            await Promise.race([
                              sendCommand('room:close', {}),
                              new Promise((resolve) => setTimeout(resolve, 1500)),
                            ]);
                          } catch { /* leave anyway */ }
                          onLeave?.();
                        })();
                      })}
                      className="room-button"
                      data-tone="danger"
                      disabled={!roomConnected}
                      data-armed={armedAction === 'end'}
                    >
                      {armedAction === 'end' ? 'Tap again to end room' : 'End room'}
                    </button>
                  )}
                </div>
              </section>
              <section className="room-settings-section" aria-labelledby="room-stats-settings">
                <h2 id="room-stats-settings">Your listening (this device)</h2>
                <ListeningStats />
              </section>
            </div>
          </div>
        )}
      </header>

      {!isDemo && myParticipant && (
        <dialog className="room-sleep-dialog" ref={profileDialog} aria-label="Edit listener profile" onClose={() => setEditingProfile(false)}>
          {editingProfile && <ListenerProfile initial={myParticipant} canUpload={canUploadPicture}
            available={Object.keys(listenerColours).filter((color) => !(roomState?.participants ?? []).some((person) =>
              person.id !== myParticipant.id && person.color === color))}
            onCancel={() => profileDialog.current.close()}
            onSave={async (profile, picture) => {
              const payload = { ...profile };
              if (payload.avatar?.startsWith('upload:')) delete payload.avatar;
              const token = await accountSessionToken();
              if (picture) {
                if (!token) throw new Error('Sign in again to save your picture.');
                await saveAccountProfile(token, profile, picture);
                payload.accountToken = token;
              }
              const result = await sendCommand('participant:update', payload);
              if (!result?.ok) throw new Error(result?.error || 'Could not save your profile.');
              if (token && !picture) {
                try {
                  await saveAccountProfile(token, payload);
                } catch {
                  throw new Error('Your room profile was saved. Couldn’t sync your account profile.');
                }
              }
              profileDialog.current.close();
              return !token;
            }} />}
        </dialog>
      )}
      <main className="room-main relative z-10 mx-auto max-w-7xl px-3 py-4 sm:px-8 sm:py-8">
        {androidRoom && (
          <p className="room-android-people">
            <span className="room-android-avatar-stack" aria-hidden="true">
              {lobbyParticipants.slice(0, 4).map((person) => (
                <span key={person.id} className="room-android-avatar" data-speaking={Boolean(person.speaking)}
                  title={person.name}>
                  {person.avatar ? <ListenerAvatar avatar={person.avatar} />
                    : <span className="room-android-avatar-initial"
                        style={person.color ? { background: listenerColours[person.color] || undefined } : undefined}>
                        {(person.name || '?').trim().charAt(0).toUpperCase()}
                      </span>}
                </span>
              ))}
              {lobbyParticipants.length > 4 && (
                <span className="room-android-avatar room-android-avatar-more">+{lobbyParticipants.length - 4}</span>
              )}
            </span>
            <span><strong>{connectedCount} listening</strong>{' · '}<span className="room-android-sync">{syncLabel}</span></span>
            {/* Reserved slot (fixed flex basis): speaking text fades in
                without moving the listening/sync text. */}
            <span className="room-speaking-now" data-speaking={Boolean(speakingLabel)}
              role="status" aria-label={speakingLabel || undefined}>{speakingLabel}</span>
          </p>
        )}
        {/* Errors */}
        {(roomError || playerError) && (
          <div role="alert" className="room-error mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            <span>{playerError?.message || roomError}</span>
            <div className="flex items-center gap-2">
              {playerError?.code === 'PLAY_STALLED' && hasVideo && serverPlaying && (
                <button
                  type="button"
                  onClick={() => unlockAudio({ restart: true })}
                  className="min-h-11 rounded-full bg-white/15 px-3 font-semibold text-white hover:bg-white/25 cursor-pointer"
                >
                  Resume video
                </button>
              )}
              {playerError && ctxReloadPlayer && (
                <button
                  onClick={async () => {
                    setReloadingPlayer(true);
                    try {
                      const ok = await ctxReloadPlayer();
                      if (ok) showToast('Player reloaded — resuming playback');
                      else showToast('The player is still unavailable');
                    } finally {
                      setReloadingPlayer(false);
                    }
                  }}
                  disabled={reloadingPlayer}
                  className="rounded-full bg-white/15 px-3 py-1 font-semibold text-white hover:bg-white/25 disabled:opacity-50 cursor-pointer"
                >
                  {reloadingPlayer ? 'Reloading…' : 'Reload player'}
                </button>
              )}
              {playerError?.isEmbedBlocked && currentTrack && canAddTracks && (
                <button
                  onClick={async () => {
                    setPlayerError(null);
                    const found = await resolvePlayableTrack({ title: currentTrack.title, artist: currentTrack.artist });
                    if (found?.track) {
                      const res = await sendCommand('queue:add', { track: found.track });
                      if (res?.ok) {
                        showToast(
                          res.alreadyInQueue
                            ? 'Already in the queue'
                            : found.source === 'youtube'
                              ? 'Found an embeddable version — added to queue'
                              : `Switched to free ${found.source === 'saavn' ? 'JioSaavn' : 'Audius'} stream — added to queue`
                        );
                      }
                    } else {
                      navigateRoom('search');
                      setSearchQuery(`${currentTrack.title} ${currentTrack.artist}`);
                      setSearchError('No alternate version found — paste a YouTube link or try another song.');
                    }
                  }}
                  className="rounded-full bg-white/15 px-3 py-1 font-semibold text-white hover:bg-white/25 cursor-pointer"
                >
                  Find Playable Version
                </button>
              )}
              {playerError?.isEmbedBlocked && canControlPlayback && (
                <button
                  onClick={async () => {
                    setPlayerError(null);
                    // Bug 2: pin the skip to the broken track so a second
                    // controller (or the auto-skip timer) cannot skip the
                    // following song as well.
                    const trackVersion = roomState?.playback?.trackVersion;
                    await sendCommand('player:next', Number.isInteger(trackVersion) ? { expectedTrackVersion: trackVersion } : {});
                  }}
                  className="rounded-full bg-violet-600 px-3 py-1 font-semibold text-white hover:bg-violet-500 cursor-pointer"
                >
                  Play next song
                </button>
              )}
              <button
                onClick={() => {
                  setPlayerError(null);
                  setRoomError(null);
                }}
                aria-label="Dismiss error"
                className="text-rose-300 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Mobile Browser Autoplay Unlock Banner */}
        {!audioUnlocked && !nativeAppleStart && (
          <div className="room-unlock mb-6 flex flex-col items-start justify-between gap-4 rounded-2xl border border-violet-500/30 bg-violet-500/10 p-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white">
                <Volume2 className="h-5 w-5" />
              </span>
              <div>
                <p className="text-sm font-bold text-white">Tap to unlock synced audio</p>
                <p className="text-xs text-zinc-300">
                  {hasVideo && serverPlaying
                    ? 'If it stays paused, tap Play on the video.'
                    : 'Your browser needs a tap before it can play synced audio.'}
                </p>
              </div>
            </div>
            <button
              onClick={isDemo ? () => setDemoUnlocked(true) : () => unlockAudio()}
              className="w-full rounded-full bg-violet-600 px-5 py-2.5 text-xs font-semibold text-white shadow transition hover:bg-violet-700 sm:w-auto cursor-pointer"
            >
              Tap to Join Audio
            </button>
          </div>
        )}

        <div className="room-layout room-console-layout grid gap-4 sm:gap-6">
          {/* Left: Player */}
          <section className="room-listening min-w-0 space-y-4 sm:space-y-5">
            <div className="room-player">
              <div className="room-player-heading">
                <div className="room-player-heading-line">
                  <h1 className={currentTrack ? 'sr-only' : undefined} tabIndex={-1} ref={playerHeadingRef}>Now playing</h1>
                  {currentTrack && (
                    <div key={currentTrack.id} className="room-video-details flex flex-wrap items-center justify-between gap-2">
                      <div className="room-video-track">
                        {currentTrack.coverImage && <img src={coverArt(currentTrack.coverImage)} alt="" width={48} height={48} />}
                        <div className="min-w-0">
                          <h2 className="room-track-title font-display text-xl font-bold break-words text-white">{currentTrack.title}</h2>
                          <p className="text-sm text-zinc-400">{currentTrack.artist}</p>
                        </div>
                      </div>
                      {currentTrack.dedication && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-3 py-1 text-xs font-medium text-rose-300">
                          <Heart className="h-3 w-3 fill-current" /> "{currentTrack.dedication}"
                        </span>
                      )}
                    </div>
                  )}
                  {isDemo ? (
                    <span className="room-sync-status">Demo room</span>
                  ) : (
                    <button
                      type="button"
                      className="room-sync-status"
                      aria-controls="room-sync-metrics"
                      aria-expanded={showMetrics}
                      onClick={() => {
                        setShowSettings(false);
                        setShowNotifications(false);
                        setShowMetrics((open) => !open);
                        window.scrollTo({ top: 0, behavior: 'instant' });
                      }}
                    >
                      <span className="room-status-dot" data-status={playerError?.code === 'PLAY_STALLED' ? 'error' : ctxSyncStatus} aria-hidden="true" />
                      {syncLabel}
                      {partnerParticipant && <span className="room-sync-rtt">{syncMetrics.rttMs} ms</span>}
                    </button>
                  )}
                </div>
              </div>
              {/* Source Switcher */}
              {pendingJoins.length > 0 && (
                <button
                  type="button"
                  className="room-button room-lobby-notice"
                  onClick={() => navigateRoom('lobby')}
                >
                  <Users size={17} aria-hidden="true" />
                  {pendingJoins.length} waiting in the lobby
                </button>
              )}

              <div ref={setScreenNode} className="room-share-slot" />
              {/* Player Stage: Visible YouTube IFrame OR Audio-Only Visualizer */}
              {currentTrack && (
                <div className="room-stage relative mt-6 space-y-5">
                  {hasVideo && (
                    <div>
                      {nativeAppleStart && serverPlaying && !playerError && (
                        <div className="room-unlock mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
                          <p role="status" className="text-sm font-semibold">
                            Tap Play inside the YouTube video to join playback.
                          </p>
                          {['cued', 'paused', 'unstarted'].includes(ctxPlayerState) && (
                            <button className="room-button" type="button" onClick={() => unlockAudio()}>
                              Start video
                            </button>
                          )}
                        </div>
                      )}
                      <div ref={videoStageRef} className="room-video relative overflow-hidden rounded-2xl border border-white/10 bg-black" data-keep-poster={keepVideoPoster} data-android-fullscreen={androidRoom && androidFullscreen ? 'true' : undefined}>
                        <div className="studio-video-poster" aria-hidden="true">
                          {currentTrack.coverImage ? <img src={coverArt(currentTrack.coverImage, 480)} alt="" /> : <Disc3 size={64} />}
                        </div>
                        <div ref={ytContainerRef} className="room-video-frame relative aspect-video min-h-[200px] w-full" />
                        {androidRoom && (
                          <button type="button" className="room-video-tap-catcher"
                            aria-label={isPlaying ? 'Pause song (tap video)' : 'Play song (tap video)'}
                            onClick={() => { haptic(); if (canPlay) void handlePlayPause(); }} />
                        )}
                        <button
                          type="button"
                          className="room-video-fullscreen"
                          onClick={() => {
                            if (docked) {
                              onRestoreRoom?.();
                              return;
                            }
                            void toggleVideoFullscreen();
                          }}
                          aria-label={docked ? 'Open full room' : (videoFullscreen ? 'Exit Duet fullscreen' : 'Watch in Duet fullscreen')}
                          title={docked ? 'Open full room' : (videoFullscreen ? 'Exit fullscreen' : 'Duet fullscreen')}
                        >
                          {androidRoom && androidFullscreen
                            ? <><X size={18} aria-hidden="true" /><span>Close</span></>
                            : videoFullscreen
                              ? <Minimize size={18} aria-hidden="true" />
                              : <Maximize size={18} aria-hidden="true" />}
                        </button>
                        {reactionFloats}
                      </div>
                    </div>
                  )}

                  {(isDemo || mySource !== 'youtube') && (
                    <div className="room-track flex flex-col items-center gap-6 sm:flex-row">
                      <div className="room-artwork-wrap relative shrink-0">
                      <button
                        type="button"
                        className="room-artwork room-artwork-button relative block h-44 w-44 overflow-hidden rounded-2xl shadow-2xl ring-1 ring-white/10 sm:h-48 sm:w-48"
                        onClick={handlePlayPause}
                        disabled={!canPlay || playLoading}
                        aria-label={isPlaying ? `Pause ${currentTrack.title} (cover art)` : `Play ${currentTrack.title} (cover art)`}
                        title={isPlaying ? 'Pause' : 'Play'}
                      >
                        {currentTrack.coverImage && (
                          <img src={coverArt(currentTrack.coverImage, 480)} alt="" className="room-cover" loading="lazy" />
                        )}
                        <AudioVisualizerCanvas
                          isPlaying={isPlaying}
                          accentColor={currentTrack.accentColor || (THEME_STYLES[theme] || THEME_STYLES.midnight).accent}
                          secondaryColor={currentTrack.secondaryColor || (THEME_STYLES[theme] || THEME_STYLES.midnight).secondary || '#f43f5e'}
                          coverImage={coverArt(currentTrack.coverImage, 480)}
                          className={`room-visualizer h-full w-full ${currentTrack.coverImage ? 'room-visualizer-with-cover' : ''}`}
                        />
                        {!currentTrack.coverImage && (
                          <span className={`pointer-events-none absolute inset-0 flex items-center justify-center bg-gradient-to-br ${currentTrack.coverGradient || 'from-violet-600/40 to-rose-500/40'} text-white`}>
                            <Disc3 className={`h-16 w-16 opacity-90 ${isPlaying ? 'animate-rotate-disc' : ''}`} />
                          </span>
                        )}
                        <span className="room-artwork-toggle" aria-hidden="true">
                          {isPlaying ? <Pause size={22} /> : <Play size={22} />}
                        </span>
                      </button>
                      {reactionFloats}
                      </div>

                      <div key={currentTrack.id} className="room-track-details w-full flex-1 text-center sm:text-left">
                        <div className="room-track-source-row">
                          <span className={`room-source-badge inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-wider uppercase ${
                            usesSpotify
                              ? 'border-violet-400/35 bg-violet-500/15 text-violet-200'
                              : 'border-violet-500/30 bg-violet-500/15 text-violet-300'
                          }`}>
                            <Volume2 className="h-3 w-3" />{' '}
                            {isDemo
                              ? 'Demo playback'
                              : usesSpotify
                                ? 'Spotify Premium'
                                : { saavn: 'JioSaavn Audio', audius: 'Audius Stream', upload: 'Room Upload' }[mySource] || 'Synced Audio'}
                          </span>
                          {(isDemo || isHost || stage) && (
                            <button
                              type="button"
                              className="room-karaoke-launch room-player-karaoke-btn"
                              aria-label="Sing along in Karaoke mode"
                              disabled={!isDemo && (!roomConnected || (!stage && !isHost))}
                              onClick={() => {
                                if (isDemo) setDemoStage(true);
                                else if (stage) setHiddenStage(null);
                                else if (isHost) void updateStage('start');
                              }}
                            >
                              <MicVocal size={13} aria-hidden="true" />
                              <span>{stage ? 'Return to Karaoke' : 'Sing Karaoke'}</span>
                            </button>
                          )}
                        </div>
                        {currentTrack.dedication && (
                          <p className="mt-2 text-xs text-zinc-400">
                            Dedicated: <span className="text-rose-200">"{currentTrack.dedication}"</span>
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {nextUpTrack && (
                <div className="room-up-next" aria-label="Up next in queue">
                  <div className="room-up-next-info">
                    {nextUpTrack.coverImage && (
                      <img src={coverArt(nextUpTrack.coverImage)} alt="" className="room-up-next-thumb" loading="lazy" />
                    )}
                    <div className="room-up-next-meta">
                      <span className="room-up-next-label">Up next</span>
                      <span className="room-up-next-title" title={`${nextUpTrack.title} — ${nextUpTrack.artist}`}>
                        {nextUpTrack.title} · {nextUpTrack.artist}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="room-button room-up-next-btn"
                    onClick={() => navigateRoom('queue')}
                  >
                    Queue ({queue.length})
                  </button>
                </div>
              )}

              {!currentTrack && (
                <div className="room-player-empty relative">
                  <Disc3 size={32} aria-hidden="true" />
                  <h2>Add the first song</h2>
                  {reactionFloats}
                  <button type="button" className="room-button room-player-empty-add" disabled={!canAddTracks} onClick={() => navigateRoom('search')}>Add</button>
                </div>
              )}

              <div className="room-playback-deck" data-playing={isPlaying} role="group" aria-label="Playback controls">
                {/* Scrubber */}
                {currentTrack && (
                  <div className="room-progress mt-6">
                    <div className="relative">
                    <input
                      type="range"
                      min={0}
                      max={durationSec}
                      value={durationKnown ? Math.min(durationSec, displaySec) : 0}
                      disabled={!canControlPlayback || !durationKnown}
                      onChange={handleSeek}
                      onPointerUp={() => flushSeek()}
                      onMouseUp={() => flushSeek()}
                      onTouchEnd={() => flushSeek()}
                      aria-label="Track progress"
                      className={`room-range h-1.5 w-full appearance-none rounded-full accent-white ${
                        canControlPlayback && durationKnown ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'
                      }`}
                      style={{
                        '--room-range-fill': `${progressPct}%`,
                        background: `linear-gradient(to right, var(--room-action) ${progressPct}%, var(--room-edge) ${progressPct}%)`,
                      }}
                    />
                      {durationKnown && notes.map((note) => (
                        <span key={note.id} className="room-note-marker" aria-hidden="true"
                          style={{ left: `${Math.min(100, note.second / durationSec * 100)}%` }} />
                      ))}
                    </div>
                    <div className="mt-2 flex justify-between font-mono text-xs font-medium text-zinc-500">
                      <span>{formatTime(displaySec)}</span>
                      <span>{durationKnown ? formatTime(durationSec) : '–:––'}</span>
                    </div>
                  </div>
                )}

                {!isDemo && session?.sessionToken && currentTrack && (
                  <SongNotePopups notes={notes} playback={roomState?.playback} getPosition={getSyncedPositionMs}
                    maySeek={roomConnected && (isDj || (!djId && isHost))}
                    onSeek={(second) => sendCommand('player:seek', { positionMs: second * 1000 })} />
                )}

                <div className="room-transport">
                  <div className="room-transport-buttons" role="group" aria-label="Track controls">
                    {showTransport && currentTrack && <>
                    <button type="button" className="room-button" onClick={() => handleStep(-1)} disabled={!canStep} aria-label="Previous">
                      <SkipBack size={22} aria-hidden="true" />
                    </button>
                    <button type="button" className="room-button room-play" onClick={handlePlayPause}
                      disabled={!canPlay || playLoading} aria-busy={playLoading}
                      aria-label={playLoading ? 'Loading…' : isPlaying ? 'Pause' : 'Play'}>
                      {playLoading ? <Loader2 size={26} className="motion-safe:animate-spin" aria-hidden="true" />
                        : isPlaying ? <Pause size={26} aria-hidden="true" /> : <Play size={26} aria-hidden="true" />}
                    </button>
                    </>}

                    {showTransport && currentTrack && <button type="button" className="room-button" onClick={() => handleStep(1)} disabled={!canStep} aria-label="Next">
                      <SkipForward size={22} aria-hidden="true" />
                    </button>}
                  </div>
                  <div className="room-transport-support">
                    {!canControlPlayback && (
                      <span className="room-host-control">
                        <Lock size={14} aria-hidden="true" />
                        {roomConnected ? (djId ? 'DJ controls playback' : 'Host controls playback') : 'Reconnecting…'}
                      </span>
                    )}
                    {androidRoom && !isDemo && skipVote && currentTrack && queue.length > 1 && (
                      <button type="button" className="room-button room-vote-skip"
                        aria-label={`Vote to skip ${skipVote.voterIds.length}/${skipVote.required}`}
                        disabled={!roomConnected || skipVote.voterIds.includes(session?.participantId)}
                        onClick={() => { haptic(); sendCommand('room:vote-skip', { trackVersion: roomState.playback.trackVersion }); }}>
                        <SkipForward size={15} aria-hidden="true" /> Vote skip
                        {skipVote.voterIds.length > 0 ? ` ${skipVote.voterIds.length}/${skipVote.required}` : ''}
                      </button>
                    )}
                    {androidRoom && currentTrack && (
                      <button type="button" onClick={applyToggleMute} className="room-button room-android-speaker"
                        aria-label={muted ? 'Unmute song' : 'Mute song'} aria-pressed={muted}
                        title={muted ? 'Unmute song' : 'Mute song'}>
                        {muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
                      </button>
                    )}
                    {currentTrack && <button type="button" onClick={handleResync} className="room-button room-resync" aria-label="Resync" title="Resync">
                      <RefreshCw size={18} aria-hidden="true" />
                    </button>}
                  </div>
                  <div className="room-icon-toolbar" role="group" aria-label="Player tools">
                    {currentTrack && <RoomReactionBar disabled={!roomConnected} onReaction={(r) => { haptic(); (isDemo ? sendDemoReaction : sendReaction)(r); }}
                      lastReceivedReaction={lastReceivedReaction} senderName={lastReactionSender ?? lastReceivedReaction?.senderName}
                      senderColor={roomState?.participants?.find(({ id }) => id === lastReceivedReaction?.senderId)?.color}
                      detailsTarget={toolDetails} />}
                    {!isDemo && changeSleepTimer && <SleepTimer timer={sleepTimer} sleeping={locallySleeping} detailsTarget={toolDetails}
                      onChange={changeSleepTimer} onResume={resumeLocalPlayback} />}
                    <button type="button" className="room-button room-people-status" data-speaking={Boolean(speakingLabel)}
                      onClick={() => navigateRoom('lobby')}
                      aria-label={presenceLabel + (speakingLabel ? `. ${speakingLabel}` : '') + '. Open room lobby'}
                      title={speakingLabel || presenceLabel}>
                      <span className="room-people-icon"><Users size={17} aria-hidden="true" /></span>
                      <span>{connectedCount} online</span>
                    </button>
                  </div>
                </div>
              </div>

              {!androidRoom && volumeControl}
              <div className="room-player-tool-details" ref={setToolDetails} />
              {!isDemo && skipVote && currentTrack && queue.length > 1 && skipVoters.length > 0 && (
                <p className="min-w-0 break-words text-xs">Voted: {skipVoters.map((person, index) => <React.Fragment key={person.id}>{index > 0 && ', '}<ListenerDot color={person.color} />{person.name}</React.Fragment>)}</p>
              )}
              {!androidRoom && currentTrack && playbackOptions}
            </div>
          </section>

          <aside className="room-console-listeners" aria-label="Room details">
            {showDesktopLyrics && (
              <section className="room-lyrics-panel" aria-labelledby="room-lyrics-title">
                <div className="room-lyrics-header">
                  <h2 id="room-lyrics-title"><MicVocal size={18} aria-hidden="true" /> Lyrics</h2>
                  {karaokeButton}
                </div>
                {lyrics}
              </section>
            )}

            {/* Partner Mirror */}
            <div className="room-partner rounded-3xl border border-white/[0.08] bg-white/[0.03] p-5 shadow-xl shadow-black/10 backdrop-blur-sm sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/5 text-zinc-300 ring-1 ring-white/10">
                    {partnerParticipant?.avatar ? <ListenerAvatar avatar={partnerParticipant.avatar} /> : <Smartphone className="h-5 w-5" />}
                  </div>
                  <div>
                    {isDemo ? (
                      <>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-bold text-white">{isHost ? (isDesktopApp ? 'Guest device (Demo)' : 'Guest Phone (Demo)') : (isDesktopApp ? 'Host device (Demo)' : 'Host Phone (Demo)')}</p>
                          <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-bold text-red-400 uppercase">
                            {demoPartnerSource}
                          </span>
                        </div>
                      </>
                    ) : partnerParticipant ? (
                      <>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-bold text-white">
                            {partnerParticipant.name} ({partnerParticipant.role})
                          </p>
                          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-zinc-300 uppercase">
                            {partnerParticipant.source}
                          </span>
                          <span className={`h-2 w-2 rounded-full ${partnerConnected ? 'bg-violet-400' : 'bg-amber-400'}`} />
                        </div>
                        <p className="mt-0.5 text-xs text-zinc-500">
                          {partnerConnected
                            ? `${partnerParticipant.ready ? 'Ready' : 'Loading'} • Reported ${formatTime(
                                Math.round((partnerParticipant.reportedPositionMs || 0) / 1000)
                              )}`
                            : 'Disconnected — waiting to reconnect'}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-sm font-bold text-white">Waiting for your partner</p>
                        <p className="mt-0.5 text-xs text-zinc-500">
                          Share code <span className="font-mono font-semibold text-white">{roomCode}</span> or the invite link above.
                        </p>
                      </>
                    )}
                  </div>
                </div>

                {!isDemo && !partnerParticipant && (
                  <button
                    type="button"
                    onClick={handleShareInvite}
                    className="room-button room-waiting-invite shrink-0 text-xs"
                  >
                    <Share2 size={14} aria-hidden="true" />
                    <span>Invite</span>
                  </button>
                )}
              </div>
            </div>
          </aside>

          {/* Queue, search, chat and lobby */}
          <section ref={rightPanelRef} className="room-activity min-w-0">
            <div className="room-activity-surface flex flex-col">
              <nav aria-label="Room activity" className="room-desktop-tabs grid grid-cols-4 gap-2 border-b border-white/5 pb-4">
                {ROOM_NAVIGATION.slice(1).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => { haptic(); setActiveTab(id); }}
                    aria-current={activeTab === id ? 'location' : undefined}
                    className="room-button"
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {label}
                    {badgeCount[id] > 0 && <span className="room-desktop-badge">{badgeCount[id]}</span>}
                  </button>
                ))}
              </nav>
              <div className={`room-activity-heading${activeTab === 'queue' ? ' room-queue-heading' : ''}`}>
                <div>
                  <h2 ref={activityHeadingRef} tabIndex={-1}>{activityTitle}</h2>
                  {activeTab === 'queue' && (
                    <span>
                      {queue.length} {queue.length === 1 ? 'song' : 'songs'}
                      {totalQueueSec > 0 ? ` · ${formatTime(totalQueueSec)}` : ''}
                    </span>
                  )}
                  {activeTab === 'queue' && togetherStreak?.totalDays > 0 && (
                    <span className="room-together-streak">
                      <Flame size={13} aria-hidden="true" />
                      {togetherStreak.streak}-day streak{togetherStreak.name ? ` with ${togetherStreak.name}` : ''}
                    </span>
                  )}
                </div>
                {activeTab === 'queue' && <div className="room-queue-tools" role="group" aria-label="Queue actions">
                  <button type="button" className="room-button room-queue-tool" aria-label="Add song" title="Add song"
                    disabled={!canAddTracks} onClick={() => navigateRoom('search')}><Plus size={20} aria-hidden="true" /></button>
                  {!isDemo && <PlaylistImport disabled={!canAddTracks} onAdd={(tracks) => sendCommand('queue:import', { tracks })}
                    onDone={(count) => showToast(`Added ${count} ${count === 1 ? 'song' : 'songs'} to queue`)} />}
                  {!isDemo && <SavedPlaylists queue={queue} roomCode={roomCode} canAdd={canAddTracks}
                    addReason={!roomConnected
                      ? 'You can add a saved playlist once the room reconnects.'
                      : djId && !isDj
                        ? 'Only the DJ can add songs right now — ask the DJ to add this playlist.'
                        : 'The host has turned off guest queue additions.'}
                    onAddTracks={(tracks) => sendCommand('queue:import', { tracks })}
                    onToast={showToast} />}
                  {canControlQueue && queue.length > 0 && !isDemo && (
                    <button type="button" className="room-button room-queue-tool" data-tone="danger"
                      data-armed={armedAction === 'clear-queue'}
                      onClick={handleClearQueue} aria-label="Clear All"
                      title={armedAction === 'clear-queue' ? 'Tap again to clear the queue' : 'Clear All'}><Trash2 size={17} aria-hidden="true" /></button>
                  )}
                </div>}
              </div>

              <div className="room-activity-content">
              {isMobileLayout && activeTab === 'lyrics' && (
                <div className="room-lyrics-panel">
                  <div className="room-mobile-karaoke-bar">{karaokeButton}</div>
                  {lyrics}
                </div>
              )}
              {activeTab === 'lobby' && (<>
                {isDesktopApp && (
                  <button type="button" className="room-button room-lobby-settings-btn"
                    aria-expanded={showSettings}
                    onClick={() => setShowSettings((open) => !open)}>
                    Room settings
                  </button>
                )}
                <RoomLobby
                  participants={lobbyParticipants}
                  onEditProfile={!isDemo && roomConnected ? openListenerProfile : undefined}
                  pendingJoins={pendingJoins}
                  canManage={roomConnected && isHost}
                  djId={djId}
                  onSelectDj={!stage && !isDemo && roomConnected && (isHost || isDj)
                    ? (targetId) => sendCommand('room:transfer-dj', { action: 'offer', targetId })
                    : undefined}
                  onTakeBackDj={!isDemo && roomConnected && isHost && djId
                    ? () => sendCommand('room:transfer-dj', { action: 'take-back' })
                    : undefined}
                  onSelectHost={isHost && roomConnected ? setTransferTargetId : undefined}
                  onKickParticipant={!isDemo && isHost && roomConnected
                    ? (targetParticipantId) => { haptic(); return sendCommand('room:kick', { targetParticipantId, ban: true }); }
                    : undefined}
                  approvalRequired={Boolean(roomState?.settings?.requireApproval)}
                  onApprovalChange={(requireApproval) => sendCommand('room:settings', { requireApproval })}
                  respondingToJoin={respondingToJoin}
                  onRespondToJoin={respondToJoin}
                  invite={isDemo ? null : {
                    code: roomCode,
                    copiedCode: copied,
                    onCopyCode: handleCopyCode,
                    onShareLink: handleShareInvite,
                  }}
                />
              </>)}

              {activeTab === 'search' && (
                <div className="mt-4 flex flex-col gap-3">
                  {!isDemo && <div role="group" aria-label="Search source" className="room-catalog-tabs">
                    {['All', 'YouTube', ...(showSaavnSearch ? ['JioSaavn'] : []), 'Audius'].map(label =>
                      <button key={label} type="button" className="room-button" aria-pressed={label === searchSource}
                        onClick={() => setProvider(label)}>{label}</button>)}
                  </div>}
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        // Pressing Enter adds the first result — pasting a
                        // YouTube link then hitting Enter is the main way to
                        // add a song, and previously Enter did nothing.
                        if (e.key === 'Enter' && canAddTracks) {
                          e.preventDefault();
                          rememberSearch(searchQuery);
                          // A pasted YouTube link adds directly (no waiting
                          // for the search round-trip).
                          if (saavnSearch || searchSource === 'Audius') {
                            if (filteredCatalog.length) handleAddTrack(filteredCatalog[0]);
                            return;
                          }
                          handleAddYouTubeLink(searchQuery).then((added) => {
                            if (!added && filteredCatalog.length > 0) {
                              handleAddTrack(filteredCatalog[0]);
                            }
                          });
                        }
                      }}
                      placeholder={searchSource === 'All' ? 'Song, artist or YouTube link' : 'Search ' + searchSource}
                      aria-label={searchSource === 'All' || searchSource === 'YouTube' ? 'Search songs or paste a YouTube link' : 'Search ' + searchSource}
                      className="room-search-input w-full rounded-2xl border border-white/10 bg-white/5 py-2.5 pr-4 pl-10 text-sm text-white placeholder:text-zinc-600 focus:border-white/20 focus:outline-none"
                    />
                  </div>
                  {saavnSearch && <div>
                    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-bold">
                      <input type="checkbox" className="size-4" checked={englishOnly}
                        onChange={event => setEnglishOnly(event.target.checked)} />
                      English songs only
                    </label>
                    {searchQuery.trim().length >= 2 && <p className="room-empty-copy">
                      Missing the original? Choose YouTube above to keep your search.
                    </p>}
                  </div>}
                  {androidRoom && !searchQuery.trim() && (recentSongs.length > 0 || recentSearches.length > 0) && (
                    <div className="room-recents" aria-label="Recent songs and searches">
                      {recentSearches.length > 0 && <>
                      <p className="room-recents-title">Recent searches
                        <button type="button" className="room-recents-clear"
                          onClick={clearSearches}>Clear all</button>
                      </p>
                      <div className="room-recent-searches">
                        {recentSearches.map((query) => (
                          <span key={query} className="room-recent-chip">
                            <button type="button"
                              aria-label={`Search again: ${query}`}
                              onClick={() => { haptic(); setSearchQuery(query); }}>
                              {query}
                            </button>
                            <button type="button" className="room-recent-chip-remove"
                              aria-label={`Remove recent search ${query}`}
                              onClick={() => forgetSearch(query)}>×</button>
                          </span>
                        ))}
                      </div></>}
                      {recentSongs.length > 0 && <><p className="room-recents-title">Recent songs</p>
                      {recentSongs.map((track, i) => (
                        <button key={`${track.source || ''}-${track.sourceId || track.id || i}`} type="button" className="room-recent-song" disabled={!canAddTracks}
                          aria-label={`Add recent song ${track.title} to queue`}
                          onClick={() => handleAddTrack(track)}>
                          {(track.coverImage || track.artwork) && (
                            <img src={coverArt(track.coverImage || track.artwork)} alt="" width="36" height="36"
                              style={{ borderRadius: '0.6rem', objectFit: 'cover', flex: 'none' }} />
                          )}
                          <span className="room-recent-copy">
                            <span className="room-recent-title">{track.title}</span>
                            <small className="room-recent-artist">{track.artist}{track.saavnId || track.source === 'jiosaavn' ? ' · JioSaavn'
                              : track.audiusId || track.source === 'audius' ? ' · Audius'
                                : track.uploadId || track.source === 'upload' ? ' · Upload'
                                  : track.youtubeId || track.source === 'youtube' ? ' · YouTube' : ''}</small>
                          </span>
                          <span className="room-recent-add" aria-hidden="true">＋ Add</span>
                        </button>
                      ))}</>}
                    </div>
                  )}
                  {!isDemo && isHost && canAddTracks && session?.sessionToken && !searchQuery.trim() &&
                    <RoomUpload session={session} onAdd={handleAddTrack} />}
                  {!canAddTracks && (
                    <p className="room-permission-note">
                      {roomConnected ? 'The host has turned off guest queue additions.' : 'You can add songs once the room reconnects.'}
                    </p>
                  )}
                  {canAddTracks && !isDemo && searchSource === 'YouTube' && !youtubeApiConfigured && (
                    <p className="text-[11px] text-amber-300/90">
                      Keyword search needs the YouTube API — paste any YouTube link to add a song.
                    </p>
                  )}
                  <input
                    type="text"
                    maxLength={120}
                    value={dedication}
                    disabled={!canAddTracks}
                    onChange={(e) => setDedication(e.target.value)}
                    placeholder="Dedication (optional)"
                    aria-label="Dedication for this song (optional)"
                    className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-3.5 py-2 text-xs text-white placeholder:text-zinc-600 focus:border-white/15 focus:outline-none"
                  />
                  {isSearching && <p role="status" className="text-xs text-zinc-400">Searching...</p>}
                  {searchError && <p role="status" className="text-xs text-rose-300">{searchError}</p>}

                  <div className="room-search-results space-y-2 overflow-y-auto pr-1">
                    {!isSearching && !searchError && filteredCatalog.length === 0 && (
                      <p className="room-empty-copy">
                        {saavnSearch && englishOnly && searchQuery.trim().length !== 1
                          ? 'No English recordings found. Turn off the filter to see all results.'
                          : saavnSearch || searchSource === 'Audius' ? (searchQuery.trim().length < 2 ? 'Enter a song or artist.' : 'No playable songs found.') : searchQuery.trim() ? 'No songs found. Try another search or paste a YouTube link.' : 'Enter a song title, artist, or YouTube link.'}
                      </p>
                    )}
                    {filteredCatalog.map((track) => (
                      <div key={track.id} className="room-search-result flex items-center justify-between gap-3 rounded-2xl border border-white/5 p-2.5 hover:bg-white/[0.03]">
                        <div className="flex min-w-0 items-center gap-3">
                          {track.coverImage ? (
                            <img
                              src={coverArt(track.coverImage)}
                              loading="lazy"
                              alt=""
                              className="h-11 w-11 shrink-0 rounded-xl object-cover"
                              onError={({ currentTarget }) => {
                                if (!currentTarget.src.endsWith('/optimized/cover-soul-144.webp')) currentTarget.src = '/optimized/cover-soul-144.webp';
                              }}
                            />
                          ) : (
                            <div className={`h-11 w-11 shrink-0 rounded-xl bg-gradient-to-br ${track.coverGradient || 'from-violet-600 to-rose-500'}`} />
                          )}
                          <div className="min-w-0">
                            <p title={track.title} className="truncate text-sm font-bold text-white">{track.title}</p>
                            <p title={track.artist} className="truncate text-xs text-zinc-500">
                              {track.artist} • {track.durationSec > 0 ? formatTime(track.durationSec) : '–:––'}
                            </p>
                            {!isDemo && <small className="room-result-source">
                              {track.audiusId ? 'Audius' : track.saavnId ? 'JioSaavn' : track.youtubeId ? 'YouTube' : 'Find on YouTube'}
                              {audioId(track) ? ' · Background audio' : ' · Video'}
                            </small>}
                          </div>
                        </div>
                        <button
                          onClick={() => handleAddTrack(track)}
                          disabled={!canAddTracks}
                          aria-label={`Add ${track.title} to queue`}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200 cursor-pointer"
                        >
                          <Plus className="h-3 w-3" /> <span className="room-add-label">Add to Queue</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 1.0.33: no "+ Add a song" in Queue — the Add tab is its one place. */}
              {activeTab === 'queue' && (
                <div className="room-queue mt-4 space-y-2 overflow-y-auto pr-1">
                  {queue.length === 0 && (
                    <div className="duet-empty-state">
                      <span className="duet-empty-eq" aria-hidden="true"><i /><i /><i /><i /></span>
                      <strong>No songs yet</strong>
                      <p>Add the first song and start listening together.</p>
                      <button type="button" className="room-button" disabled={!canAddTracks}
                        onClick={() => navigateRoom('search')}>Add song</button>
                    </div>
                  )}
                    {!isDemo && skipVote && currentTrack && queue.length > 1 && (
                      <button type="button" className="room-button"
                        aria-label={`Vote to Skip ${skipVote.voterIds.length}/${skipVote.required}`}
                        title={`Vote to Skip ${skipVote.voterIds.length}/${skipVote.required}`}
                        disabled={!roomConnected || skipVote.voterIds.includes(session?.participantId)}
                        onClick={() => { haptic(); sendCommand('room:vote-skip', { trackVersion: roomState.playback.trackVersion }); }}>
                        <SkipForward size={16} aria-hidden="true" /> Vote to skip
                      </button>
                    )}
                  {queue.map((item, idx) => {
                    const isCurr = item.queueItemId === currentQueueItemId;
                    const track = item.track;
                    const addedBy = roomState?.participants?.find(({ id }) => id === item.addedBy);
                    const attribution = track.autoDj ? ' · Auto-DJ pick' : item.addedByName ? ` · by ${addedBy?.name ?? item.addedByName}` : '';
                    const request = track.requestedByName ? ` · requested by ${track.requestedByName}` : '';
                    const artistLine = `${track.artist} • ${track.durationSec > 0 ? formatTime(track.durationSec) : '–:––'}`;
                    const votes = item.votes ?? [];
                    const voted = votes.includes(session?.participantId);
                    const moveUpIndex = idx - (idx - 1 === currentQueueIndex ? 2 : 1);
                    const moveDownIndex = idx + (idx + 1 === currentQueueIndex ? 2 : 1);
                    return (
                      <div
                        key={item.queueItemId}
                        data-draggable={canArrangeQueue && !isCurr || undefined}
                        data-dragging={dragIndex === idx || undefined}
                        data-drop-target={dropIndex === idx && dragIndex !== null && dragIndex !== idx || undefined}
                        draggable={canArrangeQueue && !isCurr}
                        onDragStart={(event) => {
                          setDragIndex(idx);
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', String(idx));
                        }}
                        onDragOver={(event) => {
                          if (dragIndex === null || isCurr) return;
                          event.preventDefault();
                          event.dataTransfer.dropEffect = 'move';
                          setDropIndex(idx);
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          dropQueueItem(dragIndex, idx);
                          setDragIndex(null); setDropIndex(null);
                        }}
                        onDragEnd={() => { setDragIndex(null); setDropIndex(null); }}
                        className={`room-queue-row group flex items-center justify-between gap-3 rounded-2xl p-2.5 transition ${
                          isCurr ? 'bg-white text-zinc-950 shadow-sm' : 'border border-white/5 bg-white/[0.02] hover:bg-white/[0.04]'
                        } `}
                      >
                        {canArrangeQueue && !isCurr && (
                          <GripVertical className="room-queue-grip" size={16} aria-hidden="true" />
                        )}
                        <button
                          type="button"
                          disabled={!canArrangeQueue}
                          aria-current={isCurr ? 'true' : undefined}
                        onClick={() => {
                          if (!canArrangeQueue) return;
                          haptic();
                          if (isDemo) {
                            setDemoIdx(idx);
                            setDemoTime(0);
                            setDemoPlaying(true);
                          } else {
                            sendCommand('queue:select', { queueItemId: item.queueItemId });
                          }
                        }}
                          className="room-queue-track flex min-w-0 flex-1 items-center gap-3 text-left enabled:cursor-pointer"
                        >
                          <span className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-xl">
                            {track.coverImage ? (
                              <img src={coverArt(track.coverImage)} alt="" className="h-full w-full object-cover" />
                            ) : (
                              <span className={`flex h-full w-full items-center justify-center bg-gradient-to-br ${track.coverGradient || 'from-violet-600 to-rose-500'} text-white`}>
                                <Disc3 className="h-4 w-4 opacity-80" />
                              </span>
                            )}
                            {isCurr && <span className="queue-meter duet-meter" data-playing={isPlaying} aria-hidden="true"><i /><i /><i /></span>}
                          </span>
                          <span className="block min-w-0 flex-1">
                            <span className="room-queue-title-line">
                              <span className={`room-queue-title block min-w-0 text-sm font-bold ${isCurr ? 'text-zinc-950' : 'text-white'}`} title={track.title}>
                                {track.title}
                              </span>
                              {item.queueItemId === nextUp && <span className="room-queue-next" title="Next up" aria-label="Next up">
                                <SkipForward size={12} aria-hidden="true" />
                              </span>}
                            </span>
                            <span className={`room-queue-artist block text-xs ${isCurr ? 'text-zinc-600' : 'text-zinc-500'}`} title={artistLine + attribution + request}>
                              {artistLine}
                              {track.autoDj ? ' · Auto-DJ pick' : item.addedByName && <>
                                {' · by '}<ListenerDot color={addedBy?.color ?? item.addedByColor} />
                                {addedBy?.name ?? item.addedByName}
                              </>}
                              {request}
                            </span>
                          </span>
                        </button>

                        {!isDemo && !isCurr && (
                          <button
                            type="button"
                            className="room-queue-upvote room-button"
                            aria-label={`Upvote ${track.title}`}
                            aria-pressed={voted}
                            disabled={!roomConnected}
                            onClick={() => { haptic(); sendCommand('queue:upvote', { queueItemId: item.queueItemId }); }}
                          >
                            <ChevronUp size={16} aria-hidden="true" />
                            <span className="room-queue-vote-count">{votes.length}</span>
                          </button>
                        )}

                        {canArrangeQueue && !isDemo && (
                          <div className="room-queue-actions flex items-center gap-1 opacity-100 transition-opacity focus-within:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                            {!isCurr && moveUpIndex >= 0 && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  haptic();
                                  sendCommand('queue:reorder', { fromIndex: idx, toIndex: moveUpIndex });
                                }}
                                className="room-queue-move"
                                aria-label="Move up" title="Move up in queue"
                              >
                                <ChevronUp size={15} aria-hidden="true" />
                              </button>
                            )}
                            {!isCurr && moveDownIndex < queue.length && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  haptic();
                                  sendCommand('queue:reorder', { fromIndex: idx, toIndex: moveDownIndex });
                                }}
                                className="room-queue-move"
                                aria-label="Move down" title="Move down in queue"
                              >
                                <ChevronDown size={15} aria-hidden="true" />
                              </button>
                            )}
                            {canControlQueue && <button
                              onClick={(e) => {
                                e.stopPropagation();
                                haptic();
                                handleRemoveTrack(item.queueItemId);
                              }}
                              className={`rounded-full p-1 cursor-pointer focus-visible:opacity-100 ${isCurr ? 'text-zinc-600 hover:bg-zinc-200' : 'text-zinc-400 hover:bg-white/10'}`}
                              aria-label="Remove track"
                              title={isCurr && armedAction === `remove-current:${item.queueItemId}` ? 'Tap again to remove the playing song' : 'Remove track'}
                              data-armed={isCurr && armedAction === `remove-current:${item.queueItemId}`}
                              data-tone="danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {!isDemo && (
                    <div className="space-y-2 pt-3">
                      <RoomSwitch checked={Boolean(roomState?.autoDjAvailable && roomState?.settings?.autoDj)}
                        disabled={!roomConnected || (!isHost && !isDj) || !roomState?.autoDjAvailable}
                        onChange={(autoDj) => sendCommand('room:settings', { autoDj })}>
                        Auto-DJ: keep similar songs playing when the queue ends
                      </RoomSwitch>
                      {!roomState?.autoDjAvailable && <p role="status">Auto-DJ is unavailable.</p>}
                      {roomState?.autoDjNotice && <p role="status">{roomState.autoDjNotice}</p>}
                      {queue.some((item) => item.queueItemId !== currentQueueItemId && item.track.autoDj) && (
                        <p>Next Auto-DJ picks: {[...queue.slice(currentQueueIndex + 1), ...queue.slice(0, currentQueueIndex)]
                          .filter((item) => item.track.autoDj).slice(0, 2).map((item) => item.track.title).join(', ')}</p>
                      )}
                    </div>
                  )}

                </div>
              )}

              {activeTab === 'chat' && (
                <div className="room-chat mt-4 flex flex-col">
                  <div
                    ref={chatMessagesRef}
                    className="room-messages h-72 space-y-2.5 overflow-y-auto pr-1 sm:h-[390px]"
                    role="log"
                    aria-label="Room messages"
                    tabIndex={0}
                    onScroll={(event) => {
                      const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
                      followChatRef.current = scrollHeight - scrollTop - clientHeight <= 48;
                    }}
                  >
                    {(chatMessages || []).length === 0 && (
                      <p className="py-12 text-center text-xs text-zinc-500">
                        {isDemo
                          ? 'Demo chat — messages are local-only in the demo.'
                          : 'Private room chat — messages clear when the room closes.'}
                        {androidRoom && <><br /><button type="button" className="room-empty-action"
                          disabled={!roomConnected}
                          onClick={() => void sendChatText('Hi everyone 👋')}>Say hi</button></>}
                      </p>
                    )}
                    {(chatMessages || []).map((msg) => {
                      const mine = isDemo
                        ? msg.senderId === 'demo-self'
                        : msg.senderId === session?.participantId;
                      const msgTime = msg.createdAtMs || msg.timestamp || msg.createdAt;
                      const sender = roomState?.participants?.find(({ id }) => id === msg.senderId);
                      const senderLabel = msg.senderName ?? sender?.name ?? 'Listener';
                      return (
                        <div key={msg.id} data-msg-id={msg.id} data-highlight={chatHighlightId === msg.id || undefined} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                          <span className="room-message-byline mb-1 text-[10px] font-semibold text-zinc-500">
                            <ListenerAvatar avatar={sender?.avatar ?? msg.senderAvatar} />
                            <span><ListenerDot color={sender?.color ?? msg.senderColor} />
                            {senderLabel}
                            {msgTime ? ` • ${new Date(msgTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                            </span>
                          </span>
                          <div
                            data-mine={mine ? 'true' : 'false'}
                            className={`room-message max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                              mine ? 'bg-violet-600 text-white' : 'bg-white/10 text-zinc-100'
                            }`}
                            onContextMenu={(event) => {
                              if (!androidRoom) return;
                              event.preventDefault();
                              setChatReplyTo({ id: msg.id, senderName: senderLabel, text: msg.text || '', mediaKind: msg.media?.kind || null });
                            }}
                            onPointerDown={(event) => {
                              if (!androidRoom || event.pointerType !== 'touch') return;
                              const timer = setTimeout(() => {
                                haptic();
                                setChatReplyTo({ id: msg.id, senderName: senderLabel, text: msg.text || '', mediaKind: msg.media?.kind || null });
                              }, 450);
                              const cancel = () => clearTimeout(timer);
                              event.currentTarget.addEventListener('pointerup', cancel, { once: true });
                              event.currentTarget.addEventListener('pointercancel', cancel, { once: true });
                              event.currentTarget.addEventListener('pointermove', cancel, { once: true });
                            }}
                          >
                            {msg.replyTo && <ReplyQuote reply={msg.replyTo} onJump={jumpToRoomMessage} />}
                            {msg.media && (
                              <ChatMediaAttachment
                                url={msg.media.localUrl ? '' : `${API_URL}/api/rooms/${encodeURIComponent(roomCode)}/media/${encodeURIComponent(msg.media.id)}`}
                                localUrl={msg.media.localUrl}
                                token={session?.sessionToken}
                                kind={msg.media.kind}
                                expiredText="Cleared when the room ended."
                              />
                            )}
                            {msg.text && <span>{msg.text}</span>}
                            <div className="chat-msg-footer">
                              <span />
                              <button
                                type="button"
                                className="chat-reply-trigger"
                                aria-label={`Reply to ${senderLabel}`}
                                onClick={() => setChatReplyTo({
                                  id: msg.id,
                                  senderName: senderLabel,
                                  text: msg.text || '',
                                  mediaKind: msg.media?.kind || null,
                                })}
                              >
                                <Reply size={13} aria-hidden="true" /> Reply
                              </button>
                            </div>
                          </div>
                          <ChatSongRequest request={roomState?.songRequests?.[msg.id]}
                            guestControls={Boolean(roomState?.settings?.allowGuestControl)}
                            canAdd={canAddTracks}
                            onAdd={() => sendCommand('chat:request-add', { messageId: msg.id })} />
                        </div>
                      );
                    })}
                  </div>
                  <p role="status" aria-live="polite" className="room-typing-status mt-1.5 min-h-[1.25rem] text-xs text-zinc-400">
                    {partnerTyping ? 'Someone is typing…' : ''}
                  </p>
                  {!isDemo && roomState?.settings?.allowSongRequests !== false && (
                    <p className="mt-2 text-xs">Type /request followed by a song name.</p>
                  )}
                  <ReplyDraftBar replyTo={chatReplyTo} onClear={() => setChatReplyTo(null)} />
                  <MediaDraftBar draft={chatMediaDraft} ephemeral onClear={() => setChatMediaDraft((prev) => {
                    if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
                    return null;
                  })} />
                  {chatMediaError && <p role="alert" className="mt-1.5 text-xs text-rose-400">{chatMediaError}</p>}
                  <form onSubmit={handleSendChat} className="room-composer mt-3 flex items-center gap-2">
                    <input
                      ref={chatFileRef}
                      type="file"
                      accept={CHAT_MEDIA_ACCEPT}
                      hidden
                      onChange={handlePickChatMedia}
                      aria-label="Attach image or video"
                    />
                    <button
                      type="button"
                      className="chat-attach-btn text-zinc-300 hover:text-white"
                      disabled={!roomConnected || chatMediaBusy}
                      onClick={() => chatFileRef.current?.click()}
                      aria-label="Attach image or video"
                      title="Attach temporary image or video"
                    >
                      <ImagePlus className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <input
                      type="text"
                      maxLength={500}
                      value={chatText}
                      onChange={handleChatInputChange}
                      placeholder={roomConnected ? 'Message the room…' : 'Reconnecting…'}
                      aria-label="Chat message"
                      className="min-w-0 flex-1 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-white/20 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-950 hover:bg-zinc-200 cursor-pointer"
                      aria-label={chatMediaBusy ? 'Uploading attachment' : 'Send message'}
                      aria-busy={chatMediaBusy || undefined}
                      data-tone="primary"
                      disabled={!roomConnected || chatMediaBusy || (!chatText.trim() && !chatMediaDraft)}
                    >
                      {chatMediaBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    </button>
                  </form>
                </div>
              )}
              </div>
            </div>
          </section>
        </div>
      </main>

      {androidRoom && activityInView && currentTrack && (
        <div className="room-android-mini" role="group" aria-label="Now playing">
          <button type="button" className="room-android-mini-main" onClick={() => { haptic(); navigateRoom('player'); }}
            aria-label={`Open Listen: ${currentTrack.title}`}>
            {currentTrack.coverImage
              ? <img src={coverArt(currentTrack.coverImage)} alt="" />
              : <span className="room-android-mini-art" aria-hidden="true"><Disc3 size={20} /></span>}
            <span className="room-android-mini-text">
              <strong>{currentTrack.title}</strong>
              <span className="room-android-mini-meta">
                <span className="room-android-eq" data-playing={isPlaying ? 'true' : 'false'} aria-hidden="true">
                  <i /><i /><i />
                </span>
                <span className="room-android-mini-sub">{currentTrack.artist} · {syncLabel}</span>
              </span>
            </span>
          </button>
          <button type="button" className="room-android-mini-speaker" onClick={applyToggleMute}
            aria-label={muted ? 'Unmute song' : 'Mute song'} aria-pressed={muted}
            title={muted ? 'Unmute song' : 'Mute song'}>
            {muted ? <VolumeX size={19} aria-hidden="true" /> : <Volume2 size={19} aria-hidden="true" />}
          </button>
          {showTransport && canStep && (
            <button type="button" className="room-android-mini-next" onClick={() => { haptic(); handleStep(1); }}
              aria-label="Next song" title="Next song">
              <SkipForward size={18} aria-hidden="true" />
            </button>
          )}
          <button type="button" className="room-android-mini-play" onClick={handlePlayPause}
            disabled={!canPlay || playLoading} aria-busy={playLoading}
            aria-label={playLoading ? 'Loading…' : isPlaying ? 'Pause' : 'Play'}>
            {playLoading ? <Loader2 size={20} className="motion-safe:animate-spin" aria-hidden="true" />
              : isPlaying ? <Pause size={20} aria-hidden="true" /> : <Play size={20} aria-hidden="true" />}
          </button>
          <span className="room-android-mini-progress" aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(100, Math.max(0, progressPct)) / 100})` }} /></span>
        </div>
      )}

      {androidRoom && !docked && !activityInView && currentTrack && (
        <div className="duet-sound-bar" role="group" aria-label="Sound">
          <button type="button" onClick={applyToggleMute} aria-pressed={muted}
            aria-label={muted ? 'Unmute song' : 'Mute song'}>
            {muted ? <VolumeX size={19} aria-hidden="true" /> : <Volume2 size={19} aria-hidden="true" />}
          </button>
          <input type="range" min={0} max={100}
            value={Math.round((muted ? 0 : volume) * 100)}
            onChange={(e) => applyVolume(Number(e.target.value) / 100)}
            aria-label="Volume" />
          <output aria-label="Volume percent">{Math.round((muted ? 0 : volume) * 100)}%</output>
        </div>
      )}

      <nav className="room-mobile-nav" data-lyrics="true" aria-label="Room navigation">
        {MOBILE_ROOM_NAVIGATION.map(({ id, label, icon: Icon }) => {
          const selected = activityInView ? id === activeTab : id === 'player';
          return (
            <button
              key={id}
              type="button"
              aria-current={selected ? 'location' : undefined}
              onClick={() => navigateRoom(id)}
            >
              <span className="room-nav-icon">
                <Icon size={20} aria-hidden="true" />
                {badgeCount[id] > 0 && (
                  <span className="room-unread">{badgeCount[id] > 9 ? '9+' : badgeCount[id]}</span>
                )}
              </span>
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
      <KaraokeStage
        open={karaokeOpen}
        voiceSlot={voiceEnabled && session?.sessionToken && setVoiceDucking ? setStageVoice : null}
        musicVolume={muted ? 0 : volume}
        onMusicVolume={v => {
          if (v > 0 && muted) applyToggleMute();
          applyVolume(v);
        }}
        key={stageKey || 'local'}
        onClose={() => isDemo ? setDemoStage(false) : setHiddenStage(stageKey)}
        shared={Boolean(stage)}
        host={isHost}
        onEnd={() => updateStage('stop')}
        onSinger={singerId => updateStage('singer', { singerId })}
        onChoose={selectStageSong}
        onBacking={playBacking}
        onStep={direction => updateStage(direction > 0 ? 'next' : 'previous')}
        onBrowse={() => { setHiddenStage(stageKey); navigateRoom('search'); }}
        onShareInvite={isDemo ? undefined : handleShareInvite}
        pendingJoins={pendingJoins}
        notice={!roomConnected ? 'Reconnecting to the room...' : playerError?.message || roomError}
        onRecover={playerError ? ctxReloadPlayer : null}
        queue={queue}
        selectedId={currentQueueItemId}
        enableAudio={locallySleeping ? resumeLocalPlayback : !audioUnlocked ? () => isDemo ? setDemoUnlocked(true) : unlockAudio() : null}
        saavnAvailable={roomState?.saavnAvailable}
        track={currentTrack}
        duration={durationKnown ? durationSec : currentTrack?.durationSec || 0}
        playback={isDemo ? { playbackState: demoPlaying ? 'playing' : 'paused', anchorPositionMs: currentSec * 1000 } : roomState?.playback}
        getSyncedPositionMs={isDemo ? (playback) => playback.anchorPositionMs : getSyncedPositionMs}
        canControl={isDemo || canControlPlayback}
        onTogglePlay={handlePlayPause}
        onSeek={(sec) => {
          if (isDemo) setDemoTime(sec);
          else if (canControlPlayback) sendCommand('player:seek', { positionMs: Math.round(sec * 1000) });
        }}
        onReaction={(r) => { haptic(); (isDemo ? sendDemoReaction : sendReaction)(r); }}
        participants={stage ? stage.order.map(id => roomState.participants.find(p => p.id === id)).filter(Boolean) : lobbyParticipants}
        isDemo={isDemo}
      />
    </div>
  );
}
