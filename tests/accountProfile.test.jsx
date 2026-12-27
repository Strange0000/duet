// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import AccountProfile, { consumeAdminReturn } from '../src/components/AccountProfile';
import { loadListenerProfile, saveListenerProfile } from '../src/utils/listenerProfile';

const services = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn(), resend: vi.fn(), signInWithPassword: vi.fn(), signInWithOAuth: vi.fn(), signUp: vi.fn(), signOut: vi.fn(),
  initialize: vi.fn(), request: vi.fn(), save: vi.fn(), change: null, initialSession: null,
}));
vi.mock('../src/services/accountClient', () => ({
  accountsAvailable: true,
  accountClient: async () => ({ auth: {
    initialize: services.initialize,
    resetPasswordForEmail: services.resetPasswordForEmail,
    resend: services.resend,
    signInWithPassword: services.signInWithPassword,
    signInWithOAuth: services.signInWithOAuth,
    signUp: services.signUp,
    signOut: services.signOut,
    onAuthStateChange(fn) {
      services.change = fn;
      fn('INITIAL_SESSION', services.initialSession);
      return { data: { subscription: { unsubscribe() {} } } };
    },
  } }),
  requestAccount: services.request,
  saveAccountProfile: services.save,
  onAccountProfileSaved: () => () => {},
  supabaseUrl: 'https://example.test',
}));
vi.mock('../src/components/AvatarCrop', () => ({
  default: function CropPreview({ file, onApply }) {
    return <button type="button" onClick={() => onApply(file)}>Use this crop</button>;
  },
}));

it('takes signup from email to a separate details route without putting the email in the URL', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState(null, '', '/sign-up');
  services.signUp.mockResolvedValue({ data: { session: null } });
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  try {
    await act(async () => root.render(<AccountProfile startMode="signup" page />));
    expect(element.querySelector('[name="password"]')).toBeNull();
    expect(element.textContent).toContain('Continue with Google');
    element.querySelector('[name="email"]').value = 'night@example.test';
    await act(async () => element.querySelector('button[type="submit"]').click());
    expect(location.pathname + location.search).toBe('/sign-up/details');
    expect(element.querySelector('[name="email"]').value).toBe('night@example.test');
    expect(element.querySelector('[name="displayName"]')).toBeNull();
    expect(element.querySelector('[name="password"]').required).toBe(true);
    element.querySelector('[name="password"]').value = 'Duet-test-123456';
    await act(async () => element.querySelector('button[type="submit"]').click());
    expect(services.signUp).toHaveBeenCalledWith(expect.objectContaining({
      email: 'night@example.test',
      options: expect.objectContaining({ emailRedirectTo: location.origin + '/studio' }),
    }));
    expect(element.textContent).toContain('Check your email to confirm your account.');
    services.resend.mockResolvedValueOnce({ error: { code: 'over_email_send_rate_limit' } }).mockResolvedValueOnce({});
    const resend = element.querySelector('button');
    await act(async () => resend.click());
    expect(element.textContent).toContain('Email delivery is temporarily limited');
    await act(async () => resend.click());
    expect(services.resend).toHaveBeenCalledWith({ type: 'signup', email: 'night@example.test', options: { emailRedirectTo: location.origin + '/studio' } });
    expect(element.textContent).toContain('Verification email requested');
  } finally {
    act(() => root.unmount());
    element.remove();
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
  }
});

it('uses email and password or Google while preserving the device guest profile', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const guest = { name: 'Guest listener', color: 'gold', avatar: 'preset-5' };
  saveListenerProfile(guest);
  services.signInWithPassword.mockResolvedValueOnce({ error: { code: 'email_not_confirmed' } }).mockResolvedValue({});
  services.signInWithOAuth.mockResolvedValue({});
  services.signOut.mockImplementation(async () => { services.change('SIGNED_OUT', null); return {}; });
  services.request.mockResolvedValue({ email: 'person@example.test', profile: { name: 'Cloud listener', color: 'blue' }, canUpload: true });
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  const button = (text) => [...element.querySelectorAll('button')].find((item) => item.textContent.trim() === text);
  try {
    await act(async () => root.render(<AccountProfile />));
    expect(element.querySelector('input[type="file"]')).toBeNull();
    const password = element.querySelector('input[type="password"]');
    expect(password.required).toBe(true);
    password.value = 'test-password';
    element.querySelector('input[type="email"]').value = 'person@example.test';
    await act(async () => button('Sign in').click());
    expect(services.signInWithPassword).toHaveBeenCalledWith({ email: 'person@example.test', password: 'test-password' });
    expect(element.textContent).toContain('Confirm your email using the link in your inbox');
    expect(button('Sign in').disabled).toBe(false);
    await act(async () => button('Sign in').click());
    expect(element.textContent).not.toContain('Confirm your email using the link in your inbox');
    await act(async () => button('Continue with Google').click());
    expect(services.signInWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ provider: 'google' }));
    await act(async () => services.change('SIGNED_IN', { access_token: 'mock-session', user: { id: 'user', email: 'person@example.test' } }));
    expect(element.querySelector('input[type="file"]')).not.toBeNull();
    expect(element.querySelector('.duet-account-card input:not([type])').value).toBe('Cloud listener');
    await act(async () => button('Log out').click());
    expect(element.querySelector('input[type="file"]')).toBeNull();
    expect(loadListenerProfile()).toEqual(guest);
  } finally {
    act(() => root.unmount());
    element.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});

