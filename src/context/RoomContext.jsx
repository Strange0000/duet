import { audiusStream, loadRoomAudio } from '../services/roomAudio';
import { getRoomAppearance, getHomeTheme } from '../utils/appearance';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { INITIAL_TRACKS } from '../data/mockTracks';
import { LocalAudioPlayer } from '../players/LocalAudioPlayer';
import { RoomAudioPlayer, audioId, roomPlaybackSource } from '../players/SaavnPlayer';
import { SpotifyPlayer } from '../players/SpotifyPlayer';
import { preloadYouTubeAPI, usesAppleMobilePlayback, YouTubePlayer } from '../players/YouTubePlayer';
import { emitAck, generateCommandId, getSocket } from '../services/socketClient';
import { getHistoryKey } from '../services/historyClient';
import { accountSessionToken } from '../services/accountClient';
import { loadListenerProfile } from '../utils/listenerProfile';
import { backgroundAudio } from '../utils/backgroundAudio';
import { ClockSync } from '../utils/clockSync';
import { VOICE_DUCKING_KEY, readPref, writePref } from '../utils/localFeatures';
import { isAndroidApp } from '../utils/androidApp';
import { computeExpectedPositionMs, computePlaybackSignature, evaluateDriftCorrection, evaluateNativeStateMismatch, playerHasStarted, resolveNowPlayingDurationSec, resolvePlaybackStatus, shouldReapplyPlayback, shouldReportRealDuration } from '../utils/playbackSync';

export const RoomContext = createContext(null);

const SESSION_STORAGE_KEY = 'duet_active_session';
const VOLUME_STORAGE_KEY = 'duet_volume';
const DEFAULT_VOLUME = 0.85;
const OWN_REACTION_DURATION_MS = 2000;
const RECEIVED_REACTION_DURATION_MS = 4000;

// F2: server replies that mean "this socket is not adopted into the room
// (yet)" — transient during a refresh / reconnect, never a statement about
// the participant. Commands that hit one are retried once, and the user
// never sees the raw lookup text. Note the UNAUTHORIZED case: the server
// uses the same code for genuine permission failures ("Only the host can
// control playback"), so only the exact 'Participant not found' message
// counts as a membership error.
const isMembershipError = (res) =>
  res?.code === 'NOT_IN_ROOM' ||
  res?.code === 'PARTICIPANT_NOT_FOUND' ||
  (res?.code === 'UNAUTHORIZED' && res?.error === 'Participant not found');

// R3: how long the partner still counts as connected after their last
// observed traffic (player report, chat/reaction/typing, host command),
// even when the server's per-participant `connected` flag says otherwise.
const PARTNER_PRESENCE_GRACE_MS = 10000;

function loadStoredVolume() {
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    if (raw == null) return DEFAULT_VOLUME;
    const v = Number(raw);
    return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
}

