import { beforeEach, describe, expect, it, vi } from 'vitest';

const browser = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn() }));
const app = vi.hoisted(() => ({ addListener: vi.fn(), getLaunchUrl: vi.fn() }));

vi.mock('@capacitor/browser', () => ({ Browser: browser }));
vi.mock('@capacitor/app', () => ({ App: app }));
vi.mock('../src/services/accountClient', () => ({ accountClient: vi.fn() }));

import {
  NATIVE_AUTH_REDIRECT,
  PASSWORD_RECOVERY_PENDING_KEY,
  handleAuthCallback,
  markPasswordRecoveryPending,
  parseAuthCallback,
  startNativeGoogleSignIn,
} from '../src/services/nativeAuth.js';

beforeEach(() => {
  vi.clearAllMocks();
  browser.open.mockResolvedValue(undefined);
  browser.close.mockResolvedValue(undefined);
});

describe('parseAuthCallback', () => {
  it('parses session tokens from the hash', () => {
    expect(parseAuthCallback(`${NATIVE_AUTH_REDIRECT}#access_token=a&refresh_token=r&type=signup`))
      .toEqual({ type: 'session', accessToken: 'a', refreshToken: 'r', recovery: false });
  });

  it('flags recovery sessions', () => {
    expect(parseAuthCallback(`${NATIVE_AUTH_REDIRECT}#access_token=a&refresh_token=r&type=recovery`).recovery)
      .toBe(true);
  });

  it('parses a PKCE code from the query', () => {
    expect(parseAuthCallback(`${NATIVE_AUTH_REDIRECT}?code=abc`))
      .toEqual({ type: 'code', code: 'abc', recovery: false });
  });

  it('flags PKCE recovery codes from query or hash type', () => {
    expect(parseAuthCallback(`${NATIVE_AUTH_REDIRECT}?code=abc&type=recovery`).recovery).toBe(true);
    expect(parseAuthCallback(`${NATIVE_AUTH_REDIRECT}?code=abc#type=recovery`).recovery).toBe(true);
  });

  it('parses errors from query or hash', () => {
    expect(parseAuthCallback(`${NATIVE_AUTH_REDIRECT}?error=access_denied`))
      .toEqual({ type: 'error', error: 'access_denied' });
    expect(parseAuthCallback(`${NATIVE_AUTH_REDIRECT}#error_code=otp_expired`))
      .toEqual({ type: 'error', error: 'otp_expired' });
  });

  it('also accepts the duet:// desktop scheme callback', () => {
    expect(parseAuthCallback('duet://auth-callback?code=abc')).toEqual({ type: 'code', code: 'abc', recovery: false });
  });

  it('ignores unrelated or malformed links', () => {
    expect(parseAuthCallback('https://duet-music-app.pages.dev/profile#access_token=a')).toBeNull();
    expect(parseAuthCallback('in.sumitjaiswal.duet://room/ABC123')).toBeNull();
    expect(parseAuthCallback('not a url')).toBeNull();
    expect(parseAuthCallback(undefined)).toBeNull();
  });

  it('treats a callback without tokens or code as an error', () => {
    expect(parseAuthCallback(NATIVE_AUTH_REDIRECT)).toEqual({ type: 'error', error: 'missing_session' });
    expect(parseAuthCallback(`${NATIVE_AUTH_REDIRECT}#access_token=only`))
      .toEqual({ type: 'error', error: 'missing_session' });
  });
});

