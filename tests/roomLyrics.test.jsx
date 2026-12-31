// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import RoomLyrics, { clearLyricsCache, dedupeRepeatedStanzas, parseLrc } from '../src/components/RoomLyrics';
import { getSyncedLyrics } from '../src/services/apiClient';

vi.mock('../src/services/apiClient', () => ({ getSyncedLyrics: vi.fn() }));

let container;
let root;

beforeEach(() => {
  clearLyricsCache();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  vi.resetAllMocks();
});

async function render(element) {
  await act(async () => root.render(element));
}

function line(text) {
  return Array.from(container.querySelectorAll('li')).find((node) => node.textContent === text);
}

const track = { title: 'Test Track', artist: 'Test Artist' };

it('removes consecutive repeated stanzas while preserving the original line timing', () => {
  const lines = [
    { timeMs: 1000, text: 'Waiting in a car' },
    { timeMs: 2000, text: 'Waiting for the right time' },
    { timeMs: 3000, text: 'Waiting in a car' },
    { timeMs: 4000, text: 'Waiting for the right time' },
    { timeMs: 5000, text: 'We are still here' },
  ];
  expect(dedupeRepeatedStanzas(lines)).toEqual([lines[0], lines[1], lines[4]]);
});

it('deduplicates repeated stanzas from the synced lyrics source', () => {
  const lines = parseLrc([
    '[00:01.00] Waiting in a car',
    '[00:02.00] Waiting for the right time',
    '[00:03.00] Waiting in a car',
    '[00:04.00] Waiting for the right time',
    '[00:05.00] Last line',
  ].join('\n'));
  expect(lines.map(({ text }) => text)).toEqual([
    'Waiting in a car',
    'Waiting for the right time',
    'Last line',
  ]);
});

it('starts a paused-at-zero lyric list at the first line', async () => {
  getSyncedLyrics.mockResolvedValue('[00:00.00] First line\n[00:00.10] Second line');
  const positionOf = (playback) => playback.anchorPositionMs;
  const view = (anchorPositionMs) => (
    <RoomLyrics
      track={track}
      duration={180}
      playback={{ playbackState: 'paused', anchorPositionMs }}
      getSyncedPositionMs={positionOf}
    />
  );
  await render(view(2000));
  const viewport = container.querySelector('.room-lyrics-scroll');
  const first = line('First line');
  Object.defineProperties(viewport, { clientHeight: { value: 66 }, scrollHeight: { value: 200 } });
  Object.defineProperties(first, { offsetTop: { value: 8 }, offsetHeight: { value: 24 } });
  viewport.scrollTop = 40;
  await render(view(250));
  expect(viewport.scrollTop).toBe(0);
  expect(first.offsetTop).toBeGreaterThanOrEqual(viewport.scrollTop);
  expect(first.offsetTop + first.offsetHeight).toBeLessThanOrEqual(viewport.scrollTop + viewport.clientHeight);
  expect(viewport.dataset.started).toBe('false');
});

it('scrolls to a whole row boundary and keeps the active line in view while playing', async () => {
  getSyncedLyrics.mockResolvedValue('[00:00] First\n[00:01] Second\n[00:02] Third\n[00:03] Fourth');
  const positionOf = (playback) => playback.anchorPositionMs;
  const view = (anchorPositionMs) => (
    <RoomLyrics track={track} duration={180} playback={{ playbackState: 'playing', anchorPositionMs }} getSyncedPositionMs={positionOf} />
  );
  await render(view(0));
  const viewport = container.querySelector('.room-lyrics-scroll');
  Object.defineProperties(viewport, { clientHeight: { value: 85 }, scrollHeight: { value: 200 } });
  const rows = [...viewport.querySelectorAll('li')];
  rows.forEach((row, index) => Object.defineProperties(row, {
    offsetTop: { value: 8 + index * 24 }, offsetHeight: { value: 24 },
  }));
  await render(view(3000));
  const active = viewport.querySelector('[aria-current]');
  expect(active).toBe(rows[3]);
  expect(viewport.scrollTop).toBe(rows[1].offsetTop);
  expect(active.offsetTop + active.offsetHeight).toBeLessThanOrEqual(viewport.scrollTop + viewport.clientHeight);
});

