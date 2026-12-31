// Batch B (1.0.29): room/playback confirmed-bug fixes.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { evaluateNativeStateMismatch } from '../src/utils/playbackSync.js';
import { handleNativeBackButton } from '../src/services/nativePlatform.js';
import { RoomAudioPlayer } from '../src/players/SaavnPlayer.js';
import { createScreenCanvasTrack } from '../src/utils/androidScreenShare.js';

const read = (p) => readFileSync(p, 'utf8');

describe('batch B version', () => {
  it('ships at least 1.0.30 / 429', () => {
    const gradle = read('android/app/build.gradle');
    expect(gradle).toMatch(/appVersionName = '1\.0\.(3[0-9]|[4-9][0-9])'/);
    expect(Number(gradle.match(/appVersionCode = (\d+)/)[1])).toBeGreaterThanOrEqual(429);
  });
});

describe('B1 leader native play/pause symmetry', () => {
  it('leader native-play becomes a room play, non-leader is corrected', () => {
    const base = { roomPlaybackState: 'paused', playerState: 'playing', previousMismatch: 'native-play', consecutiveCount: 1 };
    expect(evaluateNativeStateMismatch({ ...base, isLeader: true }).action).toBe('room-play');
    expect(evaluateNativeStateMismatch({ ...base, isLeader: false }).action).toBe('pause');
  });

  it('leader native-pause still needs the observed-playing guard', () => {
    const base = { roomPlaybackState: 'playing', playerState: 'paused', previousMismatch: 'native-pause', consecutiveCount: 1, isLeader: true };
    expect(evaluateNativeStateMismatch({ ...base, canLeaderPause: true }).action).toBe('room-pause');
    expect(evaluateNativeStateMismatch({ ...base, canLeaderPause: false }).action).toBe('resume');
  });

  it('a changed mismatch type restarts the two-poll confirmation', () => {
    const flipped = evaluateNativeStateMismatch({
      roomPlaybackState: 'paused', playerState: 'playing',
      previousMismatch: 'native-pause', consecutiveCount: 1, isLeader: true,
    });
    expect(flipped.action).toBe('wait');
    expect(flipped.nextConsecutiveCount).toBe(1);
  });

  it('caller sends room play at the leader position and tracks mismatch type', () => {
    const ctx = read('src/context/RoomContext.jsx');
    expect(ctx).toContain("mismatchEval.action === 'room-play'");
    expect(ctx).toContain('previousMismatch: nativeMismatchRef.current.mismatch');
    expect(ctx).toContain('exactPosition: true');
  });
});

describe('B3/B4/B10 RoomView transport fixes', () => {
  const view = read('src/components/RoomView.jsx');
  it('clears optimistic scrub when a step does not change track', () => {
    expect(view).toContain('res.state?.playback?.trackVersion === roomState?.playback?.trackVersion');
  });
  it('native media play/pause gates on room state, not local player', () => {
    expect(view).toContain("action === 'pause' && transportRef.current.serverPlaying");
    expect(view).toContain("action === 'play' && !transportRef.current.serverPlaying");
  });
  it('next-up does not wrap at the last song', () => {
    expect(view).toContain('currentQueueIndex < queue.length - 1');
    expect(view).not.toContain('queue[(currentQueueIndex + 1) % queue.length]');
  });
  it('auto-skip covers dead audio tracks', () => {
    expect(view).toContain('/_AUDIO$/.test(String(playerError.code');
  });
});

describe('B6 dock popup resize/drag', () => {
  const view = read('src/components/RoomView.jsx');
  it('clamps with the new size on resize and pinch, every edge', () => {
    expect(view).toContain('size?.width || el?.offsetWidth');
    expect(view).toContain('{ width, height: (drag.height || 240) + grown * 9 / 16 }');
    expect(view).toContain('{ width, height: (dockPinchRef.current.height || 240) + grown * 9 / 16 }');
  });
  it('drag does not start on play/mute/fullscreen buttons', () => {
    expect(view).toContain("button:not(.dock-restore)");
  });
  it('re-clamps on window resize/rotate', () => {
    expect(view).toContain("window.addEventListener('resize', onResize)");
  });
});

