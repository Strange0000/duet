// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  resetPasswordForEmail: vi.fn(),
}));
const startNativeGoogleSignIn = vi.hoisted(() => vi.fn());
const mayHaveSession = vi.hoisted(() => vi.fn(() => false));

vi.mock('../src/services/accountClient', () => ({
  accountClient: vi.fn(async () => ({ auth })),
  accountsAvailable: true,
  mayHaveSession,
}));
vi.mock('../src/services/nativeAuth.js', () => ({
  NATIVE_AUTH_REDIRECT: 'in.sumitjaiswal.duet://auth-callback',
  startNativeGoogleSignIn,
  markPasswordRecoveryPending: vi.fn(),
  clearPasswordRecoveryPending: vi.fn(),
}));
vi.mock('../src/services/apiClient', () => ({ API_URL: 'https://api.example.test' }));

import AndroidFirstScreen from '../src/components/AndroidFirstScreen';

let root;
let host;
const props = () => ({ onGuest: vi.fn(), onJoinCode: vi.fn(), onSignedIn: vi.fn() });
const button = (text) => [...host.querySelectorAll('button')]
  .find((el) => el.textContent.includes(text));

beforeEach(() => {
  vi.clearAllMocks();
  mayHaveSession.mockReturnValue(false);
  auth.getSession.mockResolvedValue({ data: { session: null } });
  auth.signInWithPassword.mockResolvedValue({ data: { session: { user: { id: 'u1' } } }, error: null });
  auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
  startNativeGoogleSignIn.mockResolvedValue({ message: 'Finish signing in with Google, then you will come back to Duet.' });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('AndroidFirstScreen (design v2)', () => {
  it('shows logo, Google, email, guest, join-code and create-account', () => {
    act(() => root.render(<AndroidFirstScreen {...props()} />));
    expect(host.querySelector('img[src="/duet-icon.svg"]')).not.toBeNull();
    expect(host.textContent).toContain('One song. Same second.');
    expect(button('Continue with Google')).toBeTruthy();
    expect(button('Continue with email')).toBeTruthy();
    expect(button('Continue as guest')).toBeTruthy();
    expect(button('Join a room with code')).toBeTruthy();
    expect(button('Create account')).toBeTruthy();
    // No website landing / bottom-nav content on the login screen.
    expect(host.textContent).not.toContain('Live rooms');
    expect(host.textContent).not.toContain('Library');
  });

  it('starts native Google sign-in and shows the return message', async () => {
    act(() => root.render(<AndroidFirstScreen {...props()} />));
    await act(async () => button('Continue with Google').click());
    expect(startNativeGoogleSignIn).toHaveBeenCalledWith(auth);
    expect(host.textContent).toContain('come back to Duet');
  });

  it('signs in with email and reports signed-in', async () => {
    const p = props();
    act(() => root.render(<AndroidFirstScreen {...p} />));
    act(() => button('Continue with email').click());
    host.querySelector('input[name="email"]').value = 'night@example.test';
    host.querySelector('input[name="password"]').value = 'correct horse';
    await act(async () => button('Sign in').click());
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'night@example.test', password: 'correct horse',
    });
    expect(p.onSignedIn).toHaveBeenCalled();
  });

  it('creates an account with the app deep-link as email redirect', async () => {
    act(() => root.render(<AndroidFirstScreen {...props()} />));
    act(() => button('Create account').click());
    host.querySelector('input[name="email"]').value = 'new@example.test';
    host.querySelector('input[name="password"]').value = 'long-enough';
    await act(async () => button('Create account').click());
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'new@example.test',
      password: 'long-enough',
      options: { emailRedirectTo: 'in.sumitjaiswal.duet://auth-callback' },
    });
    expect(host.textContent).toContain('Check your email to confirm your account');
  });

  it('validates the join code before handing it over', () => {
    const p = props();
    act(() => root.render(<AndroidFirstScreen {...p} />));
    act(() => button('Join a room with code').click());
    const input = host.querySelector('input');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'abc');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => button('Join room').click());
    expect(p.onJoinCode).not.toHaveBeenCalled();
    expect(host.textContent).toContain('6-character room code');
  });

  it('join code paste "ABC-234" normalizes; "!!!!!!" is rejected clearly (bug 35)', () => {
    const p = props();
    act(() => root.render(<AndroidFirstScreen {...p} />));
    act(() => button('Join a room with code').click());
    const input = host.querySelector('input');
    const setValue = (value) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    setValue('!!!!!!');
    act(() => button('Join room').click());
    expect(p.onJoinCode).not.toHaveBeenCalled();
    expect(host.textContent).toContain('letters and numbers only');
    setValue('abc-234');
    act(() => button('Join room').click());
    expect(p.onJoinCode).toHaveBeenCalledWith('ABC234');
  });

  it('slow session check does not hijack mid-email-typing (bug 34)', async () => {
    vi.useFakeTimers();
    try {
      mayHaveSession.mockReturnValue(true);
      let resolveSession;
      auth.getSession.mockReturnValue(new Promise((resolve) => { resolveSession = resolve; }));
      const p = props();
      act(() => root.render(<AndroidFirstScreen {...p} />));
      expect(host.textContent).toContain('Opening Duet');
      // 4s stall timeout reveals the form while the check is still pending.
      act(() => { vi.advanceTimersByTime(4000); });
      act(() => button('Continue with email').click());
      const email = host.querySelector('input[name="email"]');
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
          .set.call(email, 'night@example.test');
        email.dispatchEvent(new Event('input', { bubbles: true }));
      });
      // The stored session finally resolves — must NOT navigate away.
      await act(async () => {
        resolveSession({ data: { session: { user: { id: 'u1' } } } });
      });
      expect(p.onSignedIn).not.toHaveBeenCalled();
      expect(host.querySelector('input[name="email"]').value).toBe('night@example.test');
    } finally {
      vi.useRealTimers();
    }
  });

  it('slow session check still skips the screen when untouched (bug 34)', async () => {
    mayHaveSession.mockReturnValue(true);
    auth.getSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    const p = props();
    await act(async () => root.render(<AndroidFirstScreen {...p} />));
    expect(p.onSignedIn).toHaveBeenCalled();
  });

  it('has no fake language selector and links the real Privacy page', () => {
    act(() => root.render(<AndroidFirstScreen {...props()} />));
    expect(host.textContent).not.toContain('English (India)');
    const privacy = host.querySelector('a[href="https://duet-music-app.pages.dev/privacy"]');
    expect(privacy).not.toBeNull();
    expect(privacy.textContent).toContain('Privacy Policy');
  });

  it('join placeholder is a code the validator accepts', () => {
    act(() => root.render(<AndroidFirstScreen {...props()} />));
    act(() => button('Join a room with code').click());
    const placeholder = host.querySelector('input').getAttribute('placeholder');
    expect(placeholder).toMatch(/^[A-Z2-9]{6}$/);
  });

  it('guest button hands over without any auth call', () => {
    const p = props();
    act(() => root.render(<AndroidFirstScreen {...p} />));
    act(() => button('Continue as guest').click());
    expect(p.onGuest).toHaveBeenCalled();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(startNativeGoogleSignIn).not.toHaveBeenCalled();
  });
});
