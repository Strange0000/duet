// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { fetchSongArtwork } from '../src/utils/artworkApi';

it('skips the account library for fresh guests and detects returning and callback sessions', async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fixture.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test');
  try {
    const { mayHaveSession, accountSessionToken } = await import('../src/services/accountClient');
    expect(mayHaveSession()).toBe(false);
    expect(await accountSessionToken()).toBeUndefined();
    localStorage.setItem('sb-fixture-auth-token', 'session');
    expect(mayHaveSession()).toBe(true);
    localStorage.clear();
    history.replaceState(null, '', '/?code=example');
    expect(mayHaveSession()).toBe(true);
    history.replaceState(null, '', '/#access_token=example');
    expect(mayHaveSession()).toBe(true);
  } finally {
    history.replaceState(null, '', '/');
    localStorage.clear();
    vi.unstubAllEnvs();
  }
});

it('shares concurrent artwork lookups and allows retry after failure', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({
    ok: true, json: async () => ({ results: [{ artworkUrl100: 'cover' }] }),
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    await Promise.all([fetchSongArtwork('Example'), fetchSongArtwork('example')]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await fetchSongArtwork('Example')).toBe('cover');
  } finally { vi.unstubAllGlobals(); }
});
