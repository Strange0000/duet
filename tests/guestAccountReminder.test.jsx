// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import GuestAccountReminder from '../src/components/GuestAccountReminder';

const session = vi.hoisted(() => ({ value: null }));
vi.mock('../src/services/communityClient', () => ({ useCommunitySession: () => session.value }));
let root;
let host;
const advance = (ms) => act(() => vi.advanceTimersByTime(ms));
function scroll() {
  vi.stubGlobal('scrollY', 80);
  window.dispatchEvent(new Event('scroll'));
}
beforeEach(() => {
  session.value = null;
  sessionStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal('scrollY', 0);
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it('starts on scroll, pauses in the background and dismisses for the tab', () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  act(() => root.render(<GuestAccountReminder />));
  advance(40_000);
  expect(host.childElementCount).toBe(0);
  scroll();
  advance(10_000);
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  advance(60_000);
  expect(host.childElementCount).toBe(0);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  advance(19_999);
  expect(host.childElementCount).toBe(0);
  advance(1);
  expect([...host.querySelectorAll('a')].map(link => link.pathname)).toEqual(['/sign-up', '/sign-in']);
  act(() => host.querySelector('button').click());
  act(() => root.render(<GuestAccountReminder key="revisit" />));
  advance(30_000);
  expect(host.childElementCount).toBe(0);
});
it.each([undefined, { user: { id: 'listener' } }])('waits for a confirmed guest session', (value) => {
  session.value = value;
  act(() => root.render(<GuestAccountReminder />));
  scroll();
  advance(30_000);
  expect(host.childElementCount).toBe(0);
});