it('restores the same named profile and discards a prior account request', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const first = { access_token: 'first-token', user: { id: 'first', email: 'first@example.test' } };
  const second = { access_token: 'second-token', user: { id: 'second', email: 'second@example.test' } };
  let resolveFirst;
  services.initialSession = first;
  services.request.mockImplementation((token) => token === first.access_token
    ? new Promise((resolve) => { resolveFirst = resolve; })
    : Promise.resolve({ profile: { name: 'Second listener', color: 'gold', avatar: 'preset-3' } }));
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(async () => root.render(<AccountProfile />));
    expect(element.textContent).not.toContain('first@example.test');
    await act(async () => services.change('SIGNED_IN', second));
    await act(async () => resolveFirst({ profile: { name: 'First listener', color: 'blue' } }));
    expect(element.querySelector('input[autocomplete=nickname]').value).toBe('Second listener');
    expect(element.textContent).not.toMatch(/First listener|first@example/);
    services.initialSession = second;
    await act(async () => root.render(null));
    await act(async () => root.render(<AccountProfile />));
    expect(element.querySelector('input[autocomplete=nickname]').value).toBe('Second listener');
    expect(services.request.mock.calls.at(-1)[0]).toBe(second.access_token);
  } finally {
    act(() => root.unmount());
    services.initialSession = null;
    vi.unstubAllGlobals();
  }
});