describe('B5 back button exits fullscreen before hidden panels', () => {
  it('fullscreen wins over karaoke/settings', () => {
    const click = vi.fn();
    const doc = {
      querySelector: (sel) => {
        if (sel.includes('data-android-fullscreen')) return { click };
        if (sel === '.karaoke-stage') return {};
        if (sel.includes('.room-settings')) return { click: vi.fn() };
        return null;
      },
    };
    expect(handleNativeBackButton({ canGoBack: true }, { document: doc, window: {}, exitApp: vi.fn() }))
      .toBe('closed-fullscreen');
    expect(click).toHaveBeenCalledOnce();
  });
});

describe('B7 track-bound transport commands', () => {
  it('client stamps expectedTrackVersion and never retries across a track change', () => {
    const ctx = read('src/context/RoomContext.jsx');
    expect(ctx).toContain("'player:play', 'player:pause', 'player:seek'");
    expect(ctx).toContain('expectedTrackVersion: startTrackVersion');
    expect(ctx).toContain('trackChangedSinceStart');
  });
});

describe('B8 audio player error recovery', () => {
  it('play() retries the load after a resolve error', async () => {
    const AudioStub = class {
      pause() {} load() {} removeAttribute() {}
      async play() {}
    };
    vi.stubGlobal('Audio', AudioStub);
    let attempts = 0;
    const player = new RoomAudioPlayer({}, {
      resolve: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('network');
        return 'https://example.invalid/track.mp3';
      },
    }, 'saavn');
    await player.loadTrack({ saavnId: 'abc' }, 5000, true);
    expect(await player.getState()).toBe('error');
    await player.play();
    expect(attempts).toBe(2);
    expect(await player.getLoadedVideoId()).toBe('abc');
    await player.destroy();
    vi.unstubAllGlobals();
  });
});

describe('B9 screen-share canvas rotation', () => {
  it('resizes canvas to the frame aspect instead of stretching', () => {
    const ctx = { fillRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn() };
    const mst = { stop: vi.fn(), requestFrame: vi.fn() };
    const canvas = {
      width: 0, height: 0,
      getContext: () => ctx,
      captureStream: () => ({ getVideoTracks: () => [mst] }),
    };
    const images = [];
    class FakeImage {
      constructor() { images.push(this); }
      set src(v) { this._src = v; }
      get src() { return this._src; }
    }
    const track = createScreenCanvasTrack({
      width: 540, height: 1170,
      doc: { createElement: () => canvas },
      ImageCtor: FakeImage,
    });
    track.drawFrame('AAA');
    images[0].naturalWidth = 1170;
    images[0].naturalHeight = 540;
    images[0].onload();
    expect(canvas.width).toBe(1170);
    expect(canvas.height).toBe(540);
    expect(ctx.drawImage).toHaveBeenCalledWith(images[0], 0, 0, 1170, 540);
    track.stop();
  });
});

describe('audit Highs: mic / screen capture / PiP', () => {
  it('mic restart respects latest mute intent', () => {
    const voice = read('src/components/RoomVoice.jsx');
    expect(voice).toContain('micIntentRef.current = enabled');
    expect(voice).toContain('} else if (!pub.isMuted && pub.mute) {');
  });
  it('late screen-share consent after cancel does not start capture', () => {
    const main = read('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java');
    expect(main).toContain('screenShareCancelled = true');
    expect(main).toContain('if (screenShareCancelled)');
  });
  it('PiP does not enter on any pause (dialogs), only user-leave/auto-enter', () => {
    const main = read('android/app/src/main/java/in/sumitjaiswal/duet/MainActivity.java');
    expect(main).not.toContain('public void onPause()');
    expect(main).not.toContain('public void onTopResumedActivityChanged');
    expect(main).toContain('onUserLeaveHint');
    expect(main).toContain('setAutoEnterEnabled');
  });
});
