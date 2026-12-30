import { describe, it, expect } from 'vitest';
import { ClockSync } from '../src/utils/clockSync.js';
import {
  computeExpectedPositionMs,
  computePlaybackSignature,
  evaluateDriftCorrection,
  evaluateNativeStateMismatch,
  playerHasStarted,
  resolvePlaybackStatus,
  shouldReapplyPlayback,
  shouldReportRealDuration,
} from '../src/utils/playbackSync.js';

describe('ClockSync & PlaybackSync', () => {
  it('keeps a usable clock when a ping acknowledgment is missing timestamps', async () => {
    const clock = new ClockSync();
    await clock.sync(async () => ({ ok: true }), 1);

    expect(clock.getMetrics().sampleCount).toBe(0);
    expect(clock.getMetrics().clockOffsetMs).toBe(0);
    expect(Number.isFinite(clock.estimateServerNowMs())).toBe(true);
  });

  it('computes expected position accurately for playing and paused states', () => {
    const playing = {
      playbackState: 'playing',
      anchorPositionMs: 10000,
      anchorServerTimeMs: 100000,
      effectiveAtServerMs: 100000,
      durationMs: 60000,
    };
    expect(computeExpectedPositionMs(playing, 105000)).toBe(15000);
    expect(computeExpectedPositionMs(playing, 200000)).toBe(60000); // Clamped to duration

    const paused = { ...playing, playbackState: 'paused' };
    expect(computeExpectedPositionMs(paused, 120000)).toBe(10000);

    const scheduled = {
      ...playing,
      anchorPositionMs: 0,
      anchorServerTimeMs: 102000,
      effectiveAtServerMs: 102000,
    };
    expect(computeExpectedPositionMs(scheduled, 101000)).toBe(0);
    expect(computeExpectedPositionMs(scheduled, 103000)).toBe(1000);
  });

  it('applies relaxed (Android) drift thresholds and cooldowns', () => {
    const relaxed = { relaxedSync: true };
    // < 150ms -> none
    expect(evaluateDriftCorrection({ ...relaxed, expectedMs: 10000, actualMs: 10100 }).action).toBe('none');

    // 150..750ms -> tolerate
    expect(evaluateDriftCorrection({ ...relaxed, expectedMs: 10000, actualMs: 10250 }).action).toBe('tolerate');
    expect(evaluateDriftCorrection({ ...relaxed, expectedMs: 10000, actualMs: 10500 }).action).toBe('tolerate');

    // 750..2000ms -> wait until third consecutive sample, then seek
    const first = evaluateDriftCorrection({
      ...relaxed,
      expectedMs: 10000,
      actualMs: 11500,
      consecutiveModerateCount: 0,
      lastCorrectionAtMs: 0,
      nowMs: 10000,
    });
    expect(first.action).toBe('wait');
    expect(first.nextConsecutiveCount).toBe(1);

    const second = evaluateDriftCorrection({
      ...relaxed,
      expectedMs: 10000,
      actualMs: 11500,
      consecutiveModerateCount: first.nextConsecutiveCount,
      lastCorrectionAtMs: 0,
      nowMs: 10000,
    });
    expect(second.action).toBe('wait');
    const third = evaluateDriftCorrection({
      ...relaxed,
      expectedMs: 10000,
      actualMs: 11500,
      consecutiveModerateCount: second.nextConsecutiveCount,
      lastCorrectionAtMs: 0,
      nowMs: 20000,
    });
    expect(third.action).toBe('seek');
    expect(third.targetMs).toBe(10000);

    // > 2000ms -> seek if 8s cooldown elapsed; inside cooldown it waits
    const large = evaluateDriftCorrection({
      ...relaxed,
      expectedMs: 10000,
      actualMs: 13000,
      lastCorrectionAtMs: 0,
      nowMs: 10000,
    });
    expect(evaluateDriftCorrection({
      ...relaxed, expectedMs: 10000, actualMs: 13000, lastCorrectionAtMs: 9000, nowMs: 10000,
    }).action).toBe('cooldown');
    expect(large.action).toBe('seek');
  });

  it('website/Windows keep the tighter previous drift thresholds (bug 6)', () => {
    // Default = tight: 500ms is NOT tolerated (relaxed Android tolerates).
    expect(evaluateDriftCorrection({ expectedMs: 10000, actualMs: 10250 }).action).toBe('tolerate');
    const first = evaluateDriftCorrection({
      expectedMs: 10000, actualMs: 10500,
      consecutiveModerateCount: 0, lastCorrectionAtMs: 0, nowMs: 10000,
    });
    expect(first.action).toBe('wait');
    // 2 consecutive samples (not 3) + 2.5s cooldown (not 10s) -> seek.
    expect(evaluateDriftCorrection({
      expectedMs: 10000, actualMs: 10500,
      consecutiveModerateCount: first.nextConsecutiveCount,
      lastCorrectionAtMs: 8000, nowMs: 10000,
    }).action).toBe('wait');
    const second = evaluateDriftCorrection({
      expectedMs: 10000, actualMs: 10500,
      consecutiveModerateCount: first.nextConsecutiveCount,
      lastCorrectionAtMs: 7000, nowMs: 10000,
    });
    expect(second.action).toBe('seek');
    expect(second.targetMs).toBe(10000);
    // > 1000ms is already large drift with a 1.5s cooldown (not 8s).
    expect(evaluateDriftCorrection({
      expectedMs: 10000, actualMs: 11500, lastCorrectionAtMs: 9000, nowMs: 10000,
    }).action).toBe('cooldown');
    expect(evaluateDriftCorrection({
      expectedMs: 10000, actualMs: 11500, lastCorrectionAtMs: 8000, nowMs: 10000,
    }).action).toBe('seek');
  });

  it('never seeks the player back near its real end (N-02 / B2)', () => {
    // Stored duration is 210s, so expectedMs is clamped there, but the real
    // player duration is 274s and the player is 1s from its real end.
    const nearEnd = evaluateDriftCorrection({
      expectedMs: 210000,
      actualMs: 273000,
      lastCorrectionAtMs: 0,
      nowMs: 10000,
      playerDurationMs: 274000,
    });
    expect(nearEnd.action).toBe('none');
    expect(nearEnd.nearEnd).toBe(true);

    // More than 1500ms from the real end: the large drift still corrects.
    const notNearEnd = evaluateDriftCorrection({
      expectedMs: 210000,
      actualMs: 270000,
      lastCorrectionAtMs: 0,
      nowMs: 10000,
      playerDurationMs: 274000,
    });
    expect(notNearEnd.action).toBe('seek');
  });

  it('rejects high-RTT outliers and computes median clock offset', async () => {
    const cs = new ClockSync();
    let idx = 0;
    const fakeServerOffset = 500;
    const fakePing = async ({ clientSentAtMs }) => {
      idx += 1;
      if (idx === 5) {
        await new Promise((r) => setTimeout(r, 80)); // slow outlier
      }
      return {
        ok: true,
        clientSentAtMs,
        serverReceivedAtMs: clientSentAtMs + fakeServerOffset,
        serverSentAtMs: clientSentAtMs + fakeServerOffset,
      };
    };

    const metrics = await cs.sync(fakePing, 5);
    expect(metrics.sampleCount).toBe(3);
    expect(Math.abs(metrics.clockOffsetMs - fakeServerOffset)).toBeLessThan(60);
  });
});