it('prefills the Google display name and keeps a photo ready to retry after a failed save', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:mock-preview'; }
    static revokeObjectURL() {}
  });
  services.initialSession = {
    access_token: 'google-token',
    user: { id: 'google', email: 'google@example.test', user_metadata: { full_name: 'Google listener' } },
  };
  services.request.mockResolvedValue({ profile: null, canUpload: true });
  const saved = { name: 'Google listener', color: 'green', avatar: 'upload:815cb6b9-7c61-4f27-b22a-5751c5313323:123' };
  services.save.mockReset().mockRejectedValueOnce(new Error('Try the upload again.')).mockResolvedValueOnce({ profile: saved });
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  try {
    await act(async () => root.render(<AccountProfile />));
    expect(element.querySelector('.listener-name').value).toBe(saved.name);
    expect(element.textContent).not.toContain('Log out');
    expect(element.querySelector('input[type="file"]')).toBeNull();
    await act(async () => [...element.querySelectorAll('button')].find(b => b.textContent === 'Jazz').click());
    await act(async () => {
      const username = element.querySelector('input[name="username"]');
      const bio = element.querySelector('textarea[aria-label="Bio"]');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(bio, 'Jazz after dark');
      bio.dispatchEvent(new Event('input', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(username, '@Jazz_Listener');
      username.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => element.querySelector('button[type="submit"]').click());
    expect(location.hash).toBe('#photo');
    expect(element.querySelector('.setup-portrait')).toBeTruthy();
    const file = new File(['image'], 'portrait.png', { type: 'image/png' });
    const input = element.querySelector('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [file] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    const apply = [...element.querySelectorAll('button')].find((item) => item.textContent === 'Use this crop');
    expect(element.textContent).not.toContain('Selected picture');
    await act(async () => apply.click());
    const save = element.querySelector('button[type="submit"]');
    await act(async () => save.click());
    expect(element.querySelector('[aria-label="Profile preview"] img')?.getAttribute('src')).toBe('blob:mock-preview');
    expect(element.textContent).toContain('Try the upload again.');
    expect(save.disabled).toBe(false);
    await act(async () => save.click());
    expect(services.save).toHaveBeenNthCalledWith(2, 'google-token', expect.objectContaining({ name: saved.name, username: 'jazz_listener', bio: 'Jazz after dark', genres: ['Jazz'] }), file);
    expect(element.querySelector('input[autocomplete=nickname]').value).toBe(saved.name);
  } finally {
    act(() => root.unmount());
    element.remove();
    services.initialSession = null;
    vi.unstubAllGlobals();
  }
});

it('ignores the stored account when an OAuth return belongs to a different session', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  services.initialSession = { access_token: 'old-token', user: { id: 'old', email: 'old@example.test' } };
  const next = { access_token: 'new-token', user: { id: 'new', email: 'new@example.test' } };
  services.initialize.mockResolvedValue({ error: null });
  services.signInWithPassword.mockResolvedValue({ data: { session: next } });
  services.request.mockClear().mockResolvedValue({
    accountId: 'new', profile: { name: 'New listener', color: 'blue' },
  });
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  try {
    await act(async () => root.render(<AccountProfile accountReturn={{ incomingToken: 'different-token' }} />));
    expect(element.textContent).toContain('This sign-in link didn’t work.');
    expect(services.request).not.toHaveBeenCalled();
    element.querySelector('[name="email"]').value = 'new@example.test';
    element.querySelector('[name="password"]').value = 'duet-test-password';
    await act(async () => element.querySelector('button[type="submit"]').click());
    expect(element.querySelector('input[autocomplete=nickname]').value).toBe('New listener');
    expect(element.textContent).not.toContain('old@example.test');
  } finally {
    act(() => root.unmount());
    element.remove();
    services.initialSession = null;
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
  }
});

it('opens the listener profile from the password response before an auth notification arrives', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const session = { access_token: 'signed-in-token', user: { id: 'listener', email: 'listener@example.test' } };
  services.initialSession = null;
  services.signInWithPassword.mockResolvedValueOnce({ data: { session } });
  services.request.mockResolvedValueOnce({ accountId: 'listener', profile: { name: 'Night Listener', color: 'blue' } });
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  try {
    await act(async () => root.render(<AccountProfile />));
    element.querySelector('[name="email"]').value = session.user.email;
    element.querySelector('[name="password"]').value = 'example-password';
    await act(async () => element.querySelector('button[type="submit"]').click());
    expect(element.querySelector('input[autocomplete=nickname]').value).toBe('Night Listener');
  } finally {
    act(() => root.unmount());
    element.remove();
    vi.unstubAllGlobals();
  }
});

it('returns admins to the requested review once and rejects expired or external destinations', () => {
  const save = (path, started = Date.now()) => sessionStorage.setItem('duet-admin-return', JSON.stringify({ path, started }));
  save('/admin/community?post=abc');
  expect(consumeAdminReturn()).toBe('/admin/community?post=abc');
  expect(consumeAdminReturn()).toBeNull();
  save('/admin/users', Date.now() - 900001);
  expect(consumeAdminReturn()).toBeNull();
  save('//outside.example');
  expect(consumeAdminReturn()).toBeNull();
});

it('returns to email entry when navigating back from password reset', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  history.replaceState({ duetEmail: 'listener@example.test' }, '', '/sign-in/details');
  const node = document.createElement('div');
  const root = createRoot(node);
  try {
    await act(async () => root.render(<AccountProfile page />));
    act(() => [...node.querySelectorAll('button')].find(b => b.textContent === 'Forgot password?').click());
    expect(node.textContent).toContain('Send reset link');
    history.replaceState(null, '', '/sign-in');
    act(() => window.dispatchEvent(new PopStateEvent('popstate')));
    expect(node.textContent).toContain('Continue with email');
    expect(node.textContent).not.toContain('Send reset link');
  } finally {
    act(() => root.unmount());
    history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
  }
});

it('requests a reset from the first sign-in screen without disclosing account existence', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  services.initialSession = null;
  services.resetPasswordForEmail.mockResolvedValueOnce({ error: null });
  window.history.replaceState(null, '', '/sign-in');
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  try {
    await act(async () => root.render(<AccountProfile startMode="login" page />));
    await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent === 'Forgot password?').click());
    el.querySelector('[name=email]').value = 'test@example.test';
    await act(async () => el.querySelector('button[type=submit]').click());
    expect(services.resetPasswordForEmail).toHaveBeenCalledWith('test@example.test', {redirectTo: location.origin + '/profile'});
    expect(el.textContent).toContain('If an account exists');
  } finally {
    act(() => root.unmount());
    el.remove();
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
  }
});
