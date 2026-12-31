/**
 * Computes expected playback position in milliseconds from authoritative server state.
 */
export function computeExpectedPositionMs(playback, estimatedServerNowMs) {
  if (!playback) return 0;
  const durationMs = playback.durationMs > 0 ? playback.durationMs : Infinity;
  const anchorPos = Math.max(0, Math.min(durationMs, playback.anchorPositionMs || 0));

  if (playback.playbackState !== 'playing') {
    return anchorPos;
  }

  // If scheduled in the future, hold at anchorPositionMs until effectiveAtServerMs
  if (
    typeof playback.effectiveAtServerMs === 'number' &&
    estimatedServerNowMs < playback.effectiveAtServerMs
  ) {
    return anchorPos;
  }

  const elapsed = Math.max(0, estimatedServerNowMs - (playback.anchorServerTimeMs || estimatedServerNowMs));
  return Math.max(0, Math.min(durationMs, anchorPos + elapsed));
}

/**
 * Whether the client may report a real player duration to the server
 * (player:duration, N-02).
 *
 * Right after Next, player.getDuration() still returns the PREVIOUS track's
 * length until the new video finishes loading. Reporting that value would
 * overwrite the NEW track's duration server-side (the server also copies it
 * onto the queue item's durationSec), which is exactly how Instant Crush
 * showed 04:04 — Midnight City's 243s — in Audio Only while the queue said
 * 05:39 (R5). So a report is only trustworthy when the player is confirmed
 * to be on the expected media; an unknown loaded id is also a "no".
 */
export function shouldReportRealDuration({
  loadedId,
  expectedId,
  realDurationMs,
  storedMs = 0,
  lastReportedMs = 0,
  // Round 4: only report once the player has ACTUALLY STARTED the
  // expected video. On an errored player, getVideoUrl() still returns
  // the failed video's URL (so loadedId matches) while getDuration()
  // returns that video's YouTube length — which differs from the
  // track's stored length (Instant Crush 337s stored vs 340s on
  // YouTube, The Less I Know The Better 216s vs 343s) — and the server
  // overwrote the queue item's duration with the wrong value after
  // every failure. The caller passes playerHasStarted(playerState).
  playerStarted = true,
}) {
  if (!playerStarted) return false;
  if (!realDurationMs || realDurationMs <= 0) return false;
  if (!loadedId || !expectedId) return false;
  if (loadedId !== expectedId) return false;
  if (Math.abs(realDurationMs - storedMs) <= 2000) return false;
  if (Math.abs(realDurationMs - lastReportedMs) <= 2000) return false;
  return true;
}

/**
 * Now-playing duration in seconds for the UI.
 *
 * Prefer the server playback duration whenever it is known: the server sets
 * playback.durationMs atomically with the track on every track change, while
 * the UI's currentTrack still points at the PREVIOUS track until
 * queue:updated lands (playback:state is emitted first). Preferring the
 * track's durationSec therefore flashes the previous track's length for a
 * moment after every switch. When the server duration is unknown (0), fall
 * back to the track's stored duration.
 */
export const DURATION_THRESHOLD_SEC = 5;
export function resolveNowPlayingDurationSec({ trackDurationSec, playbackDurationMs }) {
  const playbackSec = Math.round((playbackDurationMs || 0) / 1000);
  const trackSec = Math.round(trackDurationSec || 0);
  // R6 (1.0.34): one duration on screen. YouTube/server duration and
  // the track's stored duration differed by a few seconds (04:17 vs
  // 04:13) and the UI flipped between them. Within the threshold the
  // track duration wins (stable); a large gap means a different cut,
  // so the server playback duration wins.
  if (playbackSec > 0 && trackSec > 0
    && Math.abs(playbackSec - trackSec) <= DURATION_THRESHOLD_SEC) return trackSec;
  if (playbackSec > 0) return playbackSec;
  return trackDurationSec || 1;
}

/**
 * Effective playback status for the sync pill, derived from the LOCAL player
 * state first and the server state only as a fallback (R4).
 *
 * The old derivation read only server state (roomState.playback + the other
 * participants' `buffering` flags), which lag socket events: the pill showed
 * "Paused" while this tab's video was playing and "Buffering" while progress
 * advanced. The local player — via onStateChange and the 1s poll — is the
 * ground truth for what THIS tab is doing. `positionAdvanced` lets a
 * "buffering"/"paused" reading be overruled when the position is in fact
 * moving.
 */