it('follows the synced position and jumps immediately after a seek', async () => {
  getSyncedLyrics.mockResolvedValue('[00:01.00] First line\n[00:03.20] Second line\n[00:06] Third line');
  const getSyncedPositionMs = (playback) => playback.anchorPositionMs;
  const view = (position) => (
    <RoomLyrics
      track={track}
      duration={180}
      playback={{ playbackState: 'paused', anchorPositionMs: position }}
      getSyncedPositionMs={getSyncedPositionMs}
    />
  );

  await render(view(3200));
  const second = line('Second line');
  expect(second.getAttribute('aria-current')).toBe('true');
  expect(line('First line').hasAttribute('data-past')).toBe(true);

  await render(view(6100));
  expect(line('Third line').getAttribute('aria-current')).toBe('true');
  expect(second.hasAttribute('aria-current')).toBe(false);

  act(() => line('First line').click());
  expect(line('Third line').getAttribute('aria-current')).toBe('true');

  await render(view(1000));
  expect(line('First line').getAttribute('aria-current')).toBe('true');
});

it('shows the requested message when synced lyrics are missing', async () => {
  getSyncedLyrics.mockResolvedValue(null);
  await render(<RoomLyrics track={track} duration={180} />);
  expect(container.textContent).toBe('Lyrics not available for this song');
});

it('ignores lyrics from a previous song when its request finishes late', async () => {
  let completeFirst;
  getSyncedLyrics.mockReturnValueOnce(new Promise((resolve) => { completeFirst = resolve; }));
  getSyncedLyrics.mockResolvedValueOnce('[00:01.00] New song');
  await render(<RoomLyrics track={track} duration={180} />);
  await render(<RoomLyrics track={{ ...track, title: 'New track' }} duration={182} />);
  expect(line('New song')).toBeTruthy();
  await act(async () => completeFirst('[00:01.00] Old song'));
  expect(line('Old song')).toBeUndefined();
});

it('stops lyric polling while hidden and catches up immediately on return', async () => {
  vi.useFakeTimers();
  let hidden = false;
  const visibility = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  const clock = vi.fn().mockReturnValue(1500);
  getSyncedLyrics.mockResolvedValue('[00:01] First line\n[00:05] Second line');
  try {
    await render(<RoomLyrics track={track} duration={180} playback={{ playbackState: 'playing' }} getSyncedPositionMs={clock} />);
    expect(line('First line').getAttribute('aria-current')).toBe('true');
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    clock.mockClear().mockReturnValue(5300);
    await act(async () => vi.advanceTimersByTimeAsync(4000));
    expect(clock).not.toHaveBeenCalled();
    hidden = false;
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(line('Second line').getAttribute('aria-current')).toBe('true');
  } finally {
    act(() => root.render(null));
    visibility.mockRestore();
    vi.useRealTimers();
  }
});

it('keeps lyrics when the reported duration changes and the refetch finds nothing (1.0.33)', async () => {
  // Video bug: lines shown, then empty while playing. Root cause: exact
  // duration is part of the lyrics identity, so server duration (257s)
  // replacing track duration (253s) discards good lines and refetches;
  // a null/failed refetch then renders empty.
  getSyncedLyrics.mockResolvedValueOnce('[00:01.00] Keep this line');
  getSyncedLyrics.mockResolvedValue(null);
  await render(<RoomLyrics track={track} duration={253} />);
  expect(line('Keep this line')).toBeTruthy();
  await render(<RoomLyrics track={track} duration={257} />);
  expect(line('Keep this line')).toBeTruthy();
});

it('keeps lyrics across a tab round-trip remount when the refetch fails (1.0.33)', async () => {
  getSyncedLyrics.mockResolvedValueOnce('[00:01.00] Round trip line');
  await render(<RoomLyrics track={{ title: 'Round Trip', artist: 'Test Artist' }} duration={200} />);
  expect(line('Round trip line')).toBeTruthy();
  act(() => root.render(null));
  getSyncedLyrics.mockRejectedValue(new Error('offline'));
  await render(<RoomLyrics track={{ title: 'Round Trip', artist: 'Test Artist' }} duration={200} />);
  expect(line('Round trip line')).toBeTruthy();
});
