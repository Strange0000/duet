import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/utils/androidApp.js', () => ({ isAndroidApp: () => true }));

import { YouTubePlayer, preferredPlaybackQuality } from '../src/players/YouTubePlayer.js';

// Bug 11: the data-saver toggle only writes localStorage; quality must
// follow it live on the existing player and on new tracks.
describe('data saver quality (bug 11)', () => {
  let store;

  beforeEach(() => {
    store = new Map();
    globalThis.localStorage = {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    };
  });
  afterEach(() => {
    delete globalThis.localStorage;
  });

  it('preferredPlaybackQuality follows the toggle key', () => {
    expect(preferredPlaybackQuality()).toBe('medium');
    localStorage.setItem('duet-data-saver', '1');
    expect(preferredPlaybackQuality()).toBe('small');
    localStorage.setItem('duet-data-saver', '0');
    expect(preferredPlaybackQuality()).toBe('medium');
  });

  it('applyDataSaverQuality changes the existing player live, once per change', () => {
    const player = new YouTubePlayer({});
    player.isReady = true;
    player.player = { setPlaybackQuality: vi.fn() };

    // Toggle on after the player already exists (the old code read the
    // key once at onReady, so this did nothing until a reload).
    localStorage.setItem('duet-data-saver', '1');
    expect(player.applyDataSaverQuality()).toBe(true);
    expect(player.player.setPlaybackQuality).toHaveBeenCalledWith('small');

    // The 1s RoomContext poll re-calls this; unchanged = no-op.
    expect(player.applyDataSaverQuality()).toBe(false);
    expect(player.player.setPlaybackQuality).toHaveBeenCalledOnce();

    // Toggle back off applies live too.
    localStorage.setItem('duet-data-saver', '0');
    expect(player.applyDataSaverQuality()).toBe(true);
    expect(player.player.setPlaybackQuality).toHaveBeenLastCalledWith('medium');
  });

  it('new tracks load/cue with the data-saver suggested quality', async () => {
    localStorage.setItem('duet-data-saver', '1');
    const player = new YouTubePlayer({});
    player.isReady = true;
    player.player = {
      setPlaybackQuality: vi.fn(),
      cueVideoById: vi.fn(),
      loadVideoById: vi.fn(),
      getVideoUrl: () => '',
    };
    await player.loadTrack({ youtubeId: 'abcdefghijk' }, 0, false);
    expect(player.player.cueVideoById).toHaveBeenCalledWith(
      expect.objectContaining({ videoId: 'abcdefghijk', suggestedQuality: 'small' }),
    );

    player.restartPlayback(5000);
    expect(player.player.loadVideoById).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedQuality: 'small' }),
    );
  });
});