// ---------------------------------------------------------------- R1 follow-up:
// playback re-application dedup. The server re-broadcasts room:state
// ~every second (each player:status report triggers one), and every
// broadcast re-ran the effect that drives the player — so play()/seek()
// were re-issued every second while the room played, restarting the
// YouTube load each time (first Play stuck on "Buffering" at 00:00 for
// ~40s) and clearing the stall watchdog before it could fire.
describe('computePlaybackSignature / shouldReapplyPlayback (R1 follow-up)', () => {
  const track = { id: 'trk-1' };
  const playback = {
    trackVersion: 3,
    playbackState: 'playing',
    anchorPositionMs: 0,
    anchorServerTimeMs: 100000,
    effectiveAtServerMs: 100000,
  };
  const signature = computePlaybackSignature(track, playback);

  it('produces a stable signature for the same command', () => {
    expect(computePlaybackSignature(track, playback)).toBe(signature);
    expect(computePlaybackSignature(track, { ...playback })).toBe(signature);
  });

  it('changes the signature when the command changes', () => {
    expect(
      computePlaybackSignature(track, { ...playback, playbackState: 'paused' })
    ).not.toBe(signature);
    expect(
      computePlaybackSignature(track, { ...playback, trackVersion: 4 })
    ).not.toBe(signature);
    expect(
      computePlaybackSignature(track, { ...playback, anchorPositionMs: 5000 })
    ).not.toBe(signature);
    expect(computePlaybackSignature({ id: 'trk-2' }, playback)).not.toBe(signature);
  });

  it('returns null without a track or playback', () => {
    expect(computePlaybackSignature(null, playback)).toBeNull();
    expect(computePlaybackSignature(track, null)).toBeNull();
  });

  it('re-applies a new command, a new track, or a changed anchor', () => {
    const base = {
      signature,
      lastSignature: signature,
      trackKey: 'trk-1:3',
      lastTrackKey: 'trk-1:3',
      livePlayerState: 'buffering',
      playbackState: 'playing',
    };
    expect(shouldReapplyPlayback({ ...base, lastSignature: 'other' })).toBe(true);
    expect(shouldReapplyPlayback({ ...base, lastTrackKey: 'trk-1:2' })).toBe(true);
    expect(
      shouldReapplyPlayback({ ...base, signature: 'trk-1:4:playing:0:100000:100000' })
    ).toBe(true);
  });

  it('does NOT re-apply the same playing command while the player is playing or starting', () => {
    const base = {
      signature,
      lastSignature: signature,
      trackKey: 'trk-1:3',
      lastTrackKey: 'trk-1:3',
      playbackState: 'playing',
    };
    for (const state of ['playing', 'buffering', 'cued', 'unstarted']) {
      expect(shouldReapplyPlayback({ ...base, livePlayerState: state })).toBe(false);
    }
  });

  it('re-applies the same playing command when the player is paused (native pause)', () => {
    const base = {
      signature,
      lastSignature: signature,
      trackKey: 'trk-1:3',
      lastTrackKey: 'trk-1:3',
      playbackState: 'playing',
    };
    for (const state of ['paused', 'ready', 'idle', 'ended', null]) {
      expect(shouldReapplyPlayback({ ...base, livePlayerState: state })).toBe(true);
    }
  });

  it('does NOT re-apply the same paused command while the player is already paused/stopped', () => {
    const base = {
      signature,
      lastSignature: signature,
      trackKey: 'trk-1:3',
      lastTrackKey: 'trk-1:3',
      playbackState: 'paused',
    };
    for (const state of ['paused', 'idle', 'ended']) {
      expect(shouldReapplyPlayback({ ...base, livePlayerState: state })).toBe(false);
    }
  });

  it('re-applies the same paused command when the player is still going', () => {
    const base = {
      signature,
      lastSignature: signature,
      trackKey: 'trk-1:3',
      lastTrackKey: 'trk-1:3',
      playbackState: 'paused',
    };
    for (const state of ['playing', 'buffering', 'cued', 'ready', null]) {
      expect(shouldReapplyPlayback({ ...base, livePlayerState: state })).toBe(true);
    }
  });
});

