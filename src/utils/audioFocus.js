// Android audio-focus handling for the room player.
//
// Why this exists (1.0.5 phone bug): pressing play made the phone mute
// itself with an "Audio interrupted" toast and no sound. MainActivity
// held an AUDIOFOCUS_GAIN request from onCreate; when the YouTube iframe
// / Chromium WebView started the audible stream it requested focus for
// itself, Android treated that as a new client, and MainActivity's
// listener got AUDIOFOCUS_LOSS — the app stole focus from itself, JS
// muted the player, and nothing ever unmuted it.
//
// Native no longer requests focus (Chromium owns the audible stream),
// but JS still guards here, because a focus-loss event can still arrive
// around our own playback start (other native audio paths, future
// bridge changes) and must not silence the song the user just started.
//
// Rules:
// - A "pause" loss within SELF_STEAL_WINDOW_MS of our own playback
//   start is ignored, once per play start. A real interruption (call,
//   another app) outside that window still mutes this phone only.
// - "noisy" (headphones disconnected) is never a self-steal: it always
//   mutes this phone only, even right after play starts.
// - If WE muted for an interruption, "resume" unmutes. A mute the user
//   chose themselves is never overridden.
// - "duck" lowers volume and "resume" restores exactly what it was.

export const SELF_STEAL_WINDOW_MS = 2000;

export function createAudioFocusState() {
  return {
    playStartedAt: null,
    guardArmed: false,
    mutedByInterruption: false,
    duckRestoreVolume: null,
  };
}

/** Call when playback starts (including a new track while playing). */
export function notePlaybackStarted(state, now = Date.now()) {
  state.playStartedAt = now;
  state.guardArmed = true;
  return state;
}

export function notePlaybackStopped(state) {
  state.playStartedAt = null;
  state.guardArmed = false;
  return state;
}

/** The user tapped mute/unmute themselves: their choice wins from now. */
export function noteUserMuteToggle(state) {
  state.mutedByInterruption = false;
  return state;
}

/**
 * Feed one native focus event in, get the effects to apply out.
 * Effects: { type: 'mute'|'already-muted', reason } |
 *          { type: 'unmute' } |
 *          { type: 'duck'|'restore-volume', volume }
 */
export function handleAudioFocus(state, focusState, { now = Date.now(), isPlaying = false, muted = false, volume = 0.8 } = {}) {
  const effects = [];
  if (focusState === 'pause' || focusState === 'noisy') {
    if (!isPlaying) return effects;
    if (focusState === 'pause' && state.guardArmed) {
      state.guardArmed = false;
      const sinceStart = state.playStartedAt == null ? Infinity : now - state.playStartedAt;
      if (sinceStart >= 0 && sinceStart <= SELF_STEAL_WINDOW_MS) {
        // Our own player just took focus from our own native request.
        return effects;
      }
    }
    if (muted) {
      effects.push({ type: 'already-muted', reason: focusState });
    } else {
      state.mutedByInterruption = true;
      effects.push({ type: 'mute', reason: focusState });
    }
    return effects;
  }
  if (focusState === 'duck') {
    if (state.duckRestoreVolume == null) {
      state.duckRestoreVolume = volume;
      effects.push({ type: 'duck', volume: Math.min(volume, 0.25) });
    }
    return effects;
  }
  if (focusState === 'resume') {
    if (state.mutedByInterruption) {
      state.mutedByInterruption = false;
      if (muted) effects.push({ type: 'unmute' });
    }
    if (state.duckRestoreVolume != null) {
      effects.push({ type: 'restore-volume', volume: state.duckRestoreVolume });
      state.duckRestoreVolume = null;
    }
    return effects;
  }
  return effects;
}
