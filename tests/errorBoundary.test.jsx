// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ErrorBoundary from '../src/components/ErrorBoundary';
import {
  buildCrashReport, reportCrash, resetCrashReportingForTests, safeRoute,
} from '../src/services/errorReporting';

let container;
let root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  resetCrashReportingForTests();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  vi.restoreAllMocks();
});

it('builds a payload inside the /api/error-reports server limits, without query tokens', () => {
  const payload = buildCrashReport(
    new Error('x'.repeat(900)),
    { componentStack: 'y'.repeat(3000) },
    { scope: 'room', route: '/room/ABC123?access_token=secret#frag', platform: 'android', version: '0.4.0' },
  );
  expect(payload.description.length).toBeLessThanOrEqual(2000);
  expect(payload.page).toBe('/room/ABC123');
  expect(JSON.stringify(payload)).not.toContain('secret');
  expect(payload.platform).toBe('android');
  expect(payload.version).toBe('0.4.0');
  expect(payload.errors).toHaveLength(1);
  expect(payload.errors[0].message.length).toBeLessThanOrEqual(500);
  expect(payload.errors[0].stack.length).toBeLessThanOrEqual(1000);
  expect(payload.errors[0].kind).toBe('render:room');
  expect(safeRoute('studio?code=abc')).toBe('/studio');
});

it('posts once per fingerprint inside the dedupe window and caps per session', () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true });
  const error = new Error('boom');
  const context = { scope: 'app', route: '/', fetcher, apiBase: 'https://api.example', now: 1_000_000 };
  expect(reportCrash(error, {}, context)).toBe(true);
  expect(reportCrash(error, {}, { ...context, now: 1_030_000 })).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe('https://api.example/api/error-reports');
  const body = JSON.parse(fetcher.mock.calls[0][1].body);
  expect(body.errors[0].message).toBe('boom');
  // A different error after the window still reports.
  expect(reportCrash(new Error('other'), {}, { ...context, now: 1_120_000 })).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('never throws when the network fails', () => {
  const fetcher = vi.fn().mockRejectedValue(new Error('offline'));
  expect(reportCrash(new Error('boom'), {}, { fetcher, apiBase: '', now: 5 })).toBe(true);
});

function Boom() {
  throw new Error('panel exploded');
}

it('panel boundary shows a compact fallback with Try again instead of crashing the app', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  await act(async () => root.render(
    <div>
      <p>shell still here</p>
      <ErrorBoundary variant="panel" scope="room" label="The room">
        <Boom />
      </ErrorBoundary>
    </div>,
  ));
  expect(container.textContent).toContain('shell still here');
  expect(container.textContent).toContain('The room hit a snag');
  expect(container.textContent).toContain('panel exploded');
  expect(container.textContent).toContain('Try again');
  expect(globalThis.fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/error-reports'),
    expect.objectContaining({ method: 'POST' }),
  );
  vi.unstubAllGlobals();
});

it('screen boundary shows Reload and Go home with the short error detail', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  await act(async () => root.render(
    <ErrorBoundary scope="app"><Boom /></ErrorBoundary>,
  ));
  expect(container.textContent).toContain('Something went wrong');
  expect(container.textContent).toContain('panel exploded');
  expect(container.textContent).toContain('Reload');
  expect(container.textContent).toContain('Go home');
  vi.unstubAllGlobals();
});