describe('playerHasStarted (R1 follow-up drift guard)', () => {
  it('counts playing and paused as started', () => {
    expect(playerHasStarted('playing')).toBe(true);
    expect(playerHasStarted('paused')).toBe(true);
  });

  it('counts cueing/buffering/unknown states as not started', () => {
    for (const state of ['buffering', 'cued', 'unstarted', 'idle', 'ready', 'ended', null, undefined]) {
      expect(playerHasStarted(state)).toBe(false);
    }
  });
});

// Round 4 (room P4G97R re-test): queue durations were corrupted after
// errors (Instant Crush 05:37 → 05:40, The Less I Know The Better 03:36 →
// 05:43) because the drift loop reported an errored player's duration,
// and the pill said "In sync" while the guest was ~25s ahead of the host.
describe('Round 4: duration reporting + partner drift', () => {
  const durationBase = {
    loadedId: 'a5uQMwRMHcs',
    expectedId: 'a5uQMwRMHcs',
    realDurationMs: 340000,
    storedMs: 337000,
    lastReportedMs: 0,
  };

  it('shouldReportRealDuration refuses when the player has not started the expected video', () => {
    // An errored player's getVideoUrl() still returns the failed video's
    // URL (loadedId matches) while getDuration() returns that video's
    // YouTube length — reporting it overwrites the queue item's duration
    // with the wrong value (340s for Instant Crush vs 337s stored).
    expect(shouldReportRealDuration({ ...durationBase, playerStarted: false })).toBe(false);
    expect(shouldReportRealDuration({ ...durationBase, playerStarted: true })).toBe(true);
  });

  it('resolvePlaybackStatus says syncing — not in-sync — when the partner is seconds away', () => {
    const base = {
      playerState: 'playing',
      serverPlaybackState: 'playing',
      driftMs: 0,
      hasPartner: true,
      partnerReady: true,
      meReady: true,
    };
    // My drift vs the anchor is 0, but the partner is 25s away: the tabs
    // are not in sync with each other.
    expect(resolvePlaybackStatus({ ...base, partnerDriftMs: 25000 })).toBe('syncing');
    expect(resolvePlaybackStatus({ ...base, partnerDriftMs: -25000 })).toBe('syncing');
    expect(resolvePlaybackStatus({ ...base, partnerDriftMs: 200 })).toBe('in-sync');
    // No partner position to compare against: anchor drift alone decides.
    expect(resolvePlaybackStatus({ ...base, partnerDriftMs: null })).toBe('in-sync');
  });

  it('in-sync pill does not lie at ~1.5s apart, and the window is Android-only (bugs 6+7)', () => {
    const base = {
      playerState: 'playing',
      serverPlaybackState: 'playing',
      hasPartner: true,
      partnerReady: true,
      meReady: true,
    };
    // Own 749ms + partner 1498ms apart read "In sync" before the fix.
    expect(resolvePlaybackStatus({
      ...base, driftMs: 749, partnerDriftMs: 1498, relaxedSync: true,
    })).toBe('syncing');
    // Both readings inside the relaxed 750ms window: genuinely in sync.
    expect(resolvePlaybackStatus({
      ...base, driftMs: 749, partnerDriftMs: 700, relaxedSync: true,
    })).toBe('in-sync');
    // Website/Windows tight window: 400ms is syncing, 300ms is in sync.
    expect(resolvePlaybackStatus({ ...base, driftMs: 400, partnerDriftMs: 100 })).toBe('syncing');
    expect(resolvePlaybackStatus({ ...base, driftMs: 300, partnerDriftMs: 300 })).toBe('in-sync');
    expect(resolvePlaybackStatus({ ...base, driftMs: 0, partnerDriftMs: 400 })).toBe('syncing');
  });
});

