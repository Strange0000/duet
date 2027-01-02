import { BasePlayer } from './BasePlayer.js';
import { isAndroidApp } from '../utils/androidApp.js';

let ytApiPromise = null;

// Bug 11: data-saver toggle (RoomView) writes this key; quality must
// follow it live, not only at onReady.
export const DATA_SAVER_KEY = 'duet-data-saver';

export function preferredPlaybackQuality() {
  try {
    return localStorage.getItem(DATA_SAVER_KEY) === '1' ? 'small' : 'medium';
  } catch {
    return 'medium';
  }
}

// Cap quality on Android + Windows desktop: uncapped HD in the small
// stage stalls on "Buffering" (audio-first app). Website unchanged.
const isDesktopBuild = () => import.meta.env.VITE_DUET_DESKTOP === '1'
  || (typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__));
function loadOptions(videoId, startSeconds) {
  return {
    videoId,
    startSeconds,
    ...((isAndroidApp() || isDesktopBuild()) ? { suggestedQuality: preferredPlaybackQuality() } : {}),
  };
}

const YT_LOAD_TIMEOUT_MS = 15000;

export function usesAppleMobilePlayback() {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function preloadYouTubeAPI() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('YouTube API requires a browser environment'));
  }
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve, reject) => {
    const src = 'https://www.youtube.com/iframe_api';
    const existingScript = document.querySelector(`script[src="${src}"]`);
    const script = existingScript || document.createElement('script');
    const previousReady = window.onYouTubeIframeAPIReady;
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(poll);
      script.removeEventListener('error', fail);
      if (window.onYouTubeIframeAPIReady === ready) {
        window.onYouTubeIframeAPIReady = previousReady;
      }
    };
    const fail = () => {
      cleanup();
      script.remove();
      ytApiPromise = null;
      reject(new Error('Could not reach YouTube. Check your connection or video blockers, then try Reload player.'));
    };
    const succeed = () => {
      if (!window.YT?.Player) return;
      cleanup();
      resolve(window.YT);
    };
    const ready = () => {
      try {
        previousReady?.();
      } finally {
        succeed();
      }
    };
    const timer = setTimeout(fail, YT_LOAD_TIMEOUT_MS);
    const poll = setInterval(succeed, 250);
    script.addEventListener('error', fail, { once: true });
    window.onYouTubeIframeAPIReady = ready;

    if (!existingScript) {
      script.src = src;
      script.async = true;
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

const YT_ERROR_MESSAGES = {
  2: 'Invalid YouTube video ID.',
  5: 'HTML5 player playback error.',
  100: 'This video was removed or marked private.',
  101: 'The video owner disabled playback on external sites.',
  150: 'The video owner disabled embedding for this track.',
  153: 'YouTube could not verify this embedded player. Try Reload player.'
};

/**
 * Official YouTube IFrame Player API adapter.
 * Always renders into a visible, properly sized container with native controls & branding preserved.
 */
export class YouTubePlayer extends BasePlayer {
  constructor(callbacks = {}) {
    super(callbacks);
    this.player = null;
    this.iframeVersion = 0;
    this.containerEl = null;
    this.currentVideoId = null;
    this.state = 'idle';
    this.isReady = false;
    this.pendingVideo = null;
    // R1: the videoId that has actually reached PLAYING at least once.
    // A video that was only cued (cueVideoById) often never starts when
    // playVideo() is called on it — it sits on "Buffering" at 00:00.
    this.hasPlayedVideoId = null;
    // R1 (follow-up): the videoId a loadVideoById was issued for and which
    // has not yet reached PLAYING. Re-issuing loadVideoById for the same
    // video restarts its buffering from scratch — and the room state is
    // re-broadcast ~every second, so play() was called again and again and
    // a first Play never finished loading. A play() that arrives while the
    // load is already in flight must NOT reload; it just calls playVideo().
    this.loadIssuedForVideoId = null;
    // F1 (PR #5 follow-up): the videoId whose load last failed, and whether
    // the player instance itself is suspect. The live re-test showed that
    // once one load errored (embedding-disabled), EVERY later load failed —
    // including a video that had played fine minutes earlier — and the
    // watchdog's single play() retry (which re-issues loadVideoById) failed
    // too. Whether the instance is dead or YouTube refused transiently, the
    // only in-code recovery is a fresh player instance (recoverIfFailed,
    // bounded to once per video).
    this.playerFailed = false;
    this.failedVideoId = null;
    this.recoveredVideoId = null;
    // Round 4: the error code of the last failure, and whether it means
    // the video is genuinely embed-blocked (100/101/150). The
    // "already failed on a fresh instance" guard must only block reloads
    // of a genuinely embed-blocked video; codes 2/5 mean the player
    // itself is broken, and a reload after a recovery must be allowed.
    this.failedCode = null;
    this.failedIsEmbedBlocked = false;
    // Round 4: serializes recoveries. The B1 effect fires on every
    // room:state broadcast (~every second), so without this a second
    // recovery could start while the first is still awaiting
    // initialize(), and its destroy() could kill the just-created player.
    this.recoveringPromise = null;
    // Round 4: how long a (re-)initialization may take before it is
    // treated as failed. The old code awaited onReady forever: if a
    // re-init hung, loadTrack/play() hung with it and the player was
    // dead with no error surfaced.
    this.readyTimeoutMs = 10000;
    this.volume = 0.85;
    this.muted = false;
    this.appliedQuality = null;
  }

  getCapabilities() {
    return {
      canSeek: true,
      canAdjustSpeed: false,
      canReportPosition: true,
      requiresGesture: true,
      hasNativeControls: true,
      canSchedule: false,
      backgroundPlayback: false,
    };
  }

  async initialize(containerEl) {
    if (!containerEl) throw new Error('Visible YouTube container element is required');
    this.containerEl = containerEl;
    const version = ++this.iframeVersion;
    const isCurrent = () => this.iframeVersion === version;
    const YT = await preloadYouTubeAPI();
    if (!isCurrent()) throw new Error('YouTube player was replaced');

    // Ensure mount node inside container
    containerEl.innerHTML = '';
    const mountEl = document.createElement('div');
    mountEl.style.width = '100%';
    mountEl.style.height = '100%';
    containerEl.appendChild(mountEl);

    await new Promise((resolve, reject) => {
      // Round 4: a re-init that never fires onReady used to hang forever
      // (loadTrack/play() await initialize()), leaving the player dead
      // with no error surfaced. Bound it so a hung init fails loudly and
      // the recovery can be retried / the "Reload player" control offered.
      const timer = setTimeout(() => {
        if (isCurrent()) this.iframeVersion++;
        reject(new Error('YouTube player did not become ready'));
      }, this.readyTimeoutMs);
      this.player = new YT.Player(mountEl, {
        width: '100%',
        height: '100%',
        playerVars: {
          playsinline: 1,
          // R6 (1.0.34): Duet owns the controls; hide native ones
          // (YouTube still shows branding/title — cannot be removed).
          controls: 0,
          disablekb: 1,
          fs: 0,
          rel: 0,
          modestbranding: 0,
          origin: window.location.origin,
          enablejsapi: 1,
        },
        events: {
          onReady: () => {
            clearTimeout(timer);
            if (!isCurrent()) {
              reject(new Error('YouTube player was replaced'));
              return;
            }
            this.isReady = true;
            this.state = 'ready';
            // Android phone: cap quality so the small stage does not
            // pull HD video and stall on "Buffering" (audio-first app).
            this.appliedQuality = null;
            this.applyDataSaverQuality(true);
            this.callbacks.onReady?.();
            if (this.pendingVideo) {
              const { videoId, startSec, shouldPlay } = this.pendingVideo;
              this.pendingVideo = null;
              // B1: load AND play when the room is playing, otherwise cue paused.
              if (shouldPlay) {
                this.loadIssuedForVideoId = videoId;
                this.player.loadVideoById(loadOptions(videoId, startSec));
              } else {
                this.player.cueVideoById(loadOptions(videoId, startSec));
              }
            }
            // Apply any volume/muted state set before the player was ready.
            try {
              this.player.setVolume(Math.round(this.volume * 100));
              if (this.muted) this.player.mute();
            } catch {
              // Ignore — volume can be re-applied later via setVolume/setMuted
            }
            resolve();
          },
          onStateChange: (event) => {
            if (!isCurrent()) return;
            this.updateIframeState(event.data);
          },
          onAutoplayBlocked: () => {
            if (!isCurrent()) return;
            this.loadIssuedForVideoId = null;
            this.state = 'cued';
            this.callbacks.onStateChange?.('cued');
            this.callbacks.onAutoplayBlocked?.();
          },
          onError: (event) => {
            if (!isCurrent()) return;
            const code = event.data;
            const message = YT_ERROR_MESSAGES[code] || `YouTube player error (${code})`;
            const isEmbedBlocked = code === 101 || code === 150 || code === 100;
            // F1: a failed load must not block a retry — clear
            // the in-flight marker so the next play() can force-load again.
            this.loadIssuedForVideoId = null;
            // F1: record the failure as STATE, not just a callback. Before
            // this, `this.state` stayed 'buffering' after an error, so the
            // dedup (shouldReapplyPlayback) treated the player as "already
            // trying to start" and the effect never retried — the player sat
            // on YouTube's error screen forever. 'error' is not in the
            // dedup's leave-alone list, so a re-apply is now allowed, and
            // the status pill shows the failure honestly instead of
            // "Buffering". The instance itself is marked suspect: the live
            // re-test showed every later load failing after one error, so
            // the next load/play recreates the player (once per video).
            this.state = 'error';
            const isLoadFailure = code === 2 || code === 5 || code === 100 || code === 101 || code === 150;
            if (isLoadFailure && this.currentVideoId) {
              this.playerFailed = true;
              this.failedVideoId = this.currentVideoId;
              // Round 4: remember WHAT failed, not just that it failed.
              // The "already failed on a fresh instance" guard must only
              // block reloads of a video that is genuinely embed-blocked
              // (100/101/150). Codes 2/5 mean the player itself is broken,
              // and a reload after a recovery must be allowed.
              this.failedCode = code;
              this.failedIsEmbedBlocked = isEmbedBlocked;
            }
            this.callbacks.onStateChange?.('error');
            this.callbacks.onError?.({ code, message, isEmbedBlocked });
          },
        },
      });
    });
  }

  /**
   * Bug 11: apply the data-saver quality to the EXISTING player. The
   * toggle only writes localStorage (same-tab writes fire no storage
   * event), so RoomContext's 1s poll calls this; it no-ops unless the
   * preferred quality changed since the last apply. New tracks also get
   * suggestedQuality on load/cue and a forced re-apply on PLAYING
   * (YouTube can reset quality per video). Android-only, as before:
   * the toggle only exists in the Android room menu.
   */
  applyDataSaverQuality(force = false) {
    if (!isAndroidApp() || !this.isReady || !this.player?.setPlaybackQuality) return false;
    const quality = preferredPlaybackQuality();
    if (!force && quality === this.appliedQuality) return false;
    try {
      this.player.setPlaybackQuality(quality);
      this.appliedQuality = quality;
      return true;
    } catch {
      return false; /* quality API optional */
    }
  }

  updateIframeState(code) {
    const codes = window.YT?.PlayerState;
    if (!codes || typeof code !== 'number') return;
    const state = code === codes.PLAYING ? 'playing'
      : code === codes.PAUSED ? 'paused'
        : code === codes.BUFFERING ? 'buffering'
          : code === codes.CUED ? 'cued'
            : code === codes.UNSTARTED ? 'unstarted'
              : code === codes.ENDED ? 'ended' : null;
    if (!state || state === this.state || (this.playerFailed && state !== 'playing')) return;

    const loadedId = this.readLoadedVideoId();
    if (this.currentVideoId && loadedId && loadedId !== this.currentVideoId &&
        (state === 'playing' || state === 'paused' || state === 'ended')) return;
    if (state === 'ended' && this.currentVideoId && this.hasPlayedVideoId !== this.currentVideoId) return;

    this.state = state;
    if (state === 'playing') {
      // Bug 11: a new video can reset quality; re-apply per track.
      this.applyDataSaverQuality(true);
      this.hasPlayedVideoId = this.currentVideoId;
      this.loadIssuedForVideoId = null;
      this.playerFailed = false;
      this.failedVideoId = null;
      this.recoveredVideoId = null;
      this.failedCode = null;
      this.failedIsEmbedBlocked = false;
    }
    this.callbacks.onStateChange?.(state);
    if (state === 'ended') this.callbacks.onEnded?.();
  }

  /**
   * F1: recreate the player instance after a load failure, bounded to once
   * per video. A failed YT.Player can refuse every later load (the live
   * re-test: even a video that had played fine minutes earlier showed
   * "Video unavailable" after one error), so retrying loadVideoById on the
   * same instance is not a recovery. A fresh instance is. The bound keeps a
   * genuinely blocked video from thrashing the iframe on every room:state
   * re-broadcast (~1/s): after one recovery for a video, further failures
   * for that video surface the error banner (with "Play next song") instead
   * of re-creating the player again. Returns true when a recovery happened.
   * Safe to call when nothing failed (returns false immediately).
   *
   * Round 4: takes the TARGET video id. The old signature evaluated the
   * bound against this.currentVideoId, and loadTrack called it BEFORE
   * updating currentVideoId — so after Instant Crush failed and was
   * recovered once, a track change to The Less I Know The Better loaded
   * it on the already-failed instance (recoveredVideoId was still
   * Instant Crush, so the bound matched the OLD video), and Previous
   * back to Midnight City did the same. Every load after the first error
   * failed until a full page reload. Callers now pass the video they are
   * about to load/play. Concurrent calls share one recovery (the B1
   * effect fires ~every second and would otherwise start overlapping
   * recoveries that destroy each other's fresh instance).
   */
  async recoverIfFailed(targetVideoId) {
    if (!this.playerFailed || !this.containerEl) return false;
    const videoId = targetVideoId || this.currentVideoId;
    if (!videoId || this.recoveredVideoId === videoId) return false;
    // Serialize: a recovery already in flight is awaited, not duplicated.
    if (this.recoveringPromise) return this.recoveringPromise;
    this.recoveringPromise = (async () => {
      this.recoveredVideoId = videoId;
      this.playerFailed = false;
      this.failedVideoId = null;
      this.failedCode = null;
      this.failedIsEmbedBlocked = false;
      this.iframeVersion++;
      try {
        this.player?.destroy?.();
      } catch {
        // Ignore cleanup error
      }
      this.player = null;
      this.isReady = false;
      this.hasPlayedVideoId = null;
      this.loadIssuedForVideoId = null;
      this.pendingVideo = null;
      this.state = 'idle';
      try {
        await this.initialize(this.containerEl);
        return true;
      } catch (err) {
        // Round 4: a re-init that fails (e.g. the ready timeout fired)
        // must NOT spend the recovery budget — otherwise the player is
        // permanently dead with no retry. Reset the bound so the next
        // load/play (or "Reload player") can try again.
        this.recoveredVideoId = null;
        this.playerFailed = true;
        this.failedVideoId = videoId;
        this.state = 'error';
        this.callbacks.onError?.({
          code: 'INIT_FAILED',
          message: 'The YouTube player did not start — try Reload player.',
          isEmbedBlocked: false,
        });
        return false;
      } finally {
        this.recoveringPromise = null;
      }
    })();
    return this.recoveringPromise;
  }

  /**
   * Round 4: full in-app player reset — what a page reload does, without
   * reloading the page. Destroys the player, clears ALL failure/marker
   * state (including the once-per-video recovery bound, which is what made
   * the player stay dead after one error), and initializes a fresh
   * instance. The error banner's "Reload player" button calls this.
   * Returns true when the fresh instance became ready.
   */
  async reloadPlayer() {
    if (!this.containerEl) return false;
    if (this.recoveringPromise) {
      const ok = await this.recoveringPromise;
      if (ok) return true;
    }
    this.iframeVersion++;
    try {
      this.player?.destroy?.();
    } catch {
      // Ignore cleanup error
    }
    this.player = null;
    this.isReady = false;
    this.playerFailed = false;
    this.failedVideoId = null;
    this.recoveredVideoId = null;
    this.failedCode = null;
    this.failedIsEmbedBlocked = false;
    this.hasPlayedVideoId = null;
    this.loadIssuedForVideoId = null;
    this.pendingVideo = null;
    this.recoveringPromise = null;
    this.state = 'idle';
    try {
      await this.initialize(this.containerEl);
      return true;
    } catch {
      this.state = 'error';
      return false;
    }
  }

  async loadTrack(track, startPositionMs = 0, shouldPlay = false) {
    const videoId = track?.youtubeId;
    if (!videoId) {
      this.callbacks.onError?.({
        code: 'NO_YOUTUBE_ID',
        message: 'This track does not have a verified embeddable YouTube video ID.',
        isEmbedBlocked: true,
      });
      return;
    }

    // Round 4: recover for the video about to be loaded — NOT the previous
    // one. The old code called recoverIfFailed() before currentVideoId was
    // updated, so the recovery bound was evaluated against the OLD track
    // and a track change after an error loaded the new video on the dead
    // instance with no recovery. Capture the same-video check first.
    const isSameVideo = this.currentVideoId === videoId;
    this.currentVideoId = videoId;
    this.targetStartPositionMs = startPositionMs;
    const recovered = await this.recoverIfFailed(videoId);

    const startSec = Math.max(0, startPositionMs / 1000);
    if (isSameVideo && !recovered && shouldPlay) {
      await this.play(startPositionMs);
      return;
    }
    if (isSameVideo && !recovered && this.hasPlayedVideoId === videoId && this.readLoadedVideoId() === videoId) {
      await this.pause();
      await this.seek(startPositionMs);
      return;
    }

    this.hasPlayedVideoId = null;
    this.loadIssuedForVideoId = null;
    if (!this.isReady || !this.player) {
      this.pendingVideo = { videoId, startSec, shouldPlay };
      return;
    }

    // B1: cueVideoById loads paused, so a play() issued right after it is
    // lost while the video is still loading and the OLD video keeps playing.
    // loadVideoById loads AND plays, so use it when the room is playing.
    if (shouldPlay) {
      this.restartPlayback(startPositionMs);
    } else {
      this.state = 'cued';
      this.callbacks.onStateChange?.('cued');
      this.player.cueVideoById(loadOptions(videoId, startSec));
    }
  }

  resumeFromGesture(positionMs, { restart = false } = {}) {
    if (!this.isReady || !this.player || !this.currentVideoId || this.playerFailed) return false;
    if (restart || (this.hasPlayedVideoId !== this.currentVideoId && this.loadIssuedForVideoId !== this.currentVideoId)) {
      this.restartPlayback(positionMs);
    } else {
      if (this.state !== 'buffering' && !this.loadIssuedForVideoId &&
          this.readLoadedVideoId() === this.currentVideoId && Math.abs(positionMs / 1000 - (this.player.getCurrentTime?.() || 0)) > 0.45) {
        this.player.seekTo(Math.max(0, positionMs / 1000), true);
      }
      this.player.playVideo();
    }
    return true;
  }

  restartPlayback(positionMs) {
    if (!this.isReady || !this.player || !this.currentVideoId || this.failedIsEmbedBlocked) return;
    this.targetStartPositionMs = positionMs;
    this.loadIssuedForVideoId = this.currentVideoId;
    if (this.state !== 'buffering') {
      this.state = 'buffering';
      this.callbacks.onStateChange?.('buffering');
    }
    this.player.loadVideoById(loadOptions(
      this.currentVideoId,
      Math.max(0, positionMs / 1000),
    ));
  }

  async play(positionMs) {
    if (!this.isReady || !this.player) {
      // Round 4: a previous recovery's re-init may have failed (timed
      // out) — the player instance is attached but will never become
      // ready, so merely storing pendingVideo would leave the player
      // dead forever: the pending video only loads if onReady ever
      // fires, and it won't for a failed init. The failed re-init reset
      // the recovery budget, so retry the recovery here (concurrent
      // calls share one recovery). If it still fails, fall back to
      // storing the intent for onReady.
      if (this.playerFailed && this.currentVideoId) {
        const recovered = await this.recoverIfFailed(this.currentVideoId);
        if (!recovered || !this.isReady || !this.player) {
          if (this.pendingVideo) {
            this.pendingVideo.shouldPlay = true;
          } else {
            this.pendingVideo = { videoId: this.currentVideoId, startSec: 0, shouldPlay: true };
          }
          return;
        }
        // Recovered: fall through to the normal play path below.
      } else {
        // R1: a play() issued while the player is still initialising used to
        // be silently dropped, and the UI spun on "Loading…" forever. Remember
        // the intent so onReady loads AND plays instead of cueing paused.
        if (this.pendingVideo) {
          this.pendingVideo.shouldPlay = true;
        } else if (this.currentVideoId) {
          this.pendingVideo = { videoId: this.currentVideoId, startSec: 0, shouldPlay: true };
        }
        return;
      }
    }
    // R1: a video that was only cued (cueVideoById) often never starts on
    // playVideo() — the live test's first Play sat on "Buffering" at 00:00
    // for ~40s in both YouTube and Audio Only modes, while loadVideoById
    // (the path Next uses) started at once. Force a real load+play for a
    // video that has never actually played yet.
    // R1 (follow-up): but ONLY when no load is already in flight for this
    // video. play() is called again on every room:state re-broadcast
    // (~every second), and re-issuing loadVideoById restarts the buffering
    // from scratch each time — that was the actual stall. While the load
    // is in flight, just call playVideo() (a no-op while buffering) and
    // let the load finish.
    // F1: recover a dead instance first (once per video), and never re-issue
    // a load for a video that already failed on a FRESH instance — the error
    // banner (with "Play next song") is the way out, not a reload loop.
    // Round 4: recover for the CURRENT video, and the "already failed"
    // guard only applies when the failure was genuinely embed-blocked
    // (100/101/150). For other codes (2/5) the player itself is broken,
    // so a reload after a recovery must be allowed — otherwise a
    // previously-good video can never be played again in the session.
    await this.recoverIfFailed(this.currentVideoId);
    if (this.currentVideoId && this.hasPlayedVideoId !== this.currentVideoId) {
      if (this.loadIssuedForVideoId === this.currentVideoId) {
        // The scheduled room command can arrive while a trusted tap is
        // already starting this video. Leave that request alone.
        if (!Number.isFinite(positionMs)) this.player.playVideo();
        return;
      }
      if (
        this.failedVideoId === this.currentVideoId &&
        this.recoveredVideoId === this.currentVideoId &&
        this.failedIsEmbedBlocked
      ) {
        this.player.playVideo();
        return;
      }
      let startMs = positionMs ?? this.targetStartPositionMs ?? 0;
      if (positionMs == null && this.readLoadedVideoId() === this.currentVideoId) {
        startMs = Math.max(0, this.player.getCurrentTime?.() || 0) * 1000;
      }
      this.restartPlayback(startMs);
      return;
    }
    if (Number.isFinite(positionMs) && this.state !== 'buffering' &&
        this.readLoadedVideoId() === this.currentVideoId &&
        Math.abs(positionMs - await this.getPosition()) > 450) {
      await this.seek(positionMs);
    }
    this.player.playVideo();
  }

  async pause() {
    if (this.pendingVideo) this.pendingVideo.shouldPlay = false;
    this.loadIssuedForVideoId = null;
    if (!this.isReady || !this.player) return;
    this.player.pauseVideo();
  }

  async seek(positionMs) {
    if (!this.isReady || !this.player) return;
    this.player.seekTo(Math.max(0, positionMs / 1000), true);
  }

  async getPosition() {
    if (!this.isReady || !this.player || typeof this.player.getCurrentTime !== 'function') {
      return 0;
    }
    // E-25: while a new video is transitioning/cueing, getCurrentTime() still
    // returns the preceding video's current position (e.g. 19s). Check if the
    // loaded video matches currentVideoId; if not, return target start pos (0).
    if (this.currentVideoId && this.readLoadedVideoId() !== this.currentVideoId) {
      return this.targetStartPositionMs || 0;
    }
    return Math.max(0, Math.round(this.player.getCurrentTime() * 1000));
  }

  async getDuration() {
    // The iframe can still return the preceding video's duration while the
    // next video buffers or fails. Wait for confirmed playback of this ID.
    if (!this.isReady || this.state !== 'playing' || !this.currentVideoId ||
        this.readLoadedVideoId() !== this.currentVideoId) return 0;
    return Math.max(0, Math.round((this.player?.getDuration?.() || 0) * 1000));
  }

  // The video ID the YouTube player has ACTUALLY loaded right now, parsed
  // from getVideoUrl(). This is the ground truth — currentVideoId is set
  // when loadTrack is called, before the new video finishes loading, so it
  // cannot tell the drift loop whether the new video is on screen yet (B1).
  readLoadedVideoId() {
    try {
      const url = this.player?.getVideoUrl?.();
      if (typeof url === 'string' && url) {
        const parsed = new URL(url);
        const videoId = parsed.searchParams.get('v') ||
          (/^\/(embed|shorts|live)\//.test(parsed.pathname) || parsed.hostname === 'youtu.be'
            ? parsed.pathname.split('/').at(-1)
            : null);
        if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) return videoId;
      }
    } catch {
      // An unreadable URL cannot confirm the video identity.
    }
    try {
      const videoId = this.player?.getVideoData?.()?.video_id;
      return typeof videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(videoId) ? videoId : null;
    } catch {
      return null;
    }
  }

  // Leave genuine buffering alone. A paused or cued iframe can be nudged
  // without discarding the media it has already fetched.
  retrySlowPlayback() {
    if (!this.isReady || !this.player || this.playerFailed ||
        !['paused', 'cued', 'unstarted'].includes(this.state)) return false;
    this.player.playVideo();
    return true;
  }

  async getLoadedVideoId() {
    return this.readLoadedVideoId() || null;
  }

  getBufferedFraction() {
    try {
      const fraction = this.player?.getVideoLoadedFraction?.();
      return Number.isFinite(fraction) ? fraction : 0;
    } catch {
      return 0;
    }
  }

  async getState() {
    if (this.isReady && this.currentVideoId && this.state !== 'error' &&
        this.readLoadedVideoId() === this.currentVideoId) {
      try {
        const code = this.player?.getPlayerState?.();
        // While a load is pending, old paused/cued readings can precede the
        // first buffering event. A live PLAYING reading confirms startup.
        if (!this.loadIssuedForVideoId || code === window.YT?.PlayerState?.PLAYING) {
          this.updateIframeState(code);
        }
      } catch {
        // Keep the last event when the iframe cannot be queried.
      }
    }
    return this.state;
  }

  async setVolume(volume01) {
    this.volume = Math.max(0, Math.min(1, Number(volume01) || 0));
    if (!this.isReady || !this.player || typeof this.player.setVolume !== 'function') return;
    try {
      this.player.setVolume(Math.round(this.volume * 100));
    } catch {
      // Ignore
    }
  }

  async setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.isReady || !this.player) return;
    try {
      if (this.muted) this.player.mute();
      else this.player.unMute();
    } catch {
      // Ignore
    }
  }

  async getVolume() {
    if (this.isReady && this.player && typeof this.player.getVolume === 'function') {
      try {
        return Math.max(0, Math.min(1, this.player.getVolume() / 100));
      } catch {
        // Fall through to the stored value
      }
    }
    return this.muted ? 0 : this.volume;
  }

  async destroy() {
    this.iframeVersion++;
    try {
      this.player?.destroy?.();
    } catch {
      // Ignore cleanup error
    }
    this.player = null;
    this.isReady = false;
    this.currentVideoId = null;
    this.hasPlayedVideoId = null;
    this.loadIssuedForVideoId = null;
    this.pendingVideo = null;
    this.playerFailed = false;
    this.failedVideoId = null;
    this.recoveredVideoId = null;
    this.failedCode = null;
    this.failedIsEmbedBlocked = false;
    this.recoveringPromise = null;
  }
}
