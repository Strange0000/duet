// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App, { normalizeJoinCode, normalizeProfileHandle } from '../src/App.jsx';
import { emitAck } from '../src/services/socketClient.js';

const socketListeners = vi.hoisted(() => new Map());
vi.mock('../src/services/socketClient.js', () => ({
  getSocket: () => ({
    connected: true,
    on: (event, handler) => socketListeners.set(event, handler),
    off: (event) => socketListeners.delete(event),
    emit() {},
  }),
  generateCommandId: () => 'test-command',
  emitAck: vi.fn(),
}));

describe('join code / profile handle normalization (bug 35)', () => {
  it('pasted codes normalize; garbage is rejected', () => {
    expect(normalizeJoinCode('ABC-234')).toBe('ABC234');
    expect(normalizeJoinCode(' abc 234 ')).toBe('ABC234');
    expect(normalizeJoinCode('abc234')).toBe('ABC234');
    expect(normalizeJoinCode('!!!!!!')).toBeNull();
    expect(normalizeJoinCode('ABC23')).toBeNull();
    expect(normalizeJoinCode('ABC2345')).toBeNull();
    expect(normalizeJoinCode('')).toBeNull();
    expect(normalizeJoinCode(null)).toBeNull();
  });

  it('profile handles compare lowercase', () => {
    expect(normalizeProfileHandle('Sumit-Jaiswal')).toBe('sumit-jaiswal');
    expect(normalizeProfileHandle('SUMIT')).toBe('sumit');
    expect(normalizeProfileHandle('bad handle!')).toBeNull();
    expect(normalizeProfileHandle(undefined)).toBeNull();
  });
});

describe('invite failure screen (bug 5)', () => {
  let root;
  let container;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    window.history.replaceState(null, '', '/');
  });

  it('failed invite join shows error + Try again, not infinite lobby loading', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('YT', { Player: vi.fn() });
    window.history.replaceState(null, '', '/room/TEST22');
    emitAck.mockImplementation(async (event) => {
      if (event === 'room:join') return { ok: false, error: 'Server exploded' };
      return { ok: false };
    });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<App />));
    await act(async () => vi.dynamicImportSettled());

    expect(container.textContent).toContain('Couldn’t join room TEST22');
    expect(container.textContent).toContain('Server exploded');
    expect(container.textContent).not.toContain('Opening your lobby');
    const retry = [...container.querySelectorAll('button')]
      .find((button) => button.textContent.trim() === 'Try again');
    expect(retry).toBeTruthy();
  });
});