describe('handleAuthCallback', () => {
  it('stores the session, closes the tab and lands in the lobby (/studio)', async () => {
    const auth = { setSession: vi.fn().mockResolvedValue({ error: null }) };
    const navigate = vi.fn();
    await expect(handleAuthCallback(
      `${NATIVE_AUTH_REDIRECT}#access_token=a&refresh_token=r`,
      { auth, navigate, closeBrowser: browser.close },
    )).resolves.toBe(true);
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: 'a', refresh_token: 'r' });
    expect(browser.close).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/studio');
  });

  it('exchanges a PKCE code for a session', async () => {
    const auth = { exchangeCodeForSession: vi.fn().mockResolvedValue({ error: null }) };
    const navigate = vi.fn();
    await handleAuthCallback(`${NATIVE_AUTH_REDIRECT}?code=abc`, { auth, navigate, closeBrowser: browser.close });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('abc');
    expect(navigate).toHaveBeenCalledWith('/studio');
  });

  it('routes OAuth errors to the existing web error handling', async () => {
    const navigate = vi.fn();
    await handleAuthCallback(`${NATIVE_AUTH_REDIRECT}?error=access_denied`,
      { auth: {}, navigate, closeBrowser: browser.close });
    expect(navigate).toHaveBeenCalledWith('/?error_code=access_denied');
  });

  it('routes a failed session store to an error instead of the lobby', async () => {
    const auth = { setSession: vi.fn().mockResolvedValue({ error: new Error('bad token') }) };
    const navigate = vi.fn();
    await handleAuthCallback(`${NATIVE_AUTH_REDIRECT}#access_token=a&refresh_token=r`,
      { auth, navigate, closeBrowser: browser.close });
    expect(navigate).toHaveBeenCalledWith('/?error_code=session_failed');
  });

  it('still navigates when the browser tab is already closed', async () => {
    const auth = { setSession: vi.fn().mockResolvedValue({ error: null }) };
    const navigate = vi.fn();
    await handleAuthCallback(`${NATIVE_AUTH_REDIRECT}#access_token=a&refresh_token=r`,
      { auth, navigate, closeBrowser: vi.fn().mockRejectedValue(new Error('not open')) });
    expect(navigate).toHaveBeenCalledWith('/studio');
  });

  it('recovery session lands on the set-new-password form, not the lobby', async () => {
    const auth = { setSession: vi.fn().mockResolvedValue({ error: null }) };
    const navigate = vi.fn();
    const storage = new Map();
    await handleAuthCallback(
      `${NATIVE_AUTH_REDIRECT}#access_token=a&refresh_token=r&type=recovery`,
      { auth, navigate, closeBrowser: browser.close,
        storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) } },
    );
    expect(navigate).toHaveBeenCalledWith('/?reset=1');
  });

  it('PKCE code after a reset request on this device is a recovery', async () => {
    const auth = { exchangeCodeForSession: vi.fn().mockResolvedValue({ error: null }) };
    const navigate = vi.fn();
    const storage = new Map();
    const fakeStorage = { getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) };
    markPasswordRecoveryPending(fakeStorage, 1_000_000);
    await handleAuthCallback(`${NATIVE_AUTH_REDIRECT}?code=abc`,
      { auth, navigate, closeBrowser: browser.close, storage: fakeStorage, now: 1_060_000 });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('abc');
    expect(navigate).toHaveBeenCalledWith('/?reset=1');
    expect(storage.has(PASSWORD_RECOVERY_PENDING_KEY)).toBe(false);
  });

  it('stale reset marker does not turn a later code into a recovery', async () => {
    const auth = { exchangeCodeForSession: vi.fn().mockResolvedValue({ error: null }) };
    const navigate = vi.fn();
    const storage = new Map([[PASSWORD_RECOVERY_PENDING_KEY, '1000000']]);
    const fakeStorage = { getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) };
    await handleAuthCallback(`${NATIVE_AUTH_REDIRECT}?code=abc`,
      { auth, navigate, closeBrowser: browser.close, storage: fakeStorage, now: 1_000_000 + 3 * 60 * 60 * 1000 });
    expect(navigate).toHaveBeenCalledWith('/studio');
  });

  it('does nothing for unrelated links', async () => {
    const navigate = vi.fn();
    await expect(handleAuthCallback('https://example.com/', { auth: {}, navigate }))
      .resolves.toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(browser.close).not.toHaveBeenCalled();
  });
});

describe('startNativeGoogleSignIn', () => {
  it('opens the OAuth URL in a Custom Tab with the deep-link redirect', async () => {
    const auth = {
      signInWithOAuth: vi.fn().mockResolvedValue({ data: { url: 'https://accounts.google.com/o/oauth2' }, error: null }),
    };
    const result = await startNativeGoogleSignIn(auth);
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        redirectTo: NATIVE_AUTH_REDIRECT,
        skipBrowserRedirect: true,
        queryParams: { prompt: 'select_account' },
      },
    });
    expect(browser.open).toHaveBeenCalledWith({ url: 'https://accounts.google.com/o/oauth2' });
    expect(result.message).toMatch(/come back to Duet/);
  });

  it('returns the OAuth error without opening a tab', async () => {
    const error = new Error('provider disabled');
    const auth = { signInWithOAuth: vi.fn().mockResolvedValue({ data: null, error }) };
    await expect(startNativeGoogleSignIn(auth)).resolves.toEqual({ data: null, error });
    expect(browser.open).not.toHaveBeenCalled();
  });
});
