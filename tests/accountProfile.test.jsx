// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import AccountProfile from '../src/components/AccountProfile';
import { loadListenerProfile, saveListenerProfile } from '../src/utils/listenerProfile';

const services = vi.hoisted(() => ({
  signInWithPassword: vi.fn(), signInWithOAuth: vi.fn(), signOut: vi.fn(), request: vi.fn(), change: null,
}));
vi.mock('../src/services/accountClient', () => ({
  accountsAvailable: true,
  accountClient: async () => ({ auth: {
    signInWithPassword: services.signInWithPassword,
    signInWithOAuth: services.signInWithOAuth,
    signOut: services.signOut,
    onAuthStateChange(fn) {
      services.change = fn;
      fn('INITIAL_SESSION', null);
      return { data: { subscription: { unsubscribe() {} } } };
    },
  } }),
  requestAccount: services.request,
  supabaseUrl: 'https://example.test',
}));

it('uses email and password or Google while preserving the device guest profile', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const guest = { name: 'Guest listener', color: 'gold', avatar: 'preset-5' };
  saveListenerProfile(guest);
  services.signInWithPassword.mockResolvedValue({});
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
    await act(async () => button('Continue with Google').click());
    expect(services.signInWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ provider: 'google' }));
    await act(async () => services.change('SIGNED_IN', { access_token: 'mock-session', user: { id: 'user', email: 'person@example.test' } }));
    expect(element.querySelector('input[type="file"]')).not.toBeNull();
    expect(element.querySelector('.duet-account-card input:not([type])').value).toBe('Cloud listener');
    await act(async () => button('Sign out').click());
    expect(element.querySelector('input[type="file"]')).toBeNull();
    expect(loadListenerProfile()).toEqual(guest);
  } finally {
    act(() => root.unmount());
    element.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});
