// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ChatSongRequest from '../src/components/ChatSongRequest';
import ListenerProfile from '../src/components/ListenerProfile';
import { SongNotePopups } from '../src/components/SongNotes';
import { partyLocalTime } from '../src/services/partyClient';
import { saveListenerProfile } from '../src/utils/listenerProfile';

let container;
let root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('renders a request with its permission rule and expires it without removing the chat message', () => {
  const request = { expiresAt: Date.now() + 120000, status: 'ready', track: { title: 'Starboy', artist: 'The Weeknd' } };
  act(() => root.render(<><p>/request Starboy</p><ChatSongRequest request={request} canAdd={false} /></>));
  expect(container.textContent).toContain('Only the host or DJ');
  expect(container.querySelector('button')).toBeNull();
  act(() => vi.advanceTimersByTime(120000));
  expect(container.textContent).toBe('/request Starboy');
});

it('prefills the saved guest name and colour and disables taken colours', () => {
  saveListenerProfile({ name: 'Jordan', color: 'pink' });
  act(() => root.render(<ListenerProfile joining available={['pink', 'blue']} />));
  expect(container.querySelector('input').value).toBe('Jordan');
  const circle = (name) => [...container.querySelectorAll('fieldset button')].find((node) => node.textContent.startsWith(name));
  expect(circle('pink').getAttribute('aria-pressed')).toBe('true');
  expect(circle('green').disabled).toBe(true);
});

it('shows a scheduled time in the viewer’s timezone', () => {
  const time = '2026-11-28T03:30:00.000Z';
  expect(partyLocalTime(time, 'Asia/Kolkata')).toMatch(/Saturday.*9:00/);
  expect(partyLocalTime(time, 'America/New_York')).toMatch(/Friday.*10:30/);
});

it('shows a note at its synced second for about six seconds', () => {
  const start = Date.now();
  const notes = [{ id: 'note-1', text: 'Listen to this', authorName: 'Ali', second: 3 }];
  act(() => root.render(<SongNotePopups notes={notes} playback={{ playbackState: 'playing', trackVersion: 1 }}
    getPosition={() => Date.now() - start} maySeek={false} />));
  act(() => vi.advanceTimersByTime(2999));
  expect(container.textContent).not.toContain('Listen to this');
  act(() => vi.advanceTimersByTime(1));
  expect(container.textContent).toContain('Ali at 00:03');
  expect(container.querySelector('button')).toBeNull();
  act(() => vi.advanceTimersByTime(6000));
  expect(container.textContent).not.toContain('Listen to this');
});
