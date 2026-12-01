import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().optional(),
  SUPABASE_URL: z.union([z.string().url(), z.literal('')]).optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SPOTIFY_CLIENT_ID: z.string().optional(),
  SPOTIFY_CLIENT_SECRET: z.string().optional(),
  LASTFM_API_KEY: z.string().optional(),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  LIVEKIT_URL: z.string().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),
  YOUTUBE_API_KEY: z.string().optional().default(''),
  ROOM_TTL_SECONDS: z.coerce.number().int().min(60).default(86400),
  MAX_ROOM_PARTICIPANTS: z.coerce.number().int().min(2).max(10).default(6),
  ENABLE_SPOTIFY: z
    .string()
    .optional()
    .default('true')
    .transform((v) => v === 'true'),
  HOST_GRACE_MS: z.coerce.number().int().min(1000).default(30000),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

// E-05/I-06: build the CORS allow-list from CLIENT_ORIGIN, plus auto-detect
// Netlify preview origins (deploy previews, deploy permalinks, branch deploys).
const baseOrigins = parsed.data.CLIENT_ORIGIN.split(',')
  .map((o) => o.trim())
  .filter(Boolean);

export const env = {
  ...parsed.data,
  ALLOWED_ORIGINS: baseOrigins,
  // E-05: returns true for any Netlify preview address shape, including
  // branch deploys like `some-feature--duet-music.netlify.app`.
  // Cloudflare Pages (free hosting, no badge): production is
  // duet-music.pages.dev; branch deploys are <branch>.duet-music.pages.dev
  // and deploy previews are <commit>.duet-music.pages.dev.
  isAllowedOrigin(origin) {
    if (!origin) return true; // N-30: same-origin / CLI — accepted on purpose
    if (baseOrigins.includes(origin) || baseOrigins.includes('*')) return true;
    // Netlify deploy previews: <deploy-id>--duet-music.netlify.app
    // Netlify branch deploys:  <branch>--duet-music.netlify.app
    // Netlify deploy permalinks: deploy-preview-<n>--duet-music.netlify.app
    // Netlify production: duet-music.netlify.app
    // Cloudflare Pages production: duet-music.pages.dev
    // Cloudflare Pages branch deploys: <branch>.duet-music.pages.dev
    // Cloudflare Pages deploy previews: <commit>.duet-music.pages.dev
    // Second Pages project (new address): duet-music-app.pages.dev,
    // with the same <branch>. / <commit>. subdomain shapes.
    try {
      const url = new URL(origin);
      if (
        url.hostname === 'duet-music.netlify.app' ||
        url.hostname.endsWith('--duet-music.netlify.app') ||
        (url.hostname.endsWith('.netlify.app') && url.hostname.includes('duet')) ||
        url.hostname === 'duet-music.pages.dev' ||
        url.hostname.endsWith('.duet-music.pages.dev') ||
        url.hostname === 'duet-music-app.pages.dev' ||
        url.hostname.endsWith('.duet-music-app.pages.dev') ||
        url.hostname === 'localhost' ||
        url.hostname === '127.0.0.1'
      ) {
        return true;
      }
    } catch {
      // Not a URL — reject
    }
    return false;
  },
};