export function resolvePlaybackStatus({
  playerState,
  positionAdvanced = false,
  serverPlaybackState,
  participantsBuffering = false,
  driftMs = 0,
  hasPartner = false,
  partnerReady = false,
  meReady = false,
  hasRoomState = true,
  // Round 4: my reported position minus the partner's reported position.
  // The old check only compared MY drift against the server anchor, so
  // when the host lagged the anchor the guest (following the anchor)
  // could sit ~25s ahead of the host while both pills said "In sync".
  // 'in-sync' now also requires the two tabs to be close to each other.
  // null when there is no partner position to compare against.
  partnerDriftMs = null,
  // Bug 6: the relaxed 750ms in-sync window is an Android-only buffering
  // fix. Website/Windows keep the tighter previous 350ms window; callers
  // pass relaxedSync=isAndroidApp().
  relaxedSync = false,
}) {
  if (!hasRoomState) return 'waiting';

  let effective = playerState || null;
  if ((effective === 'buffering' || effective === 'paused') && positionAdvanced) {
    effective = 'playing';
  }

  // Round 4 + bug 7: the tabs are only "in sync" when BOTH are close to
  // the anchor AND close to each other, under the SAME limit. The old
  // partner limit (1500ms) let own-drift 749ms + partner 1498ms apart
  // read "In sync" while the two tabs were ~1.5s apart. Combined drift
  // is the worst of the two readings, and it must fit the one limit.
  const inSyncLimitMs = relaxedSync ? 750 : 350;
  const combinedDriftMs = Math.max(
    Math.abs(driftMs),
    partnerDriftMs == null ? 0 : Math.abs(partnerDriftMs),
  );
  const partnerInSync = combinedDriftMs < inSyncLimitMs;

  if (effective === 'playing') {
    // E-14/I-07: when playing solo (no partner yet), show 'playing' instead
    // of 'waiting' — the music IS playing, just alone.
    if (!hasPartner) return 'playing';
    if (!partnerReady || !meReady) return 'waiting';
    return partnerInSync ? 'in-sync' : 'syncing';
  }
  if (effective === 'buffering') return 'buffering';
  if (effective === 'paused' || effective === 'ended') return 'paused';
  // F1: the local player failed to load/play (e.g. embedding-disabled).
  // Never fall through to server truth here — the server still says
  // "playing", which would show "In sync" while the video is dead.
  if (effective === 'error') return 'error';

  // No live local state yet (idle / ready / unknown): server truth.
  if (participantsBuffering) return 'buffering';
  if (serverPlaybackState === 'paused') return 'paused';
  if (serverPlaybackState === 'playing') {
    // E-14/I-07: solo host — show 'playing' not 'waiting'.
    if (!hasPartner) return 'playing';
    if (!partnerReady || !meReady) return 'waiting';
    return partnerInSync ? 'in-sync' : 'syncing';
  }
  return 'waiting';
}

/**
 * Whether the local player has actually started the current track, for the
 * drift loop: a player still cueing/buffering must never be seek-corrected.
 */
export function playerHasStarted(playerState) {
  return playerState === 'playing' || playerState === 'paused';
}

/**
 * Stable identity of one playback command: the track, its version, the
 * play/pause state and the anchor it plays from. Two room:state broadcasts
 * that carry the same signature are the same command, not a new one.
 */
export function computePlaybackSignature(track, playback) {
  if (!track || !playback) return null;
  return [
    track.id,
    playback.trackVersion,
    playback.playbackState,
    playback.anchorPositionMs ?? 0,
    playback.anchorServerTimeMs ?? 0,
    playback.effectiveAtServerMs ?? '',
  ].join(':');
}

/**
 * Whether a playback state should be (re-)applied to the local player.
 *
 * The server re-broadcasts room:state ~every second (each player:status
 * report triggers one), and every broadcast re-runs the effect that drives
 * the player — so without this, play()/seek() were re-issued every second
 * while the room played. That restarted the YouTube load each time, so a
 * first Play sat on "Buffering" at 00:00 for ~40s, and it cleared the stall
 * watchdog before it could ever fire. A re-broadcast of the SAME command
 * therefore only re-applies when the player is actually in the wrong state
 * (paused while the room plays, or playing while the room is paused);
 * anything else — a new track, a new command, a changed anchor — always
 * re-applies.
 */
export function shouldReapplyPlayback({
  signature,
  lastSignature,
  trackKey,
  lastTrackKey,
  livePlayerState,
  playbackState,
}) {
  if (!signature || signature !== lastSignature || trackKey !== lastTrackKey) return true;
  if (playbackState === 'playing') {
    // Already playing, or already trying to start — leave it alone. A
    // paused/ready/idle player is the one case that needs a fresh play().
    return !['playing', 'buffering', 'cued', 'unstarted'].includes(livePlayerState);
  }
  // Room is paused: only re-apply when the player is still going.
  return !['paused', 'idle', 'ended'].includes(livePlayerState);
}

/**
 * Evaluates whether a drift correction seek should occur based on thresholds & cooldowns.
 * Bug 6: two threshold sets. relaxedSync (Android only, 1.0.5: raised to
 * break the seek->buffer->seek chase loop; every YouTube seek flushes its
 * buffer, so chasing 350ms drift caused the "keeps buffering" loop):
 *  - < 150ms: no correction
 *  - 150ms..750ms: tolerate (still same-second sync)
 *  - 750ms..2000ms: correct after >= 3 consecutive measurements + 10s cooldown
 *  - > 2000ms: controlled seek (8s cooldown)
 * Default (website/Windows): the tighter previous thresholds the relaxed
 * set replaced — tolerate < 350ms, 350ms..1000ms corrects after >= 2
 * consecutive measurements + 2.5s cooldown, > 1000ms seeks (1.5s cooldown).
 * Callers pass relaxedSync=isAndroidApp(); nothing here reads the platform.
 */
