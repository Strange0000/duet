import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  ADMIN_OWNER_EMAIL: z.string().email().optional(),
  ADMIN_ACCOUNT_IDS: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  SUPABASE_URL: z.union([z.string().url(), z.literal('')]).optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SPOTIFY_CLIENT_ID: z.string().optional(),
  SPOTIFY_CLIENT_SECRET: z.string().optional(),
  LASTFM_API_KEY: z.string().optional(),
  // JioSaavn catalog upstream for the /api/jiosaavn backend proxy. Unset
  // uses the current third-party catalog; point this at a self-hosted
  // catalog (its /api base) to swap upstream with no frontend change.
  JIOSAAVN_API_URL: z.union([z.string().url(), z.literal('')]).optional(),
  // 'true' enables JioSaavn room tracks/search; 'false' is the kill switch
  // for both room tracks and the proxy. Read via process.env in roomStore.
  ENABLE_JIOSAAVN: z.string().optional(),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  // FCM push (Android): whole Firebase service-account JSON, set by Sumit
  // directly in Render. Never commit or log this value.
  FIREBASE_SERVICE_ACCOUNT_JSON: z.string().optional(),
  DUET_EMAIL_PROVIDER: z.enum(['gmail', 'resend']).default('resend'),
  GMAIL_CLIENT_ID: z.string().optional(),
  GMAIL_CLIENT_SECRET: z.string().optional(),
  GMAIL_REFRESH_TOKEN: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  DUET_EMAIL_FROM: z.string().optional(),
  DUET_EMAIL_REPLY_TO: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  LIVEKIT_URL: z.string().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),
  YOUTUBE_API_KEY: z.string().optional().default(''),
  ROOM_TTL_SECONDS: z.coerce.number().int().min(60).default(86400),
  MAX_ROOM_PARTICIPANTS: z.coerce.number().int().min(2).max(10).default(6),
  MAX_ROOMS: z.coerce.number().int().min(10).max(100000).default(1000),
  MAX_ROOMS_PER_IP: z.coerce.number().int().min(1).max(1000).default(10),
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

const baseOrigins = parsed.data.CLIENT_ORIGIN.split(',').map(value => value.trim()).filter(Boolean);
const productionOrigins = new Set(['https://duet-music-app.pages.dev', 'https://duet-music.netlify.app', ...baseOrigins]);
// Origins native wrappers send: Capacitor uses https://localhost with the
// configured androidScheme and capacitor://localhost on iOS/default schemes.
// Tauri on Windows serves the bundled app from tauri.localhost.
const nativeAppOrigins = new Set([
  'https://localhost',
  'capacitor://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);

export const env = {
  ...parsed.data,
  ALLOWED_ORIGINS: baseOrigins,
  isAllowedOrigin(origin) {
    if (!origin) return true;
    // Checked before URL parsing: capacitor:// is a non-special scheme, so
    // new URL(origin).origin is 'null' and would never match the origin.
    if (nativeAppOrigins.has(origin)) return true;
    try {
      const url = new URL(origin);
      if (url.origin !== origin) return false;
      if (productionOrigins.has(origin) && url.protocol === 'https:') return true;
      return parsed.data.NODE_ENV !== 'production' && ['http:', 'https:'].includes(url.protocol)
        && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    } catch {
      return false;
    }
  },
};

export function isJiosaavnEnabled() {
  return process.env.ENABLE_JIOSAAVN === 'true';
}