it('spaces out repeated seeks for a device with a slower buffer', () => {
  const sample = { expectedMs: 20000, actualMs: 17000, lastCorrectionAtMs: 1000, minSeekIntervalMs: 8000 };
  expect(evaluateDriftCorrection({ ...sample, nowMs: 6000 }).action).toBe('cooldown');
  expect(evaluateDriftCorrection({ ...sample, nowMs: 9000 }).action).toBe('seek');
});

describe('native player mismatch (bug 7)', () => {
  it('resumes after two polls of native pause while the room plays', () => {
    const first = evaluateNativeStateMismatch({ roomPlaybackState: 'playing', playerState: 'paused' });
    expect(first.action).toBe('wait');
    const second = evaluateNativeStateMismatch({
      roomPlaybackState: 'playing', playerState: 'paused', consecutiveCount: first.nextConsecutiveCount,
    });
    expect(second.action).toBe('resume');
  });

  it('does not fight an intentional room pause', () => {
    expect(evaluateNativeStateMismatch({ roomPlaybackState: 'paused', playerState: 'paused' }).action).toBe('none');
    // Native play against a paused room is paused again after two polls.
    const first = evaluateNativeStateMismatch({ roomPlaybackState: 'paused', playerState: 'playing' });
    expect(evaluateNativeStateMismatch({
      roomPlaybackState: 'paused', playerState: 'playing', consecutiveCount: first.nextConsecutiveCount,
    }).action).toBe('pause');
  });

  it('leader native pause becomes a room pause, never an auto-resume (bug 9)', () => {
    const first = evaluateNativeStateMismatch({
      roomPlaybackState: 'playing', playerState: 'paused', isLeader: true,
    });
    expect(first.action).toBe('wait');
    expect(evaluateNativeStateMismatch({
      roomPlaybackState: 'playing', playerState: 'paused',
      consecutiveCount: first.nextConsecutiveCount, isLeader: true,
    }).action).toBe('room-pause');
    // Non-leader correction is unchanged.
    expect(evaluateNativeStateMismatch({
      roomPlaybackState: 'playing', playerState: 'paused',
      consecutiveCount: 1, isLeader: false,
    }).action).toBe('resume');
  });

  it('ignores buffering and an advancing position', () => {
    expect(evaluateNativeStateMismatch({ roomPlaybackState: 'playing', playerState: 'buffering' }).action).toBe('none');
    expect(evaluateNativeStateMismatch({
      roomPlaybackState: 'playing', playerState: 'paused', positionAdvanced: true,
    }).action).toBe('none');
  });
});