export function evaluateDriftCorrection({
  expectedMs,
  actualMs,
  lastCorrectionAtMs = 0,
  consecutiveModerateCount = 0,
  nowMs = Date.now(),
  minSeekIntervalMs = 0,
  relaxedSync = false,
  // Real player duration in ms (from player.getDuration()). When the player
  // is within 1500ms of its real end, the track is ending naturally — never
  // seek it back, or onEnded never fires (N-02 / B2).
  playerDurationMs = null,
}) {
  const driftMs = actualMs - expectedMs;
  const absDrift = Math.abs(driftMs);

  if (
    typeof playerDurationMs === 'number' &&
    playerDurationMs > 0 &&
    actualMs >= playerDurationMs - 1500
  ) {
    return {
      action: 'none',
      driftMs: Math.round(driftMs),
      absDriftMs: Math.round(absDrift),
      nextConsecutiveCount: 0,
      nearEnd: true,
    };
  }

  if (absDrift < 150) {
    return {
      action: 'none',
      driftMs: Math.round(driftMs),
      absDriftMs: Math.round(absDrift),
      nextConsecutiveCount: 0,
    };
  }

  if (absDrift < (relaxedSync ? 750 : 350)) {
    return {
      action: 'tolerate',
      driftMs: Math.round(driftMs),
      absDriftMs: Math.round(absDrift),
      nextConsecutiveCount: 0,
    };
  }

  if (absDrift <= (relaxedSync ? 2000 : 1000)) {
    const nextCount = consecutiveModerateCount + 1;
    const cooldownOk = nowMs - lastCorrectionAtMs >= Math.max(relaxedSync ? 10000 : 2500, minSeekIntervalMs);
    if (nextCount >= (relaxedSync ? 3 : 2) && cooldownOk) {
      return {
        action: 'seek',
        targetMs: Math.round(expectedMs),
        driftMs: Math.round(driftMs),
        absDriftMs: Math.round(absDrift),
        nextConsecutiveCount: 0,
      };
    }
    return {
      action: 'wait',
      driftMs: Math.round(driftMs),
      absDriftMs: Math.round(absDrift),
      nextConsecutiveCount: nextCount,
    };
  }

  // Large drift (> 2000ms relaxed, > 1000ms tight).
  const cooldownOk = nowMs - lastCorrectionAtMs >= Math.max(relaxedSync ? 8000 : 1500, minSeekIntervalMs);
  return {
    action: cooldownOk ? 'seek' : 'cooldown',
    targetMs: Math.round(expectedMs),
    driftMs: Math.round(driftMs),
    absDriftMs: Math.round(absDrift),
    nextConsecutiveCount: 0,
  };
}

/**
 * Native-player state mismatch (bug 7): the YouTube iframe keeps its own
 * controls, so a guest can pause (or play) locally while the room does the
 * opposite. The drift loop only seek-corrects a playing player, so a
 * native pause used to desync forever. Require the mismatch on two
 * consecutive 1s polls before acting — that gives an intentional room
 * pause/play command time to land in room state, so we never fight it —
 * then rejoin the room: play at the room position, or pause at the anchor.
 */
export function evaluateNativeStateMismatch({
  roomPlaybackState,
  playerState,
  positionAdvanced = false,
  consecutiveCount = 0,
  // Batch B: the two polls must be the SAME mismatch. The caller used to
  // carry only the count, so a native-pause poll followed by a room pause
  // landing + a native-play poll confirmed the second mismatch after one
  // poll and acted without the intentional-command grace window.
  previousMismatch = null,
  // Bug 9: the host/DJ IS the playback leader — their native YouTube
  // pause is an intentional transport command, not a desync to undo.
  // After the same two-poll confirmation it becomes a room pause
  // ('room-pause'; the caller sends player:pause) instead of the old
  // auto-resume ~2s later. Non-leaders keep the correction below.
  // Batch B: symmetry — a leader's native PLAY while the room is paused
  // is likewise intentional and becomes a room play ('room-play')
  // instead of being auto-paused ~2s later.
  isLeader = false,
  // A leader native-pause only counts once this tab was observed playing
  // the track (a Play still loading must not flip back to paused); a
  // leader native-play needs no such guard (cued track, press play).
  canLeaderPause = isLeader,
}) {
  const mismatch =
    (roomPlaybackState === 'playing' && playerState === 'paused' && !positionAdvanced)
      ? 'native-pause'
      : (roomPlaybackState === 'paused' && playerState === 'playing')
        ? 'native-play'
        : null;
  if (!mismatch) return { action: 'none', mismatch: null, nextConsecutiveCount: 0 };
  const nextConsecutiveCount = (previousMismatch && previousMismatch !== mismatch ? 0 : consecutiveCount) + 1;
  const confirmed = nextConsecutiveCount >= 2;
  return {
    action: !confirmed
      ? 'wait'
      : mismatch === 'native-pause'
        ? (canLeaderPause ? 'room-pause' : 'resume')
        : (isLeader ? 'room-play' : 'pause'),
    mismatch,
    nextConsecutiveCount,
  };
}
