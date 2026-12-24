import { expect, it, vi } from 'vitest';

it('accepts only explicitly trusted HTTPS browser origins in production', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('CLIENT_ORIGIN', 'https://preview.example.test');
  try {
    vi.resetModules();
    const { env } = await import('../src/config/env.js');
    for (const origin of ['https://duet-music-app.pages.dev', 'https://preview.example.test', 'https://localhost', 'capacitor://localhost', 'http://tauri.localhost', 'https://tauri.localhost']) {
      expect(env.isAllowedOrigin(origin)).toBe(true);
    }
    for (const origin of ['https://another-duet.netlify.app', 'http://localhost:5173', 'https://localhost:5173', 'capacitor://evil.example.test', 'http://preview.example.test', 'null']) {
      expect(env.isAllowedOrigin(origin)).toBe(false);
    }
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
