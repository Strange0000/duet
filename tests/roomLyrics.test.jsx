// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import RoomLyrics, { dedupeRepeatedStanzas, parseLrc } from '../src/components/RoomLyrics';
import { getSyncedLyrics } from '../src/services/apiClient';

vi.mock('../src/services/apiClient', () => ({ getSyncedLyrics: vi.fn() }));

let container;
let root;

beforeEach(() => {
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
  getSyncedLyrics.mockResolvedValue('[00:01.00] Look at the horizon glow\n[00:03.00] Another line');
  await render(
    <RoomLyrics
      track={track}
      duration={180}
      playback={{ playbackState: 'paused', anchorPositionMs: 0 }}
      getSyncedPositionMs={(playback) => playback.anchorPositionMs}
    />
  );
  expect(container.querySelector('.room-lyrics-scroll').scrollTop).toBe(0);
  expect(line('Look at the horizon glow')).toBeTruthy();
  expect(line('Look at the horizon glow').getAttribute('aria-current')).toBeNull();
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