function saveSession(data) {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

function clearSession() {
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

// Identifier of the media a player must actually have loaded for a track,
// per source — used both for the drift-loop "still on the previous track"
// guard and for deciding whether a real duration is safe to report (R5).
function expectedMediaId(track, source) {
  if (!track) return null;
  if (audioId(track)) return audioId(track);
  if (source === 'spotify' || source === 'audio') return track.spotifyUri || null;
  if (source === 'local') return track.id || null;
  return track.youtubeId || null;
}

export function RoomProvider({ children }) {
  const [roomState, setRoomState] = useState(null);
  const [session, setSession] = useState(null); // { roomCode, participantId, sessionToken, role }
  const [connectionStatus, setConnectionStatus] = useState('disconnected'); // 'disconnected' | 'connecting' | 'connected' | 'reconnecting'
  const [pendingApproval, setPendingApproval] = useState(null); // { roomCode, requestId }
  const [roomError, setRoomError] = useState(null);
  const [playerError, setPlayerError] = useState(null);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  // M3/M8: Duet volume control (UI subagent renders the slider).
  const [volume, setVolumeState] = useState(loadStoredVolume);
  const [muted, setMutedState] = useState(false);

  // Real sync telemetry
  const [syncMetrics, setSyncMetrics] = useState({
    rttMs: 0,
    clockOffsetMs: 0,
    driftMs: 0,
    reportedPositionMs: 0,
    expectedPositionMs: 0,
    correctionCount: 0,
    reconnectCount: 0,
    lastSyncedAtMs: null,
  });

  // Social state
  const [reactions, setReactions] = useState([]);
  const reactionTimers = useRef(new Set());
  const lastReactionRef = useRef(null);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const partnerTypingTimerRef = useRef(null);

  // R3: last time we saw partner-attributable traffic. The server flips a
  // participant's `connected` flag to false the instant their socket drops
  // and only re-marks it on a successful room:reconnect, so a transient
  // blip leaves the other side showing "Disconnected" long after the
  // partner's Next/Pause/chat are flowing again. We therefore track real
  // liveness separately and derive presence from flag + recent traffic.
  const [partnerLastSeenAtMs, setPartnerLastSeenAtMs] = useState(null);
  // R3: ticking clock that re-evaluates derived presence every 2s, so a
  // genuinely gone partner flips to disconnected once the grace window
  // expires even when no further room event arrives.
  const [presenceTickMs, setPresenceTickMs] = useState(0);

  const markPartnerSeen = useCallback(() => {
    setPartnerLastSeenAtMs(Date.now());
  }, []);

  const clockSyncRef = useRef(new ClockSync());
  const clockSyncInFlightRef = useRef(null);
  const playerRef = useRef(null);
  const playerInitVersionRef = useRef(0);
  const playerContainerRef = useRef(null);
  const lastCorrectionAtRef = useRef(0);
  const consecutiveDriftRef = useRef(0);
  const loadedTrackKeyRef = useRef(null);
  // Round 4: re-entrancy guard for applyPlaybackToPlayer. The B1 effect
  // fires on every room:state broadcast (~every second), and onError
  // resets the dedup signature — so during a recovery the effect can
  // re-enter applyPlaybackToPlayer while a previous invocation is still
  // awaiting recoverIfFailed()/initialize(). A concurrent invocation
  // could destroy a just-created player or double-issue the load. A
  // skipped invocation is safe: the next broadcast (~1s later) retries
  // it with the latest state.
  const applyInFlightRef = useRef(false);
  const pendingPlaybackRef = useRef(null);
  const roomStateRef = useRef(null);
  const sessionRef = useRef(null);
  // F2: whether THIS socket has been adopted into the room by the server
  // (room:join / room:reconnect / room:create ack, or a room:joined event).
  // After a refresh — or a mid-room socket drop + auto-reconnect — the
  // socket is connected but not yet adopted, and any command sent in that
  // window fails NOT_IN_ROOM / PARTICIPANT_NOT_FOUND. sendCommand waits for
  // this flag (bounded) before emitting, so a chat typed right after a
  // refresh is not lost to the adoption race.
  const adoptedRef = useRef(false);
  const audioUnlockedRef = useRef(false);
  const scheduledPlayTimerRef = useRef(null);
  // N-02: real player duration (ms) cached from player.getDuration(); the
  // stored duration can be wrong (e.g. 210s fallback for pasted URLs).
  const realDurationRef = useRef(0);
  const lastReportedDurationRef = useRef(0);
  // N-04: pending room:create promise, resolved by the room:created event.
  const pendingCreateRef = useRef(null);
  // R4: this tab's LOCAL player state — the ground truth for the status pill
  // and the Play/Pause button. Server playback state and the participants'
  // `buffering` flags lag socket events and go stale (guest showed "Paused"
  // while playing; host showed "Buffering" while progress advanced).
  const [playerState, setPlayerState] = useState('idle'); // 'idle' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ended'
  const playerStateRef = useRef('idle');
  // R4: last player position seen by the 1s poll, so a "buffering"/"paused"
  // reading can be overruled when the position is in fact advancing.
  const lastPlayerPositionRef = useRef(0);
  const advancingYoutubeSamplesRef = useRef(0);
  const nativeMismatchRef = useRef({ mismatch: null, count: 0, lastActionAtMs: 0 });
  // Bug 9: trackVersion this tab was last OBSERVED playing. A leader
  // native-pause only becomes a room pause for a track that actually
  // played here, so a Play command still loading (player paused/cued)
  // is never turned back into a room pause.
  const observedPlayingTrackVersionRef = useRef(null);
  // sendCommand is defined below the drift loop; the loop reaches it
  // through this ref (assigned every render, after its definition).
  const sendCommandRef = useRef(null);
  // R1: first-play stall watchdog — one retry, then a real error instead of
  // spinning on "Loading…" forever.
  const playWatchdogTimerRef = useRef(null);
  const monitorPlaybackRef = useRef(null);
  const playWatchdogAttemptRef = useRef(0);
  // R1 (follow-up): signature of the last playback state actually applied
  // to the player. The server re-broadcasts room:state ~every second (each
  // player:status report triggers one) and the effect below re-runs on
  // every broadcast — without this, applyPlaybackToPlayer re-issued
  // play()/seek() every second, restarting the YouTube load each time so a
  // first Play never finished buffering, and it cleared the stall watchdog
  // before it could ever fire.
  const lastAppliedPlaybackRef = useRef(null);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);

  roomStateRef.current = roomState;
  sessionRef.current = session;
  audioUnlockedRef.current = audioUnlocked;
  volumeRef.current = volume;
  mutedRef.current = muted;

  const myParticipant = useMemo(() => {
    if (!roomState || !session) return null;
    return roomState.participants.find((p) => p.id === session.participantId) || null;
  }, [roomState, session]);

  const partnerParticipant = useMemo(() => {
    if (!roomState || !session) return null;
    return roomState.participants.find((p) => p.id !== session.participantId) || null;
  }, [roomState, session]);

  // R3: derived presence for the partner. The server flag wins when it says
  // connected; when it says disconnected we still show connected while the
  // partner's own traffic arrived within the grace window — their actions
  // arriving proves their socket is live, whatever the stale flag says.
  // presenceTickMs (a Date.now() snapshot refreshed every 2s) makes this
  // re-evaluate as the window expires, so a truly gone partner eventually
  // flips to disconnected without needing another room event.
  const partnerConnected = useMemo(() => {
    if (!partnerParticipant) return false;
    if (partnerParticipant.connected) return true;
    if (partnerLastSeenAtMs == null) return false;
    return presenceTickMs - partnerLastSeenAtMs <= PARTNER_PRESENCE_GRACE_MS;
  }, [partnerParticipant, partnerLastSeenAtMs, presenceTickMs]);

  const currentTrack = useMemo(() => {
    if (!roomState) return null;
    const found = roomState.queue.find((q) => q.queueItemId === roomState.currentQueueItemId);
    return found?.track || roomState.queue[0]?.track || null;
  }, [roomState]);

  // M5: human-readable sync status for the sync pill (UI subagent renders it).
  // R4: derived from the LOCAL player state first (resolvePlaybackStatus) —
  // the server's playback state and the participants' `buffering` flags lag
  // socket events and showed "Paused" while this tab was playing and
  // "Buffering" while progress advanced. Server state is only the fallback
  // while the local player has no live state yet (idle / ready).
  const syncStatus = useMemo(() => {
    const participants = roomState?.participants || [];
    const peers = participants.filter((p) => session && p.id !== session.participantId && p.connected);
    const me = participants.find((p) => p.id === session?.participantId);
    const now = clockSyncRef.current.estimateServerNowMs();
    // Compare samples on the same clock. A peer whose timer stopped reporting
    // cannot count as synced while the room is playing.
    const largestPeerDrift = peers.reduce((largest, peer) => {
      // Older room servers report a position without a timestamp.
      if (!('positionReportedAtMs' in peer)) {
        return Math.max(largest, Math.abs(syncMetrics.reportedPositionMs - (peer.reportedPositionMs ?? 0)));
      }
      const age = now - peer.positionReportedAtMs;
      if (!peer.positionReportedAtMs || age > 3500) return Infinity;
      const peerPosition = peer.reportedPositionMs + Math.max(0, age);
      return Math.max(largest, Math.abs(syncMetrics.reportedPositionMs - peerPosition));
    }, 0);
    return resolvePlaybackStatus({
      playerState,
      serverPlaybackState: roomState?.playback?.playbackState,
      participantsBuffering: peers.some((p) => p.buffering) || Boolean(me?.buffering),
      driftMs: syncMetrics.driftMs,
      hasPartner: peers.length > 0,
      partnerReady: peers.every((peer) => peer.ready),
      meReady: me ? !!me.ready : participants.length < 2,
      hasRoomState: !!roomState,
      partnerDriftMs: peers.length ? largestPeerDrift : null,
      // Bug 6: relaxed in-sync window is Android-only.
      relaxedSync: isAndroidApp(),
    });
  }, [roomState, session, syncMetrics.driftMs, syncMetrics.reportedPositionMs, playerState, presenceTickMs]);

  // M3: volume / mute controls (UI subagent renders the slider).
  const [sleepTimer, setSleepTimer] = useState(null);
  const [locallySleeping, setLocallySleeping] = useState(false);
  const sleepTimerRef = useRef(null);
  const sleepFadeRef = useRef(null);
  const sleepingRef = useRef(false);
  const gainRef = useRef(1);
  const voiceGainRef = useRef(1);

  const applySleepGain = useCallback((gain) => {
    gainRef.current = gain;
    playerRef.current?.setVolume?.(volumeRef.current * gain * voiceGainRef.current)?.catch?.(() => {});
  }, []);

  // v0.3.7: voice ducking is a persisted per-device preference (default on,
  // matching the previous always-on behaviour). Turning it off restores
  // full music volume immediately, even mid-sentence.
  const [voiceDuckingEnabled, setVoiceDuckingEnabledState] = useState(() => readPref(VOICE_DUCKING_KEY, true));
  const voiceDuckingEnabledRef = useRef(voiceDuckingEnabled);
  const setVoiceDucking = useCallback((speaking) => {
    voiceGainRef.current = speaking && voiceDuckingEnabledRef.current ? 0.55 : 1;
    applySleepGain(gainRef.current);
  }, [applySleepGain]);
  const setVoiceDuckingEnabled = useCallback((enabled) => {
    voiceDuckingEnabledRef.current = Boolean(enabled);
    setVoiceDuckingEnabledState(Boolean(enabled));
    writePref(VOICE_DUCKING_KEY, Boolean(enabled));
    if (!enabled) { voiceGainRef.current = 1; applySleepGain(gainRef.current); }
  }, [applySleepGain]);

  const changeSleepTimer = useCallback((option) => {
    clearInterval(sleepFadeRef.current);
    sleepFadeRef.current = null;
    applySleepGain(1);
    const timer = option === 'end' ? { option, trackVersion: roomStateRef.current?.playback?.trackVersion }
      : option ? { option, deadline: Date.now() + option * 60000 } : null;
    sleepTimerRef.current = timer;
    setSleepTimer(timer);
  }, [applySleepGain]);

  const sleepLocally = useCallback(() => {
    if (!sleepTimerRef.current || sleepingRef.current) return;
    clearInterval(sleepFadeRef.current);
    sleepFadeRef.current = null;
    sleepTimerRef.current = null;
    setSleepTimer(null);
    sleepingRef.current = true;
    setLocallySleeping(true);
    // Send the yield before pausing. The server only honors it from the driver.
    emitAck('player:status', { sleepYield: true }).catch(() => {});
    for (const timer of [scheduledPlayTimerRef, playWatchdogTimerRef]) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const player = playerRef.current;
    void Promise.resolve(player?.pause()).catch(() => {}).finally(() => applySleepGain(1));
    backgroundAudio.setPlaying(false);
  }, [applySleepGain]);

  useEffect(() => {
    if (!sleepTimer?.deadline) return;
    const timeout = setTimeout(() => {
      const fadeStart = Date.now();
      applySleepGain(1);
      sleepFadeRef.current = setInterval(() => {
        const gain = Math.max(0, 1 - (Date.now() - fadeStart) / 5000);
        applySleepGain(gain);
        if (gain === 0) sleepLocally();
      }, 100);
    }, Math.max(0, sleepTimer.deadline - Date.now()));
    return () => {
      clearTimeout(timeout);
      clearInterval(sleepFadeRef.current);
    };
  }, [applySleepGain, sleepLocally, sleepTimer]);

  useEffect(() => {
    if (sleepTimer?.option !== 'end') return;
    const updateGain = () => {
      if (sleepTimerRef.current !== sleepTimer) return;
      const room = roomStateRef.current;
      const playback = room?.playback;
      if (playback?.playbackState !== 'playing' || !playback.durationMs ||
          room.queue.at(-1)?.queueItemId !== room.currentQueueItemId) {
        if (gainRef.current !== 1) applySleepGain(1);
        return;
      }
      const position = computeExpectedPositionMs(playback, clockSyncRef.current.estimateServerNowMs());
      const gain = Math.min(1, Math.max(0, (playback.durationMs - position) / 5000));
      if (gainRef.current !== gain) applySleepGain(gain);
    };
    const interval = setInterval(updateGain, 100);
    return () => clearInterval(interval);
  }, [applySleepGain, sleepTimer]);

  const setVolume = useCallback((v) => {
    const clamped = Math.max(0, Math.min(1, Number(v) || 0));
    setVolumeState(clamped);
    volumeRef.current = clamped;
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage errors
    }
    playerRef.current?.setVolume?.(clamped * gainRef.current * voiceGainRef.current)?.catch?.(() => {});
  }, []);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    setMutedState(next);
    mutedRef.current = next;
    playerRef.current?.setMuted?.(next)?.catch?.(() => {});
  }, []);

  const clearRoomError = useCallback(() => {
    setRoomError(null);
  }, []);

  // N-25: fresh position straight from the player, not the 1s syncMetrics.
  const getCurrentPositionMs = useCallback(async () => {
    const player = playerRef.current;
    if (player && typeof player.getPosition === 'function') {
      try {
        return await player.getPosition();
      } catch {
        // Fall through to the last reported position
      }
    }
    return syncMetrics.reportedPositionMs;
  }, [syncMetrics.reportedPositionMs]);

  // N-02/B2: report the player's real duration to the server when it
  // differs from the stored duration by >2s. Only sends when the value
  // changed by >2s since the last report, so it never spams. R5: only ever
  // reports when the player is confirmed to be on the expected media —
  // shouldReportRealDuration refuses a duration read while the player is
  // still on the previous track (or its media is unknown).
  // Round 4 (a): also requires the player to have actually STARTED the
  // expected video. On an errored player getVideoUrl() still returns the
  // failed video's URL (loadedId matches) while getDuration() returns
  // that video's YouTube length, which differs from the stored one —
  // and the server overwrote the queue item's duration after failures
  // (Instant Crush 05:37 → 05:40, The Less I Know The Better 03:36 →
  // 05:43 in the round-3 re-test).
  const reportRealDuration = useCallback((realDurationMs, playback, { loadedId, expectedId, playerStarted = true } = {}) => {
    if (!realDurationMs || realDurationMs <= 0 || !playback) return;
    if (
      !shouldReportRealDuration({
        loadedId,
        expectedId,
        realDurationMs,
        storedMs: playback.durationMs || 0,
        lastReportedMs: lastReportedDurationRef.current || 0,
        playerStarted,
      })
    ) {
      return;
    }
    realDurationRef.current = realDurationMs;
    lastReportedDurationRef.current = realDurationMs;
    emitAck('player:duration', {
      durationMs: Math.round(realDurationMs),
      trackVersion: playback.trackVersion,
    }).catch(() => {});
  }, []);

  const runClockSync = useCallback(() => {
    if (clockSyncInFlightRef.current) return clockSyncInFlightRef.current;
    clockSyncInFlightRef.current = clockSyncRef.current.sync(
      (payload) => emitAck('sync:ping', payload, 3000),
      5
    ).then((metrics) => {
      setSyncMetrics((prev) => ({
        ...prev,
        rttMs: metrics.rttMs,
        clockOffsetMs: metrics.clockOffsetMs,
        lastSyncedAtMs: metrics.lastSyncedAtMs,
      }));
    }).finally(() => {
      clockSyncInFlightRef.current = null;
    });
    return clockSyncInFlightRef.current;
  }, []);

  const getPlaybackLeadMs = useCallback(() => {
    const participants = roomStateRef.current?.participants || [];
    if (participants.filter((participant) => participant.connected).length < 2) return 0;
    const rttMs = clockSyncRef.current.getMetrics().rttMs;
    return Math.min(250, Math.max(80, rttMs + 55));
  }, []);

  // R6: adopt the room's playback position the moment a room state is
  // received on join/rejoin — before any audio-unlock tap. The progress UI
  // reads syncMetrics.reportedPositionMs (the player's position, still 0
  // before unlock), so seed it from the authoritative playback anchor
  // here; a paused room rejoining at 00:55 shows 00:55 immediately.
  const seedPositionFromPlayback = useCallback((playback) => {
    if (!playback) return;
    const expectedMs = computeExpectedPositionMs(
      playback,
      clockSyncRef.current.estimateServerNowMs()
    );
    setSyncMetrics((prev) => ({
      ...prev,
      reportedPositionMs: Math.round(expectedMs),
      expectedPositionMs: Math.round(expectedMs),
      driftMs: 0,
    }));
  }, []);

  // R6: re-fetch the authoritative room snapshot after adopting a room.
  // Broadcasts (e.g. a theme change) that landed while this socket was
  // mid-reconnect can be missed; the snapshot heals that, so the adopted
  // theme/position is the room's current one, not a stale join-time copy.
  // A snapshot older than the state we already hold is ignored, and a
  // failure is best-effort — the adopted join state stays usable.
  const refreshRoomStateFromServer = useCallback(async () => {
    try {
      const res = await emitAck('sync:request', {}, 10000);
      const next = res?.state;
      if (!next) return;
      const current = roomStateRef.current;
      if (current && (next.roomCode !== current.roomCode ||
          (next.roomVersion ?? 0) < (current.roomVersion ?? 0))) return;
      if (!adoptedRef.current) return;
      setRoomState(next);
      if (!audioUnlockedRef.current || next.playback?.trackVersion !== current?.playback?.trackVersion) {
        seedPositionFromPlayback(next.playback);
      }
    } catch {
      // Best-effort only — the adopted join state is still usable.
    }
  }, [seedPositionFromPlayback]);

  // Apply authoritative playback state to local player
  // Round 4: the inner implementation; the exported applyPlaybackToPlayer
  // below serializes it (see applyInFlightRef) so concurrent invocations
  // during a recovery cannot destroy each other's fresh player instance.
  const applyPlaybackToPlayerInner = useCallback(
    async (playback, track) => {
      if (sleepingRef.current) return;
      const timer = sleepTimerRef.current;
      if (timer?.option === 'end' && playback?.endedQueueTrackVersion >= timer.trackVersion) {
        sleepLocally();
        return;
      }
      const player = playerRef.current;
      if (!player || !playback || !track) return;

      if ((player instanceof RoomAudioPlayer ? player.source : null) !==
          (audioId(track) ? roomPlaybackSource(track) : null)) return;
      const isLocalAudio = player instanceof LocalAudioPlayer;
      const isYouTube = player instanceof YouTubePlayer;
      const appleMobile = isYouTube && usesAppleMobilePlayback();
      if (isLocalAudio && playback.durationMs > 0) player.setDuration(playback.durationMs);

      const trackKey = `${track.id}:${playback.trackVersion}`;
      const signature = computePlaybackSignature(track, playback);
      // R1 (follow-up): the same playback command re-broadcast? room:state
      // arrives ~every second and re-runs the effect that calls this, so
      // without this check every broadcast re-issued play()/seek() — each
      // one restarted the YouTube load, so a first Play never finished
      // buffering, and each one cleared the stall watchdog before it could
      // fire. Only re-apply when the player is actually in the wrong state.
      // A scheduled play already queued is never disturbed either.
      if (
        loadedTrackKeyRef.current === trackKey &&
        lastAppliedPlaybackRef.current === signature
      ) {
        if (scheduledPlayTimerRef.current) return;
        let liveState = null;
        try {
          liveState = await player.getState();
        } catch {
          liveState = null;
        }
        if (
          !shouldReapplyPlayback({
            signature,
            lastSignature: lastAppliedPlaybackRef.current,
            trackKey,
            lastTrackKey: loadedTrackKeyRef.current,
            livePlayerState: liveState,
            playbackState: playback.playbackState,
          })
        ) {
          return;
        }
        // Else fall through: the player is paused while the room plays (or
        // playing while the room is paused) and genuinely needs the command.
      }
      lastAppliedPlaybackRef.current = signature;

      // Cancel any pending scheduled play so a stale timeout cannot
      // seek + play on an old state after a newer one arrives.
      if (scheduledPlayTimerRef.current) {
        clearTimeout(scheduledPlayTimerRef.current);
        scheduledPlayTimerRef.current = null;
      }
      // A newer playback state supersedes any stall watch on the old one.
      if (playWatchdogTimerRef.current) {
        clearTimeout(playWatchdogTimerRef.current);
        playWatchdogTimerRef.current = null;
      }
      playWatchdogAttemptRef.current = 0;
      advancingYoutubeSamplesRef.current = 0;

      const isCurrentPlayback = () => !sleepingRef.current && playerRef.current === player &&
        lastAppliedPlaybackRef.current === signature &&
        computePlaybackSignature(track, roomStateRef.current?.playback) === signature;

      const armStallWatchdog = (anchorMs) => {
        if (playWatchdogTimerRef.current || playWatchdogAttemptRef.current >= 2 || !isCurrentPlayback()) return;
        let bufferedFraction = isYouTube ? player.getBufferedFraction() : 0;
        const check = async () => {
          playWatchdogTimerRef.current = null;
          if (!isCurrentPlayback() || document.hidden || (!appleMobile && !audioUnlockedRef.current)) return;

          const [playerStatus, position] = await Promise.all([
            player.getState().catch(() => 'idle'),
            player.getPosition().catch(() => anchorMs),
          ]);
          if (!isCurrentPlayback() || document.hidden || playerStatus === 'error' || playerStatus === 'ended' ||
              (!audioUnlockedRef.current && (!appleMobile || playerStatus !== 'buffering'))) return;

          const loadedFraction = isYouTube ? player.getBufferedFraction() : 0;
          if (position - anchorMs >= 500 || loadedFraction > bufferedFraction + 0.001) {
            anchorMs = position;
            bufferedFraction = loadedFraction;
            if (playerStatus !== 'playing') {
              playWatchdogTimerRef.current = setTimeout(check, appleMobile ? 12000 : 7500);
            }
            return;
          }

          if (playWatchdogAttemptRef.current === 0) {
            playWatchdogAttemptRef.current = 1;
            if (isYouTube && audioUnlockedRef.current) {
              if (!appleMobile || !player.retrySlowPlayback()) {
                const latest = roomStateRef.current.playback;
                anchorMs = computeExpectedPositionMs(latest, clockSyncRef.current.estimateServerNowMs());
                player.restartPlayback(anchorMs);
              }
            } else if (!isYouTube) {
              await player.play().catch(() => {});
            }
            if (isCurrentPlayback()) {
              clearTimeout(playWatchdogTimerRef.current);
              playWatchdogTimerRef.current = setTimeout(check, appleMobile ? 12000 : 7500);
            }
            return;
          }

          playWatchdogAttemptRef.current = 2;
          setPlayerError({
            code: 'PLAY_STALLED',
            message: appleMobile
              ? 'Video playback stalled on this phone. Tap Resume video to rejoin at the current position.'
              : 'Playback is stalled. Try Reload player, or skip this track.',
          });
        };
        playWatchdogTimerRef.current = setTimeout(check, appleMobile ? 12000 : 5000);
      };
      monitorPlaybackRef.current = playback.playbackState === 'playing' ? armStallWatchdog : null;

      let estimatedNow = clockSyncRef.current.estimateServerNowMs();
      const switching = loadedTrackKeyRef.current !== trackKey;
      const scheduledSwitch = switching && playback.playbackState === 'playing' &&
        playback.effectiveAtServerMs > estimatedNow && audioUnlockedRef.current;
      // YouTube starts immediately on loadVideoById. Stop the old recording,
      // wait for the shared clock, then load at the actual elapsed position.
      if (scheduledSwitch && isYouTube) {
        await player.pause().catch(() => {});
        const wait = playback.effectiveAtServerMs - clockSyncRef.current.estimateServerNowMs();
        if (wait > 0) await new Promise(resolve => setTimeout(resolve, Math.min(300, wait)));
        if (!isCurrentPlayback()) return;
        estimatedNow = clockSyncRef.current.estimateServerNowMs();
      }
      let expectedMs = computeExpectedPositionMs(playback, estimatedNow);

      if (loadedTrackKeyRef.current !== trackKey) {
        loadedTrackKeyRef.current = trackKey;
        lastCorrectionAtRef.current = 0;
        consecutiveDriftRef.current = 0;
        lastPlayerPositionRef.current = expectedMs;
        realDurationRef.current = 0;
        lastReportedDurationRef.current = 0;
        setPlayerError(null);
        // E-25: immediately reset sync metrics so scrubber and clock show 00:00 (expectedMs)
        // on track switch without lingering on the previous track's position.
        setSyncMetrics((prev) => ({
          ...prev,
          reportedPositionMs: Math.round(expectedMs),
          expectedPositionMs: Math.round(expectedMs),
          driftMs: 0,
        }));
        // B1: pass shouldPlay so YouTube uses loadVideoById (loads AND plays)
        // instead of cueVideoById (loads paused, losing the immediate play()).
        const shouldPlay = playback.playbackState === 'playing' && audioUnlockedRef.current;
        const trackToLoad = isLocalAudio && playback.durationMs > 0
          ? { ...track, durationSec: playback.durationMs / 1000 }
          : track;
        // Audio URLs can resolve after the scheduled start. Load paused and
        // recalculate position after resolution so slow clients catch up.
        const prepareAudio = shouldPlay && !isYouTube && Boolean(scheduledSwitch || roomStateRef.current?.karaoke);
        await player.loadTrack(trackToLoad, expectedMs, shouldPlay && !prepareAudio);
        // R5: do NOT report the real duration here — loadTrack returns
        // before the new video finishes loading, so getDuration() still
        // returns the PREVIOUS track's length and would corrupt the new
        // track's duration server-side. The 1s drift loop reports it once
        // the player is confirmed to be on the new track.
        if (shouldPlay && !prepareAudio && await player.getState() !== 'error' && playerRef.current === player) {
          armStallWatchdog(expectedMs);
        }
        // B1 (follow-up): loadVideoById is asynchronous — the new video has
        // NOT finished loading when loadTrack returns. The seek/play sync
        // below would therefore operate on the OLD video still loaded in the
        // player (seeking it to the new track's position and pinning it
        // there), which is exactly why Next left the old song playing for
        // minutes. loadVideoById already plays the new video at the right
        // start position, so return here and let the drift loop fine-tune
        // the position once the new video is actually loaded.
        if (!prepareAudio || !isCurrentPlayback() || await player.getState() === 'error') return;
        estimatedNow = clockSyncRef.current.estimateServerNowMs();
        expectedMs = computeExpectedPositionMs(playback, estimatedNow);
      }

      if (!isCurrentPlayback()) return;
      if (playback.playbackState === 'playing' && !audioUnlockedRef.current) return;

      if (playback.playbackState === 'playing') {
        const delayMs =
          typeof playback.effectiveAtServerMs === 'number'
            ? Math.max(0, playback.effectiveAtServerMs - estimatedNow)
            : 0;

        const start = async (positionMs) => {
          if (!isCurrentPlayback() || !audioUnlockedRef.current) return;
          if (player instanceof YouTubePlayer) {
            await player.play(positionMs);
          } else {
            const currentPos = await player.getPosition();
            if (!isCurrentPlayback()) return;
            const toleranceMs = roomStateRef.current?.karaoke ? 80 : 450;
            if (Math.abs(currentPos - positionMs) > toleranceMs) await player.seek(positionMs);
            if (!isCurrentPlayback()) return;
            await player.play();
          }
          if (await player.getState() !== 'error') armStallWatchdog(positionMs);
        };

        if (delayMs > 20 && delayMs < 3000) {
          scheduledPlayTimerRef.current = setTimeout(() => {
            scheduledPlayTimerRef.current = null;
            const now = clockSyncRef.current.estimateServerNowMs();
            start(computeExpectedPositionMs(playback, now)).catch(() => {});
          }, delayMs);
        } else {
          await start(expectedMs);
        }
      } else {
        await player.pause();
        const currentPos = await player.getPosition();
        if (Math.abs(currentPos - expectedMs) > 250) {
          await player.seek(expectedMs);
        }
      }
    },
    [sleepLocally]
  );

  const applyPlaybackToPlayer = useCallback(
    async (playback, track) => {
      pendingPlaybackRef.current = { playback, track };
      if (applyInFlightRef.current) return;
      applyInFlightRef.current = true;
      try {
        while (pendingPlaybackRef.current) {
          const next = pendingPlaybackRef.current;
          pendingPlaybackRef.current = null;
          await applyPlaybackToPlayerInner(next.playback, next.track).catch(() => {});
        }
      } finally {
        applyInFlightRef.current = false;
      }
    },
    [applyPlaybackToPlayerInner]
  );

  // Initialize / switch player adapter when source or container changes
  const initPlayerForSource = useCallback(
    async (source, containerEl) => {
      const wantsYouTube = source === 'youtube';
      const version = ++playerInitVersionRef.current;
      const isCurrent = () => version === playerInitVersionRef.current;
      playerContainerRef.current = containerEl;
      const previousPlayer = playerRef.current;
      playerRef.current = null;
      loadedTrackKeyRef.current = null;
      lastAppliedPlaybackRef.current = null;
      for (const timer of [scheduledPlayTimerRef, playWatchdogTimerRef]) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      if (previousPlayer) await previousPlayer.destroy();
      if (!isCurrent() || (wantsYouTube && !containerEl)) return;

      const callbacks = {
        onReady: () => {
          if (!isCurrent()) return;
          playerStateRef.current = 'ready';
          setPlayerState('ready');
          if (sessionRef.current) {
            emitAck('player:ready', { ready: true }).catch(() => {});
          }
        },
        onStateChange: (state) => {
          if (!isCurrent()) return;
          if (sleepingRef.current && state === 'playing') {
            playerRef.current?.pause().catch(() => {});
            return;
          }
          // R4: the local player is the ground truth for the status pill /
          // Play button — record it here (and in the 1s poll) instead of
          // relying on the server's lagging buffering/paused flags.
          playerStateRef.current = state;
          setPlayerState(state);
          if (state === 'playing') {
            // The user may press the native YouTube play control after an
            // autoplay block. Resume this listener's drift checks as well.
            if (wantsYouTube && !audioUnlockedRef.current) {
              audioUnlockedRef.current = true;
              setAudioUnlocked(true);
            }
            setPlayerError((error) => error?.code === 'PLAY_STALLED' ? error : null);
          }
          if (state !== 'playing') advancingYoutubeSamplesRef.current = 0;
          if (state === 'buffering' && (
            audioUnlockedRef.current || (wantsYouTube && usesAppleMobilePlayback())
          )) {
            monitorPlaybackRef.current?.(lastPlayerPositionRef.current);
          }
          if (
            state === 'paused' &&
            typeof document !== 'undefined' &&
            document.hidden &&
            roomStateRef.current?.playback?.playbackState === 'playing' &&
            audioUnlockedRef.current
          ) {
            // Keep audio playing when the mobile browser is minimized or backgrounded
            setTimeout(() => {
              if (!isCurrent() || sleepingRef.current) return;
              // N-33: re-check hidden INSIDE the timeout — if the tab is still
              // hidden, do not retry (otherwise this loops while backgrounded).
              if (typeof document !== 'undefined' && document.hidden) return;
              if (roomStateRef.current?.playback?.playbackState === 'playing') {
                playerRef.current?.play().catch(() => {});
              }
            }, 80);
          }
          if (sessionRef.current) {
            const playback = roomStateRef.current?.playback;
            const trackKey = playback && `${playback.trackId}:${playback.trackVersion}`;
            const matchingTrack = trackKey && loadedTrackKeyRef.current === trackKey;
            if (state === 'playing' && matchingTrack) {
              playerRef.current?.getDuration().then((duration) => {
                if (duration > 0 && isCurrent() && loadedTrackKeyRef.current === trackKey) {
                  realDurationRef.current = duration;
                }
              }).catch(() => {});
            }
            emitAck('player:status', {
              buffering: state === 'buffering',
              ...(state === 'playing' && matchingTrack ? { startedTrackVersion: playback.trackVersion } : {}),
            }).catch(() => {});
          }
        },
        onEnded: () => {
          if (!isCurrent() || sleepingRef.current) return;
          const st = roomStateRef.current;
          const track = st?.queue.find((item) => item.queueItemId === st.currentQueueItemId)?.track;
          if (!track || st.playback?.playbackState !== 'playing' ||
              loadedTrackKeyRef.current !== `${track.id}:${st.playback.trackVersion}`) return;
          if (sleepTimerRef.current?.option === 'end' && st.queue.at(-1)?.queueItemId === st.currentQueueItemId) {
            sleepLocally();
            return;
          }
          const duration = Math.round(realDurationRef.current);
          emitAck('player:status', {
            endedTrackVersion: st.playback.trackVersion,
            ...(duration >= 15000 && duration <= 43200000 ? { endedDurationMs: duration } : {}),
          }).catch(() => {});
        },
        onAutoplayBlocked: () => {
          if (!isCurrent()) return;
          clearTimeout(playWatchdogTimerRef.current);
          playWatchdogTimerRef.current = null;
          audioUnlockedRef.current = false;
          setAudioUnlocked(false);
        },
        onError: (err) => {
          if (!isCurrent()) return;
          setPlayerError(err);
          // F1: a failed load must not stay "already applied" in the dedup:
          // the next effect run has to re-issue the load (on a recovered
          // player), not conclude the command is done. Reset the applied
          // signature; the track key stays (same track), so the effect
          // re-applies via play(), which recovers the player if needed.
          lastAppliedPlaybackRef.current = null;
          // F1: an embedding-disabled / removed video will never play — the
          // specific error is already shown, so the stall watchdog must not
          // overwrite it with a generic "Playback didn't start" after its
          // retry. (Non-embed errors keep the watchdog's one retry.)
          if (err?.isEmbedBlocked && playWatchdogTimerRef.current) {
            clearTimeout(playWatchdogTimerRef.current);
            playWatchdogTimerRef.current = null;
            playWatchdogAttemptRef.current = 0;
          }
        },
      };

      const adapter = source === 'saavn' ? new RoomAudioPlayer(callbacks)
        : source === 'audius' ? new RoomAudioPlayer(callbacks, { resolve: audiusStream }, source)
        : source === 'upload' ? new RoomAudioPlayer(callbacks, {
          resolve: (id, signal) => loadRoomAudio(sessionRef.current, id, signal),
        }, source)
        : wantsYouTube
        ? new YouTubePlayer(callbacks)
        : source === 'spotify' || source === 'audio'
          ? new SpotifyPlayer(callbacks)
          : new LocalAudioPlayer(callbacks);

      try {
        await adapter.initialize(containerEl);
        if (!isCurrent()) {
          await adapter.destroy();
          return;
        }
        playerRef.current = adapter;
        if (adapter instanceof SpotifyPlayer || (adapter instanceof LocalAudioPlayer && adapter.needsAudioGesture())) {
          audioUnlockedRef.current = false;
          setAudioUnlocked(false);
        }
        // M3: apply the stored volume/muted state to the new player.
        try {
          await adapter.setVolume?.(volumeRef.current * gainRef.current * voiceGainRef.current);
          if (mutedRef.current) await adapter.setMuted?.(true);
        } catch {
          // Ignore — volume can be re-applied later via setVolume/toggleMute
        }
        if (!isCurrent()) return false;
        setPlayerError(null);

        const st = roomStateRef.current;
        const trk =
          st?.queue?.find((q) => q.queueItemId === st.currentQueueItemId)?.track ||
          st?.queue?.[0]?.track;
        if (st?.playback && trk) {
          await applyPlaybackToPlayer(st.playback, trk);
        }
        return isCurrent();
      } catch (err) {
        if (playerRef.current !== adapter) await adapter.destroy();
        if (isCurrent()) {
          playerStateRef.current = 'error';
          setPlayerState('error');
          setPlayerError({ code: 'INIT_FAILED', message: err.message });
        }
        return false;
      }
    },
    [applyPlaybackToPlayer]
  );

  // N-04: adopt a room from a room:create ack or a room:created event.
  const adoptCreatedRoom = useCallback(
    async (res) => {
      if (!res?.ok) return res;
      const nextSession = {
        roomCode: res.roomCode,
        participantId: res.participantId,
        sessionToken: res.sessionToken,
        role: res.role,
      };
      setSession(nextSession);
      saveSession(nextSession);
      // F2: this socket is adopted from here on — commands may be sent.
      adoptedRef.current = true;
      setRoomState(res.state);
      seedPositionFromPlayback(res.state?.playback);
      setAudioUnlocked(true);
      runClockSync();
      return res;
    },
    [runClockSync, seedPositionFromPlayback]
  );

  const showReaction = useCallback((reaction, durationMs) => {
    setReactions((previous) => [...previous.slice(-11), { ...reaction, durationMs }]);
    const timer = setTimeout(() => {
      reactionTimers.current.delete(timer);
      setReactions((previous) => previous.filter(({ id }) => id !== reaction.id));
    }, durationMs);
    reactionTimers.current.add(timer);
  }, []);

  const clearReactionTimers = useCallback(() => {
    reactionTimers.current.forEach(clearTimeout);
    reactionTimers.current.clear();
  }, []);

  useEffect(() => clearReactionTimers, [clearReactionTimers]);

  const sendReaction = useCallback((emoji) => {
    const session = sessionRef.current;
    const socket = getSocket();
    if (!session || !adoptedRef.current || !socket.connected) return;
    const now = performance.now();
    const last = lastReactionRef.current;
    if (last?.roomCode === session.roomCode && now - last.time < 1000) return;
    lastReactionRef.current = { roomCode: session.roomCode, time: now };
    showReaction({ id: generateCommandId(), roomCode: session.roomCode, emoji }, OWN_REACTION_DURATION_MS);
    socket.emit('room:reaction', { emoji });
  }, [showReaction]);

  const resetRoom = useCallback(() => {
    clearInterval(sleepFadeRef.current);
    sleepTimerRef.current = null;
    sleepingRef.current = false;
    gainRef.current = 1;
    voiceGainRef.current = 1;
    setSleepTimer(null);
    setLocallySleeping(false);
    adoptedRef.current = false;
    sessionRef.current = null;
    roomStateRef.current = null;
    playerInitVersionRef.current += 1;
    pendingPlaybackRef.current = null;
    monitorPlaybackRef.current = null;
    for (const timer of [scheduledPlayTimerRef, playWatchdogTimerRef]) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const player = playerRef.current;
    playerRef.current = null;
    player?.destroy().catch(() => {});
    loadedTrackKeyRef.current = null;
    lastAppliedPlaybackRef.current = null;
    audioUnlockedRef.current = false;
    playerStateRef.current = 'idle';
    setPlayerState('idle');
    setAudioUnlocked(false);
    setPlayerError(null);
    setPendingApproval(null);
    clearReactionTimers();
    lastReactionRef.current = null;
    setReactions([]);
    backgroundAudio.destroy();
    clearSession();
    setSession(null);
    setRoomState(null);
  }, [clearReactionTimers]);

  useEffect(() => {
    if (!session || connectionStatus !== 'connected' || !adoptedRef.current) return;
    const key = getHistoryKey();
    if (key) getSocket().emit('history:identify', { key });
  }, [session, connectionStatus]);

  // Setup Socket.IO listeners
  useEffect(() => {
    const socket = getSocket();

    const onConnect = () => {
      const cur = sessionRef.current;
      setConnectionStatus(cur ? 'reconnecting' : 'connected');
      if (cur) runClockSync();
      // Initial invite navigation restores its session through room:join.
      // An already-mounted room re-adopts its socket after a network drop.
      if (cur?.roomCode && cur?.sessionToken) {
        const socketId = socket.id;
        const isCurrentConnection = () => socket.connected && socket.id === socketId &&
          sessionRef.current?.sessionToken === cur.sessionToken;
        const reconnect = async () => {
          let result;
          for (let attempt = 0; attempt < 2 && isCurrentConnection(); attempt += 1) {
            result = await emitAck('room:reconnect', {
              roomCode: cur.roomCode,
              sessionToken: cur.sessionToken,
            }, 8000).catch(() => null);
            if (result || adoptedRef.current) break;
          }
          if (!isCurrentConnection()) return;
          if (result?.ok) {
            const nextSession = {
              roomCode: result.roomCode,
              participantId: result.participantId,
              sessionToken: result.sessionToken,
              role: result.role,
            };
            setSession(nextSession);
            saveSession(nextSession);
            adoptedRef.current = true;
            if (sleepingRef.current) emitAck('player:status', { sleepYield: true }).catch(() => {});
            setConnectionStatus('connected');
            setRoomState(result.state);
            seedPositionFromPlayback(result.state?.playback);
            refreshRoomStateFromServer();
            runClockSync();
            const track = result.state?.queue?.find((item) => item.queueItemId === result.state.currentQueueItemId)?.track;
            if (result.state?.playback && track) await applyPlaybackToPlayer(result.state.playback, track);
          } else if (!adoptedRef.current) {
            const expired = ['INVALID_SESSION', 'ROOM_NOT_FOUND', 'PARTICIPANT_NOT_FOUND'].includes(result?.code);
            resetRoom();
            setConnectionStatus('connected');
            setRoomError(expired
              ? 'Your room session expired. Rejoin the room or start a new one.'
              : 'Could not reconnect to the room. Try joining again.');
          }
        };
        reconnect().catch(() => {});
      }
    };

    const onDisconnect = () => {
      setPendingApproval(pending => pending && !pending.declined && !pending.ended
        ? { ...pending, interrupted: true } : pending);
      if (!sessionRef.current) return;
      setConnectionStatus('reconnecting');
      // F2: this socket is no longer adopted — the server attached the
      // participant to the OLD socket id. Commands must wait for the
      // re-adoption (room:reconnect) instead of failing NOT_IN_ROOM.
      adoptedRef.current = false;
      setSyncMetrics((prev) => ({ ...prev, reconnectCount: prev.reconnectCount + 1 }));
    };

    const onRoomState = (nextState) => {
      // R3: the partner's player reports its position to the server about
      // every second, and the server rebroadcasts it here. A moving
      // reportedPositionMs (or a changed ready/buffering) proves the
      // partner's socket is live even if their `connected` flag in this
      // same state still says disconnected after a transient blip.
      const prev = roomStateRef.current;
      if (prev && sessionRef.current) {
        const prevPartner = (prev.participants || []).find(
          (p) => p.id !== sessionRef.current.participantId
        );
        const nextPartner = (nextState.participants || []).find(
          (p) => p.id !== sessionRef.current.participantId
        );
        if (nextPartner && prevPartner) {
          if (
            nextPartner.connected ||
            nextPartner.reportedPositionMs !== prevPartner.reportedPositionMs ||
            nextPartner.ready !== prevPartner.ready ||
            nextPartner.buffering !== prevPartner.buffering
          ) {
            markPartnerSeen();
          }
        } else if (nextPartner?.connected) {
          markPartnerSeen();
        }
      }
      if (
        prev && (prev.currentQueueItemId !== nextState.currentQueueItemId ||
          prev.playback?.trackVersion !== nextState.playback?.trackVersion)
      ) {
        seedPositionFromPlayback(nextState.playback);
      }
      setRoomState(nextState);
      if (sessionRef.current) {
        const me = nextState.participants.find((p) => p.id === sessionRef.current.participantId);
        if (me && me.role !== sessionRef.current.role) {
          const updated = { ...sessionRef.current, role: me.role };
          setSession(updated);
          saveSession(updated);
        }
      }
    };

    const onChatMessage = (msg) => {
      // R3: a chat message from the partner is their socket talking.
      if (msg.senderId !== sessionRef.current?.participantId) {
        markPartnerSeen();
      }
      setRoomState((prev) => {
        if (!prev || prev.chat?.some((message) => message.id === msg.id)) return prev;
        return { ...prev, chat: [...(prev.chat || []), msg].slice(-100) };
      });
      if (msg.senderId !== sessionRef.current?.participantId) {
        setUnreadChatCount((c) => c + 1);
      }
    };

    const onPartnerTyping = ({ participantId }) => {
      if (participantId !== sessionRef.current?.participantId) {
        markPartnerSeen();
        setPartnerTyping(true);
        if (partnerTypingTimerRef.current) clearTimeout(partnerTypingTimerRef.current);
        partnerTypingTimerRef.current = setTimeout(() => setPartnerTyping(false), 2500);
      }
    };

    const onReactionBurst = (burst) => {
      const session = sessionRef.current;
      if (!session || burst.roomCode !== session.roomCode || burst.senderId === session.participantId) return;
      markPartnerSeen();
      const sender = roomStateRef.current?.participants?.find(({ id }) => id === burst.senderId);
      showReaction({ ...burst, senderName: sender?.name || 'Guest' }, RECEIVED_REACTION_DURATION_MS);
    };

    const onRoomClosed = ({ reason }) => {
      resetRoom();
      setRoomError(reason || 'Room closed');
    };

    const onRoomJoined = (res) => {
      if (!res?.ok) return;
      const nextSession = {
        roomCode: res.roomCode,
        participantId: res.participantId,
        sessionToken: res.sessionToken,
        role: res.role,
      };
      setPendingApproval(null);
      setSession(nextSession);
      saveSession(nextSession);
      // F2: the server just adopted this socket (join, reconnect, or an
      // approved join) — commands may be sent from here on.
      adoptedRef.current = true;
      setConnectionStatus('connected');
      setRoomState(res.state);
      // R6: adopt the room's current position immediately on (re)join —
      // before any audio-unlock tap. The theme comes from res.state
      // (roomState.settings.theme) and is therefore adopted at the same
      // moment; the unlock tap only unlocks audio, it must not be the
      // trigger for adopting position/theme.
      seedPositionFromPlayback(res.state?.playback);
      // The server also emits room:joined for room:reconnect. A mid-room
      // reconnect must NOT reset audioUnlocked (the user already tapped);
      // only a genuinely new join starts locked.
      const isReconnect =
        roomStateRef.current && sessionRef.current?.roomCode === res.roomCode;
      if (!isReconnect) setAudioUnlocked(false);
      runClockSync();
    };

    // N-04: if room:created arrives while a create is pending, adopt that
    // room and resolve the pending create instead of orphaning it.
    const onRoomCreated = (res) => {
      const pending = pendingCreateRef.current;
      if (!pending || !res?.ok) return;
      pendingCreateRef.current = null;
      adoptCreatedRoom(res).then(() => {
        pending.resolve(res);
      });
    };

    const onJoinEnded = ({ requestId, roomCode, error }) => {
      setPendingApproval(pending => pending?.requestId === requestId && pending.roomCode === roomCode
        ? { ...pending, ended: true, error } : pending);
    };

    const onJoinDeclined = ({ requestId, roomCode }) => {
      setPendingApproval((pending) => pending?.requestId === requestId && pending.roomCode === roomCode
        ? { ...pending, declined: true }
        : pending);
    };

    // R3: the server emits connection:status { participantId, connected }
    // when a socket drops — but only the `false` side, never a `true` on
    // reconnect. So this event is advisory only: a `true` marks the
    // partner seen, while a `false` must NOT flip the indicator at once —
    // a transient drop would show "Disconnected" while the partner's
    // events keep flowing. The derived presence (server flag + recent
    // partner traffic + grace window) decides instead.
    const onConnectionStatus = ({ participantId, connected }) => {
      if (connected && participantId !== sessionRef.current?.participantId) {
        markPartnerSeen();
      }
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connection:status', onConnectionStatus);
    socket.on('room:state', onRoomState);
    socket.on('room:created', onRoomCreated);
    socket.on('room:joined', onRoomJoined);
    socket.on('room:join-ended', onJoinEnded);
    socket.on('room:join-declined', onJoinDeclined);
    socket.on('chat:message', onChatMessage);
    socket.on('chat:typing', onPartnerTyping);
    socket.on('room:reaction', onReactionBurst);
    socket.on('room:closed', onRoomClosed);

    const onRoomKicked = ({ reason } = {}) => {
      resetRoom();
      setRoomError(reason || 'You were removed from this room.');
    };
    socket.on('room:kicked', onRoomKicked);

    // E-01: listen for the host:promoted event from the server so the guest
    // learns they became host after the original host disconnected.
    const onHostPromoted = ({ reason, participantId }) => {
      if (participantId && participantId !== sessionRef.current?.participantId) return;
      setRoomError(reason || 'You are now the host.');
    };
    socket.on('host:promoted', onHostPromoted);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connection:status', onConnectionStatus);
      socket.off('room:state', onRoomState);
      socket.off('room:created', onRoomCreated);
      socket.off('room:joined', onRoomJoined);
      socket.off('room:join-ended', onJoinEnded);
      socket.off('room:join-declined', onJoinDeclined);
      socket.off('chat:message', onChatMessage);
      socket.off('chat:typing', onPartnerTyping);
      socket.off('room:reaction', onReactionBurst);
      socket.off('room:closed', onRoomClosed);
      socket.off('room:kicked', onRoomKicked);
      socket.off('host:promoted', onHostPromoted);
    };
  }, [
    applyPlaybackToPlayer,
    runClockSync,
    adoptCreatedRoom,
    markPartnerSeen,
    seedPositionFromPlayback,
    refreshRoomStateFromServer,
    resetRoom,
    showReaction,
  ]);

  // R3: re-evaluate derived presence every 2s while a partner is in the
  // room, so a genuinely gone partner flips to disconnected once the grace
  // window expires even when no further room event arrives.
  useEffect(() => {
    if (!roomState || (roomState.participants || []).length < 2) return;
    const id = setInterval(() => setPresenceTickMs(Date.now()), 2000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomState?.participants?.length]);

  // Participant telemetry updates do not change the transport command.
  const playbackSignature = computePlaybackSignature(currentTrack, roomState?.playback);
  const playbackDurationMs = roomState?.playback?.durationMs;
  useEffect(() => {
    const player = playerRef.current;
    if (player instanceof LocalAudioPlayer && playbackDurationMs > 0) player.setDuration(playbackDurationMs);
  }, [playbackDurationMs]);
  useEffect(() => {
    if (!playbackSignature) return;
    const state = roomStateRef.current;
    const track = state?.queue.find((item) => item.queueItemId === state.currentQueueItemId)?.track;
    if (track) applyPlaybackToPlayer(state.playback, track).catch(() => {});
  }, [applyPlaybackToPlayer, playbackSignature]);

  // Periodic drift measurement & correction loop (every 1000ms while playing)
  useEffect(() => {
    if (!roomState?.roomCode) return;
    let reading = false;
    const reportPosition = (status) => {
      const socket = getSocket();
      if (socket.connected && adoptedRef.current) socket.volatile.emit('player:status', status);
    };
    const poll = async () => {
      const player = playerRef.current;
      const st = roomStateRef.current;
      if (!player || !st?.playback || document.hidden || sleepingRef.current) return;
      if (!audioUnlockedRef.current) {
        if (player instanceof YouTubePlayer && await player.getState() === 'buffering' &&
            playerRef.current === player && st.playback.playbackState === 'playing') {
          monitorPlaybackRef.current?.(lastPlayerPositionRef.current);
        }
        return;
      }

      const actualMs = await player.getPosition();
      if (!Number.isFinite(actualMs) || playerRef.current !== player ||
          roomStateRef.current?.playback?.trackVersion !== st.playback.trackVersion) return;
      const estimatedNow = clockSyncRef.current.estimateServerNowMs();
      const expectedMs = computeExpectedPositionMs(st.playback, estimatedNow);

      // R4: poll the REAL player state every tick. onStateChange events can
      // be missed/coalesced and the server's buffering/paused flags lag, so
      // the pill/button must not trust either alone: if the position is
      // advancing while the player claims to be buffering/paused, it is
      // playing. (Position is also read by the watchdog; keep the ref fresh.)
      const prevPos = lastPlayerPositionRef.current;
      const positionAdvanced = actualMs - prevPos >= 500;
      lastPlayerPositionRef.current = actualMs;
      // R1 (follow-up): the polled state, hoisted so the seek guard below
      // can see it — a player that has not started this track yet must
      // never be seek-corrected.
      let effectivePlayerState = null;
      let observedPlayerState = null;
      try {
        const polled = await player.getState();
        observedPlayerState = polled;
        if (polled) {
          let effective = polled;
          if (
            (effective === 'buffering' || effective === 'paused') &&
            positionAdvanced &&
            st.playback.playbackState === 'playing'
          ) {
            effective = 'playing';
          }
          effectivePlayerState = effective;
          if (effective !== playerStateRef.current) {
            playerStateRef.current = effective;
            setPlayerState(effective);
          }
        }
      } catch {
        // Ignore — next tick retries; onStateChange is the other source.
      }

      // B1: which media the player has ACTUALLY loaded (computed once, used
      // by both the duration report below and the seek guard further down).
      let loadedId = null;
      try {
        loadedId = typeof player.getLoadedVideoId === 'function' ? await player.getLoadedVideoId() : null;
      } catch {
        loadedId = null;
      }
      const curTrack =
        st.queue?.find((q) => q.queueItemId === st.currentQueueItemId)?.track ||
        st.queue?.[0]?.track ||
        null;
      const mySource =
        st.participants?.find((p) => sessionRef.current && p.id === sessionRef.current.participantId)?.source ||
        'youtube';
      if (playerRef.current !== player || roomStateRef.current?.playback?.trackVersion !== st.playback.trackVersion) return;
      const expectedId = expectedMediaId(curTrack, mySource);
      const youtube = player instanceof YouTubePlayer;
      const advancing = (youtube ? observedPlayerState : effectivePlayerState) === 'playing' &&
        positionAdvanced && (!expectedId || expectedId === loadedId);
      if (youtube) {
        advancingYoutubeSamplesRef.current = advancing ? advancingYoutubeSamplesRef.current + 1 : 0;
      }
      const appleMobile = youtube && usesAppleMobilePlayback();
      // Bug 6: the 2-sample stable check is part of the Android relaxed
      // set (Apple-mobile already had it). Website/Windows restore the
      // previous single advancing sample.
      const relaxedSync = isAndroidApp() || import.meta.env.VITE_DUET_DESKTOP === '1' || Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
      const stablePlayback = youtube && (relaxedSync || appleMobile)
        ? advancingYoutubeSamplesRef.current >= 2
        : advancing;
      if (observedPlayerState === 'playing') {
        observedPlayingTrackVersionRef.current = st.playback.trackVersion;
      }
      // Bug 11: the data-saver toggle only writes localStorage (same-tab
      // writes fire no storage event), so re-apply quality on this 1s
      // poll; the player no-ops unless the preferred quality changed.
      if (youtube) player.applyDataSaverQuality?.();
      if (stablePlayback) {
        clearTimeout(playWatchdogTimerRef.current);
        playWatchdogTimerRef.current = null;
        playWatchdogAttemptRef.current = 0;
        setPlayerError((error) => error?.code === 'PLAY_STALLED' ? null : error);
      } else if (st.playback.playbackState === 'playing' &&
                 (effectivePlayerState === 'buffering' || (youtube && observedPlayerState === 'playing'))) {
        monitorPlaybackRef.current?.(actualMs);
      }

      // N-02/B2: read the real duration every tick; report it to the server
      // when it differs from the stored one, and never seek the player back
      // when it is within 1500ms of its real end (let onEnded fire).
      // R5: only report once the player is confirmed to be on THIS track —
      // reporting while it still holds the previous video overwrites the new
      // track's duration with the old one (04:04 for Instant Crush).
      let realDurationMs = 0;
      try {
        realDurationMs = await player.getDuration();
      } catch {
        realDurationMs = 0;
      }
      if (playerRef.current !== player ||
          computePlaybackSignature(curTrack, roomStateRef.current?.playback) !== computePlaybackSignature(curTrack, st.playback)) return;
      const isPlaybackLeader = st.currentDjId
        ? sessionRef.current?.participantId === st.currentDjId
        : sessionRef.current?.role === 'host';
      if (realDurationMs > 0 && (!expectedId || loadedId === expectedId)) {
        realDurationRef.current = realDurationMs;
      }
      if (realDurationMs > 0 && isPlaybackLeader && !(player instanceof LocalAudioPlayer)) {
        // Round 4 (a): only report once the player has actually started
        // this track — an errored player's getDuration() returns the
        // failed video's YouTube length, which would corrupt the queue
        // item's stored duration.
        reportRealDuration(realDurationMs, st.playback, {
          loadedId,
          expectedId,
          playerStarted: playerHasStarted(effectivePlayerState),
        });
      }

      // B1: do NOT seek when the player is still on the previous track.
      // After Next, loadVideoById takes a moment to swap the video; until
      // it does, the player's position/duration belong to the OLD video and
      // any seek here would pin the old video in place (and stop the new
      // one from ever loading). Compare the actually-loaded media ID with
      // the current track's ID and skip the correction until they match.
      // (loadedId / expectedId were computed above, before the duration
      // report, so the report and the seek share one reading.)
      if (loadedId && expectedId && loadedId !== expectedId) {
        // E-25: report position as 0 (not the old video's position) so the
        // UI progress bar doesn't show the previous track's position while
        // the new track is loading.
        setSyncMetrics((prev) => ({
          ...prev,
          reportedPositionMs: Math.round(expectedMs),
          expectedPositionMs: Math.round(expectedMs),
          driftMs: 0,
        }));
        return;
      }

      // Bug 7: native YouTube controls can pause/play this tab against the
      // room. Two consecutive mismatched polls (so an intentional room
      // pause/play landing in state wins) -> rejoin the room position.
      // Cooldown keeps an autoplay-blocked player from being hammered.
      // Bug 9: for the host/DJ (isPlaybackLeader) a native pause is a
      // transport command, not a desync: it becomes a room pause at the
      // leader's paused position instead of auto-resuming ~2s later —
      // but only for a track observed playing here, so a Play still
      // loading is never flipped back to paused. Until the room state
      // lands (or if the command fails and the cooldown retries), the
      // drift loop must not seek/resume the leader's paused player.
      const leaderNativePause = isPlaybackLeader &&
        observedPlayingTrackVersionRef.current === st.playback.trackVersion;
      const mismatchEval = evaluateNativeStateMismatch({
        roomPlaybackState: st.playback.playbackState,
        playerState: observedPlayerState,
        positionAdvanced,
        consecutiveCount: nativeMismatchRef.current.count,
        previousMismatch: nativeMismatchRef.current.mismatch,
        isLeader: isPlaybackLeader,
        canLeaderPause: leaderNativePause,
      });
      nativeMismatchRef.current.count = mismatchEval.nextConsecutiveCount;
      nativeMismatchRef.current.mismatch = mismatchEval.mismatch;
      // Batch B: leader native play/pause are both transport commands.
      // Until the room state lands (or the cooldown retries a failed
      // command) the drift loop must not fight the leader's player.
      if ((leaderNativePause && mismatchEval.mismatch === 'native-pause') ||
          (isPlaybackLeader && mismatchEval.mismatch === 'native-play')) {
        const nowMs = Date.now();
        if ((mismatchEval.action === 'room-pause' || mismatchEval.action === 'room-play') &&
            nowMs - nativeMismatchRef.current.lastActionAtMs >= 5000) {
          nativeMismatchRef.current.lastActionAtMs = nowMs;
          nativeMismatchRef.current.count = 0;
          nativeMismatchRef.current.mismatch = null;
          if (mismatchEval.action === 'room-pause') {
            await sendCommandRef.current?.('player:pause', {
              positionMs: Math.round(actualMs),
            })?.catch(() => {});
          } else {
            // Resume the room where the leader actually is, not rewound
            // to the paused anchor they already played past.
            await sendCommandRef.current?.('player:play', {
              positionMs: Math.round(actualMs),
              exactPosition: true,
              scheduleLeadMs: getPlaybackLeadMs(),
            })?.catch(() => {});
          }
        }
        setSyncMetrics((prev) => ({
          ...prev,
          reportedPositionMs: Math.round(actualMs),
          expectedPositionMs: Math.round(expectedMs),
          driftMs: Math.round(actualMs - expectedMs),
        }));
        reportPosition({ reportedPositionMs: Math.round(actualMs) });
        return;
      }
      if (mismatchEval.action === 'resume' || mismatchEval.action === 'pause') {
        const nowMs = Date.now();
        if (nowMs - nativeMismatchRef.current.lastActionAtMs >= 5000) {
          nativeMismatchRef.current.lastActionAtMs = nowMs;
          nativeMismatchRef.current.count = 0;
          nativeMismatchRef.current.mismatch = null;
          if (mismatchEval.action === 'resume') await player.play(Math.round(expectedMs));
          else {
            await player.pause();
            await player.seek(Math.round(expectedMs));
          }
          if (playerRef.current !== player ||
              roomStateRef.current?.playback?.trackVersion !== st.playback.trackVersion) return;
          setSyncMetrics((prev) => ({
            ...prev,
            reportedPositionMs: Math.round(expectedMs),
            expectedPositionMs: Math.round(expectedMs),
            driftMs: Math.round(actualMs - expectedMs),
          }));
          return;
        }
      }

      if (st.playback.playbackState !== 'playing') {
        if (Math.round(actualMs) !== st.participants?.find((p) => p.id === sessionRef.current?.participantId)?.reportedPositionMs) {
          reportPosition({ reportedPositionMs: Math.round(actualMs) });
        }
        setSyncMetrics((prev) => ({
          ...prev,
          reportedPositionMs: Math.round(actualMs),
          expectedPositionMs: Math.round(expectedMs),
          driftMs: Math.round(actualMs - expectedMs),
        }));
        return;
      }

      const evaluation = evaluateDriftCorrection({
        expectedMs,
        actualMs,
        lastCorrectionAtMs: lastCorrectionAtRef.current,
        // Bug 6: 8s seek spacing is Android (and Apple-mobile, as
        // before) only; website/Windows keep the tighter cooldowns.
        minSeekIntervalMs: relaxedSync || appleMobile ? 8000 : 0,
        relaxedSync,
        consecutiveModerateCount: consecutiveDriftRef.current,
        playerDurationMs: realDurationMs > 0 ? realDurationMs : realDurationRef.current || null,
      });

      consecutiveDriftRef.current = evaluation.nextConsecutiveCount;

      if (evaluation.action === 'seek') {
        // R1 (follow-up): never seek a player that has not started this
        // track yet. While the video is still cueing/buffering its position
        // sits at 0 while the expected position grows, so the drift loop
        // would seek it every ~1.5s — each seek disturbs the load and the
        // video never starts. Report the position, but do not seek and do
        // not count a correction. (A player whose position is advancing is
        // 'playing' by the overrule above, so real drift still corrects.)
        const safeToSeek = player instanceof YouTubePlayer
          ? stablePlayback && expectedId && loadedId === expectedId
          : playerHasStarted(effectivePlayerState);
        if (!safeToSeek) {
          setSyncMetrics((prev) => ({
            ...prev,
            reportedPositionMs: Math.round(actualMs),
            expectedPositionMs: Math.round(expectedMs),
            driftMs: evaluation.driftMs,
          }));
        } else {
          lastCorrectionAtRef.current = Date.now();
          advancingYoutubeSamplesRef.current = 0;
          await player.seek(evaluation.targetMs);
          if (playerRef.current !== player ||
              computePlaybackSignature(curTrack, roomStateRef.current?.playback) !== computePlaybackSignature(curTrack, st.playback)) return;
          setSyncMetrics((prev) => ({
            ...prev,
            reportedPositionMs: Math.round(evaluation.targetMs),
            expectedPositionMs: Math.round(expectedMs),
            driftMs: evaluation.driftMs,
            correctionCount: prev.correctionCount + 1,
          }));
        }
      } else {
        setSyncMetrics((prev) => ({
          ...prev,
          reportedPositionMs: Math.round(actualMs),
          expectedPositionMs: Math.round(expectedMs),
          driftMs: evaluation.driftMs,
        }));
      }

      const confirmedTrack = curTrack && loadedTrackKeyRef.current === `${curTrack.id}:${st.playback.trackVersion}`;
      reportPosition({
        reportedPositionMs: Math.round(actualMs),
        driftMs: evaluation.driftMs,
        buffering: effectivePlayerState === 'buffering',
        ...(observedPlayerState === 'playing' && confirmedTrack ? { startedTrackVersion: st.playback.trackVersion } : {}),
      });
    };
    const interval = setInterval(() => {
      if (reading) return;
      reading = true;
      poll().catch(() => {}).finally(() => {
        reading = false;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [roomState?.roomCode, reportRealDuration]);

  // M8: keep syncMetrics.expectedPositionMs fresh even when audio is not
  // unlocked yet (the drift loop above only runs when audioUnlocked, which
  // is why a guest's reported position went stale before tapping). The UI
  // subagent uses this for the guest's read-only progress bar.
  useEffect(() => {
    if (!roomState) return;
    const updateExpected = () => {
      const st = roomStateRef.current;
      if (!st?.playback) return;
      const expectedMs = computeExpectedPositionMs(
        st.playback,
        clockSyncRef.current.estimateServerNowMs()
      );
      // R6: while audio is still locked the player has not reported a
      // position yet, so mirror the room's expected position into the
      // reported one — the progress UI reads the reported value, and a
      // guest rejoining a room paused at 00:55 must see 00:55 before
      // tapping to unlock audio. Once unlocked the drift loop owns the
      // reported position and this stays out of its way.
      // Round 4 (b) + E-22: never mirror into the reported position while
      // the player is errored OR while nothing is actually playing. The
      // room clock keeps advancing while the video is unavailable or
      // before playback starts, so mirroring made the progress clock
      // advance (00:25, 00:33…) with no actual playback. The reported
      // position then stays at the last real player position (frozen),
      // which is honest.
      const mirrorReported =
        !audioUnlockedRef.current &&
        playerStateRef.current !== 'error' &&
        (st.playback.playbackState === 'playing' || st.playback.playbackState === 'buffering');
      const expectedPositionMs = Math.round(expectedMs);
      setSyncMetrics(prev => {
        const reportedPositionMs = mirrorReported ? expectedPositionMs : prev.reportedPositionMs;
        if (prev.expectedPositionMs === expectedPositionMs && prev.reportedPositionMs === reportedPositionMs) return prev;
        return { ...prev, expectedPositionMs, reportedPositionMs };
      });
    };
    updateExpected();
    const interval = setInterval(updateExpected, 1000);
    return () => clearInterval(interval);
  }, [roomState?.roomCode]);

  // Visibility-change reconciliation (mobile foreground recovery)
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && sessionRef.current) {
        runClockSync();
        // R6: the server answers sync:request with the full current room
        // state — adopt it (version-guarded) instead of dropping it, so a
        // theme/position change missed while hidden is picked up on return.
        refreshRoomStateFromServer();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    // A page placed in the back-forward cache is suspended, not closed.
    const onPageHide = (event) => {
      if (event.persisted) return;
      const socket = getSocket();
      if (socket?.connected && sessionRef.current) {
        // Use the low-level `send` path — the tab is tearing down, so we
        // cannot await an ack. `volatile` ensures Socket.IO does not queue
        // the event when the transport is already gone.
        socket.volatile.emit('room:tab-close', {});
        try {
          socket.disconnect();
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('pagehide', onPageHide);
    const onPageShow = (event) => {
      if (event.persisted) onVisibility();
    };
    window.addEventListener('pageshow', onPageShow);
    const onAppResume = () => {
      if (!sessionRef.current) return;
      const socket = getSocket();
      if (socket && !socket.connected) {
        try { socket.connect(); } catch { /* ignore */ }
      }
      runClockSync();
      refreshRoomStateFromServer();
    };
    window.addEventListener('duet:app-resume', onAppResume);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('duet:app-resume', onAppResume);
    };
  }, [runClockSync, refreshRoomStateFromServer]);

  const createRoom = useCallback(async ({
    name = 'Host',
    source = 'youtube',
    initialTracks = [],
    replaySessionId,
    roomName,
    requireApproval,
    isPublic,
  } = {}) => {
    if (source === 'youtube') preloadYouTubeAPI().catch(() => {});
    setRoomError(null);
    const socket = getSocket();
    setConnectionStatus(socket.connected ? 'connected' : 'connecting');

    // N-04: 60s ack timeout (Render cold start is ~30–60s; the old 6s
    // timeout orphaned rooms). The room:created listener resolves the
    // pending promise if that event arrives first.
    const accountToken = await accountSessionToken();
    const avatar = loadListenerProfile()?.avatar;
    const ackPromise = emitAck(
      'room:create',
      {
        name,
        source,
        initialTracks,
        ...(roomName && { roomName }),
        ...(requireApproval && { requireApproval }),
        isPublic: isPublic !== false,
        appearance: getRoomAppearance() ?? getHomeTheme(),
        ...(avatar ? { avatar } : {}),
        ...(accountToken ? { accountToken } : {}),
        ...(replaySessionId ? { replaySessionId, historyKey: getHistoryKey() ?? undefined } : {}),
      },
      60000
    );
    // Avoid an unhandled rejection if the pending promise wins the race.
    ackPromise.catch(() => {});
    let pendingResolve;
    const pendingPromise = new Promise((resolve) => {
      pendingResolve = resolve;
    });
    pendingCreateRef.current = { resolve: pendingResolve };

    let res;
    try {
      res = await Promise.race([ackPromise, pendingPromise]);
    } catch (err) {
      pendingCreateRef.current = null;
      setRoomError(err?.message || 'Failed to create room');
      throw err;
    }
    pendingCreateRef.current = null;
    if (!res?.ok) {
      setRoomError(res?.error || 'Failed to create room');
      throw new Error(res?.error || 'Failed to create room');
    }

    // If the room:created listener already adopted the room, the session is
    // set; adopt again only if it did not (idempotent by roomCode check).
    if (sessionRef.current?.roomCode !== res.roomCode || !roomStateRef.current) {
      await adoptCreatedRoom(res);
    }
    return res;
  }, [adoptCreatedRoom]);

  const joinRoom = useCallback(async ({ roomCode, name, color, avatar, source = 'youtube', sessionToken }) => {
    if (source === 'youtube') preloadYouTubeAPI().catch(() => {});
    setRoomError(null);
    const socket = getSocket();
    setConnectionStatus(socket.connected ? 'connected' : 'connecting');

    const accountToken = await accountSessionToken();
    const guest = accountToken ? null : loadListenerProfile();
    const selectedAvatar = avatar === undefined ? guest?.avatar : avatar;
    const res = await emitAck('room:join', {
      roomCode: roomCode.trim().toUpperCase(),
      name: name ?? guest?.name ?? 'Guest',
      ...(color ? { color } : {}),
      ...(selectedAvatar !== undefined ? { avatar: selectedAvatar } : {}),
      ...(accountToken ? { accountToken } : {}),
      source,
      ...(sessionToken ? { sessionToken } : {}),
    }).catch((error) => {
      setRoomError(error.message);
      throw error;
    });
    if (!res?.ok) {
      setRoomError(res?.error || 'Failed to join room');
      throw new Error(res?.error || 'Failed to join room');
    }

    if (res.pendingApproval) {
      setPendingApproval({
        roomCode: res.roomCode, roomName: res.roomName, requestId: res.requestId,
        retryOptions: { roomCode, name, color, avatar, source },
      });
      return res;
    }

    const nextSession = {
      roomCode: res.roomCode,
      participantId: res.participantId,
      sessionToken: res.sessionToken,
      role: res.role,
    };
    setSession(nextSession);
    saveSession(nextSession);
    // F2: the join ack means the server adopted this socket.
    adoptedRef.current = true;
    setRoomState(res.state);
    // R6: adopt the room's current position/theme at once, and re-fetch
    // the authoritative snapshot in case a broadcast landed mid-join.
    seedPositionFromPlayback(res.state?.playback);
    refreshRoomStateFromServer();
    setAudioUnlocked(false); // Mobile guest requires gesture unlock
    runClockSync();
    return res;
  }, [runClockSync, seedPositionFromPlayback, refreshRoomStateFromServer]);

  const leaveRoom = useCallback(async () => {
    const leaving = sessionRef.current;
    try {
      await emitAck('room:leave', {}, 5000);
    } catch {
      // The room may already be closed or disconnected.
    } finally {
      if (sessionRef.current?.sessionToken === leaving?.sessionToken) resetRoom();
    }
  }, [resetRoom]);

  const cancelJoinRequest = useCallback(async () => {
    if (!pendingApproval) return;
    const { roomCode, requestId, declined } = pendingApproval;
    setPendingApproval(null);
    if (declined || pendingApproval.ended || pendingApproval.interrupted) return;
    const socket = getSocket();
    if (!socket.connected) {
      socket.disconnect();
      return;
    }
    try {
      const result = await emitAck('room:join-cancel', { roomCode, requestId }, 3000);
      if (!result?.ok) throw new Error('Join cancellation was not acknowledged');
      if (result.alreadyJoined) {
        await leaveRoom();
        return true;
      }
    } catch {
      // A server-observed disconnect also removes requests owned by this socket.
      socket.disconnect();
      if (sessionRef.current?.roomCode === roomCode) {
        resetRoom();
        return true;
      }
    }
  }, [pendingApproval, leaveRoom, resetRoom]);

  const startYouTubeFromGesture = useCallback((positionMs) => {
    const player = playerRef.current;
    const state = roomStateRef.current;
    const playback = state?.playback;
    const track = state?.queue.find((item) => item.queueItemId === state.currentQueueItemId)?.track;
    if (!(player instanceof YouTubePlayer) || playback?.playbackState !== 'paused' || !track ||
        loadedTrackKeyRef.current !== `${track.id}:${playback.trackVersion}` ||
        !player.resumeFromGesture(positionMs)) return null;

    return () => {
      const latest = roomStateRef.current?.playback;
      if (playerRef.current === player && latest?.trackVersion === playback.trackVersion &&
          latest.playbackState === 'paused') {
        player.pause().catch(() => {});
      }
    };
  }, []);

  const unlockAudio = useCallback(async ({ restart = false } = {}) => {
    if (sleepingRef.current) return;
    setAudioUnlocked(true);
    audioUnlockedRef.current = true;
    const player = playerRef.current;
    const state = roomStateRef.current;
    const playback = state?.playback;
    const current = state?.queue.find((item) => item.queueItemId === state.currentQueueItemId)?.track;
    if (player instanceof YouTubePlayer && playback?.playbackState === 'playing' && current &&
        loadedTrackKeyRef.current === `${current.id}:${playback.trackVersion}`) {
      const position = computeExpectedPositionMs(playback, clockSyncRef.current.estimateServerNowMs());
      if (player.resumeFromGesture(position, { restart }) && restart) setPlayerError(null);
    }
    if (player instanceof LocalAudioPlayer) {
      const [unlocked] = await Promise.all([player.unlockAudio(), backgroundAudio.unlock()]);
      if (!unlocked && playerRef.current === player) {
        audioUnlockedRef.current = false;
        setAudioUnlocked(false);
        return;
      }
    } else if (player instanceof SpotifyPlayer) {
      await player.unlockAudio();
    }
    const st = roomStateRef.current;
    const track = st?.queue?.find((item) => item.queueItemId === st.currentQueueItemId)?.track;
    lastAppliedPlaybackRef.current = null;
    if (st?.playback && track) {
      await applyPlaybackToPlayer(st.playback, track);
    }
    emitAck('player:ready', { ready: true }).catch(() => {});
  }, [applyPlaybackToPlayer]);

  const resumeLocalPlayback = useCallback(() => {
    if (!sleepingRef.current) return;
    sleepingRef.current = false;
    setLocallySleeping(false);
    changeSleepTimer(null);
    emitAck('player:status', { sleepYield: false }).catch(() => {});
    void unlockAudio();
  }, [changeSleepTimer, unlockAudio]);

  // Round 4: full in-app player reset — what a page reload does, without
  // reloading the page. Called by the error banner's "Reload player"
  // button. Destroys the player, clears ALL failure/marker state
  // (including the once-per-video recovery bound that made the player
  // stay dead after one error), re-initializes a fresh instance, then
  // re-applies the current playback. Returns true when the player is
  // usable again.
  const reloadPlayer = useCallback(async () => {
    const player = playerRef.current;
    if (!player) {
      const source = roomPlaybackSource(currentTrack, myParticipant?.source);
      return initPlayerForSource(source, playerContainerRef.current);
    }
    setPlayerError(null);
    // A fresh instance has nothing applied yet — force a full re-apply.
    lastAppliedPlaybackRef.current = null;
    loadedTrackKeyRef.current = null;
    let ok = false;
    try {
      if (typeof player.reloadPlayer === 'function') {
        ok = await player.reloadPlayer();
      } else {
        // Adapters without reloadPlayer (Spotify / local audio): full
        // re-initialization via initPlayerForSource.
        const st = roomStateRef.current;
        const source =
          st?.participants?.find((p) => sessionRef.current && p.id === sessionRef.current.participantId)?.source ||
          myParticipant?.source ||
          'youtube';
        ok = await initPlayerForSource(player instanceof RoomAudioPlayer ? player.source : source, playerContainerRef.current);
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      setPlayerError({
        code: 'INIT_FAILED',
        message: 'The player could not be reloaded — try refreshing the page.',
        isEmbedBlocked: false,
      });
      return false;
    }
    const st = roomStateRef.current;
    const trk =
      st?.queue?.find((q) => q.queueItemId === st.currentQueueItemId)?.track ||
      st?.queue?.[0]?.track ||
      null;
    if (st?.playback && trk) {
      await applyPlaybackToPlayer(st.playback, trk);
    }
    return true;
  }, [applyPlaybackToPlayer, currentTrack, initPlayerForSource, myParticipant?.source]);

  // F2: wait (bounded) for this socket to be adopted into the room before
  // emitting a command. After a refresh or a mid-room socket drop, the
  // socket is connected but the server has not yet processed room:reconnect
  // — a command sent in that window fails NOT_IN_ROOM /
  // PARTICIPANT_NOT_FOUND and (for chat) the message is lost. No session
  // means no room (demo / landing), so send as before.
  const waitForAdoption = useCallback(async (timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    while (!adoptedRef.current && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return adoptedRef.current;
  }, []);

  const sendCommand = useCallback(async (event, payload = {}) => {
    if (sessionRef.current && !adoptedRef.current) {
      await waitForAdoption();
    }
    // F2: the roomVersion is read fresh per attempt — a retry after a
    // membership error must not send the stale version from the first
    // attempt (the store rejects stale versions), and the commandId is
    // fresh too (the store dedupes by commandId).
    const startTrackVersion = roomStateRef.current?.playback?.trackVersion;
    // Batch B: play/pause/seek are bound to the track they were issued
    // for, like next/previous (bug 2). Retrying one after a concurrent
    // track change paused/seeked the NEW song at the old song's position.
    // The server enforces expectedTrackVersion too, closing the race
    // where this tab has not seen the track change yet.
    const trackBound = ['player:next', 'player:previous', 'player:play', 'player:pause', 'player:seek'].includes(event);
    const attempt = async () => {
      const res = await emitAck(event, {
        ...payload,
        ...(trackBound && Number.isInteger(startTrackVersion) && payload.expectedTrackVersion === undefined
          ? { expectedTrackVersion: startTrackVersion } : {}),
        commandId: generateCommandId(),
        expectedRoomVersion: roomStateRef.current?.roomVersion,
      }).catch((err) => ({
        ok: false,
        code: 'ACK_TIMEOUT',
        error: err?.message || 'No response from server',
      }));
      return res;
    };
    const trackChangedSinceStart = (res) => trackBound &&
      (res?.state?.playback?.trackVersion ?? res?.playback?.trackVersion ??
        roomStateRef.current?.playback?.trackVersion) !== startTrackVersion;
    let res = await attempt();
    // F2: a membership error means the command landed before the server
    // adopted this socket (refresh / reconnect race) — or the adoption is
    // still in flight. One retry after a short delay covers it; the first
    // attempt was never processed, so it cannot double-apply.
    if (!res?.ok && isMembershipError(res)) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      if (trackChangedSinceStart(res)) {
        res = { ok: false, code: 'STALE_VERSION', error: 'The song changed at the same moment — please try again.' };
      } else {
        res = await attempt();
      }
    }
    // M4: a stale expectedRoomVersion means a concurrent change (e.g. an
    // upvote) landed first and this command was NOT applied — the server
    // ack says ok with skipped:'stale_version'. Retry once against the
    // fresh version from the ack/broadcast so the command actually lands;
    // index-based queue:reorder is excluded because its indices may have
    // shifted under the concurrent change. A second stale result becomes
    // an honest failure below instead of a false success toast.
    // Bug 2 + batch B: never retry a track-bound command if the track
    // already changed.
    const trackChanged = trackChangedSinceStart(res);
    if (res?.ok && res.skipped === 'stale_version' && event !== 'queue:reorder' && !trackChanged) {
      if (res.state?.roomVersion && res.state.roomVersion >= (roomStateRef.current?.roomVersion ?? 0)) {
        roomStateRef.current = res.state;
      } else {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      if (!trackBound || roomStateRef.current?.playback?.trackVersion === startTrackVersion) {
        res = await attempt();
      }
    }
    if (res?.ok && res.skipped === 'stale_version') {
      res = {
        ...res,
        ok: false,
        code: 'STALE_VERSION',
        error: 'The room changed at the same moment — please try again.',
      };
    }
    if (!res?.ok) {
      // F2: never show the raw lookup error ("Participant not found") — it
      // is a reconnect race, not a statement about the participant. The
      // message stays honest but actionable, and it clears as soon as the
      // next command succeeds (N-17).
      // M5: a dropped typing indicator is invisible by design — never
      // surface it as a room error banner for the typer.
      if (event !== 'chat:typing') {
        setRoomError(
          isMembershipError(res)
            ? 'Still reconnecting to the room — please try again in a moment.'
            : res?.error || `Command ${event} failed`,
        );
      }
    } else {
      // N-17: clear any stale room error on success.
      setRoomError(null);
    }
    return res;
  }, [waitForAdoption]);
  sendCommandRef.current = sendCommand;

  const sendMicState = useCallback((on) => {
    const socket = getSocket();
    if (socket.connected && adoptedRef.current) socket.emit('voice:mic-state', { on });
  }, []);

  // Wire OS lock-screen / MediaSession controls & visibility re-sync for
  // background playback. This is the ONLY MediaSession owner (RoomView no
  // longer installs its own handlers/metadata); no room = no session, so
  // leaving clears the OS controls instead of leaving stale metadata.
  useEffect(() => {
    if (!roomState) {
      backgroundAudio.clearMediaSession();
      return;
    }
    const canControl =
      session?.role === 'host' || (!roomState.karaoke && Boolean(roomState?.settings?.allowGuestControl));

    const isDj = Boolean(roomState.currentDjId && session?.participantId === roomState.currentDjId);
    const canControlPlayback = roomState.currentDjId ? isDj : canControl;

    backgroundAudio.setActionHandlers({
      // Guest rule: without transport control, media keys are a no-op
      // (except waking from the local sleep timer). Pausing/playing only
      // the local player desynced the guest from the room.
      onPlay: () => {
        if (sleepingRef.current) return resumeLocalPlayback();
        if (canControlPlayback) {
          sendCommand('player:play', {
            positionMs: syncMetrics.expectedPositionMs || 0,
            scheduleLeadMs: getPlaybackLeadMs(),
          });
        }
      },
      onPause: () => {
        if (canControlPlayback) {
          sendCommand('player:pause', { positionMs: syncMetrics.expectedPositionMs || 0 });
        }
      },
      onPrevious: () => {
        if (canControlPlayback) sendCommand('player:previous', {});
      },
      onNext: () => {
        if (canControlPlayback) sendCommand('player:next', {});
      },
      onSeekTo: (seekSec) => {
        if (canControlPlayback) sendCommand('player:seek', { positionMs: Math.round(seekSec * 1000) });
      },
    });
  }, [
    roomState,
    session?.role,
    session?.participantId,
    currentTrack,
    getPlaybackLeadMs,
    sendCommand,
    syncMetrics.reportedPositionMs,
    resumeLocalPlayback,
  ]);

  useEffect(() => {
    if (!roomState?.roomCode) {
      backgroundAudio.clearMediaSession();
      return;
    }
    backgroundAudio.clearPosition();
    backgroundAudio.updateMetadata(currentTrack);
    if (roomState?.roomCode) {
      backgroundAudio.setPlaying(
        Boolean(currentTrack) && roomState?.playback?.playbackState === 'playing' && audioUnlocked && !locallySleeping,
        myParticipant?.source === 'local'
      );
    }
  }, [audioUnlocked, locallySleeping, currentTrack?.id, myParticipant?.source, roomState?.roomCode, roomState?.playback?.playbackState, roomState?.playback?.trackVersion]);

  useEffect(() => {
    if (!currentTrack || !(roomState?.playback?.durationMs > 0 || currentTrack.durationSec > 0)) return;
    const duration = resolveNowPlayingDurationSec({
      playbackDurationMs: roomState?.playback?.durationMs,
      trackDurationSec: currentTrack.durationSec,
    });
    backgroundAudio.updatePosition((syncMetrics.reportedPositionMs || 0) / 1000, duration);
  }, [currentTrack, roomState?.playback?.durationMs, roomState?.playback?.playbackState, roomState?.playback?.trackVersion, syncMetrics.reportedPositionMs]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden && roomStateRef.current?.playback && currentTrack) {
        applyPlaybackToPlayer(roomStateRef.current.playback, currentTrack).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [applyPlaybackToPlayer, currentTrack]);

  const getSyncedPositionMs = useCallback(
    (playback) => computeExpectedPositionMs(playback, clockSyncRef.current.estimateServerNowMs()),
    []
  );

  const value = {
    roomState,
    session,
    myParticipant,
    partnerParticipant,
    partnerConnected,
    partnerLastSeenAtMs,
    currentTrack,
    connectionStatus,
    pendingApproval,
    cancelJoinRequest,
    sendMicState,
    roomError,
    playerError,
    audioUnlocked,
    syncMetrics,
    syncStatus,
    playerState,
    volume,
    muted,
    setVolume,
    setVoiceDucking,
    voiceDuckingEnabled,
    setVoiceDuckingEnabled,
    sleepTimer,
    locallySleeping,
    changeSleepTimer,
    resumeLocalPlayback,
    toggleMute,
    getCurrentPositionMs,
    getSyncedPositionMs,
    clearRoomError,
    reactions,
    sendReaction,
    unreadChatCount,
    setUnreadChatCount,
    partnerTyping,
    playerContainerRef,
    initPlayerForSource,
    reloadPlayer,
    createRoom,
    joinRoom,
    leaveRoom,
    unlockAudio,
    startYouTubeFromGesture,
    runClockSync,
    getPlaybackLeadMs,
    sendCommand,
    setPlayerError,
    setRoomError,
  };

  return <RoomContext.Provider value={value}>{children}</RoomContext.Provider>;
}

export function useRoom() {
  const ctx = useContext(RoomContext);
  if (!ctx) throw new Error('useRoom must be used inside RoomProvider');
  return ctx;
}
