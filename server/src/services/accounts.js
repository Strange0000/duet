import { emailConfigured } from './offlineEmail.js';
import { featureFlags } from './featureFlags.js';
import express from 'express';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { listenerColor, listenerName, presetAvatar } from '../validators/listenerProfile.js';
import { trackSchema } from '../validators/events.js';

// Saved queue playlists: only tracks that can be re-added to a
// different room. Uploads belong to their room and local fixtures to
// the demo, so both are rejected here as well as in the client.
const PLAYABLE_IDS = ['youtubeId', 'saavnId', 'audiusId', 'spotifyUri'];
const playlistTrackInput = trackSchema.omit({ dedication: true }).refine(
  (track) => !track.uploadId && !track.localFixtureId
    && PLAYABLE_IDS.filter((field) => track[field]).length === 1,
  'Choose one reusable recording source.',
);
export const clientKeyInput = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/).optional();
export const playlistInput = z.object({
  name: z.string().trim().min(1).max(60),
  tracks: z.array(playlistTrackInput).min(1).max(100),
  clientKey: clientKeyInput,
});
export const MAX_SAVED_PLAYLISTS = 50;

function dedupePlaylistTracks(tracks) {
  const seen = new Set();
  return tracks.filter((track) => {
    const identity = PLAYABLE_IDS.map((field) => track[field] && `${field}:${track[field]}`).find(Boolean) || track.id;
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

const playlistView = (playlist) => ({
  id: playlist.id,
  name: playlist.name,
  tracks: playlist.tracks,
  source: 'account',
  createdAt: playlist.createdAt,
  updatedAt: playlist.updatedAt,
});

const limit = 2 * 1024 * 1024;
const imageMessage = 'Please choose a square JPG, PNG, or WebP image under 2 MB.';
const profileInput = z.object({
  name: listenerName, color: listenerColor, avatar: presetAvatar.optional(),
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_]{2,23}$/).optional(),
  bio: z.string().trim().max(160).refine((value) => value.split(/\r?\n/).length <= 2).optional(),
  genres: z.array(z.string().trim().min(1).max(24)).max(6).transform((genres) => [...new Set(genres)]).optional(),
});
const uploadReference = /^upload:([a-f\d-]{36}):\d+$/i;
const userId = z.string().uuid();
const defaults = { name: 'Listener', color: 'green', avatar: null };
const profileFields = { name: true, color: true, avatar: true };
const profileHandle = (id, name) => {
  const stem = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 18) || 'listener';
  return stem + '-' + createHash('sha256').update(id).digest('hex').slice(0, 16);
};
const objectPath = (id) => `${id}/avatar.webp`;

export async function prepareAvatar(bytes, mimeType) {
  if (!Buffer.isBuffer(bytes) || bytes.length >= limit) throw new Error(imageMessage);
  try {
    const image = sharp(bytes, { limitInputPixels: 16_777_216, failOn: 'warning' });
    const meta = await image.metadata();
    const baseMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
    const format = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' }[baseMime];
    if (!format || format !== meta.format || meta.width !== meta.height || (meta.pages ?? 1) !== 1) throw new Error();
    return await image.resize(512, 512).webp({ quality: 85 }).toBuffer();
  } catch {
    throw new Error(imageMessage);
  }
}

export function createAccounts(prisma, config, fetcher = fetch) {
  const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = config;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  const origin = SUPABASE_URL.replace(/\/$/, '');
  const router = express.Router();

  // Several requests start together when Studio opens. Share only the
  // pending verification for this exact credential, never a completed result.
  const checking = new Map();
  function authenticate(token) {
    if (!token) return Promise.resolve(null);
    if (!checking.has(token)) {
      checking.set(token, verify(token).finally(() => checking.delete(token)));
    }
    return checking.get(token);
  }

  async function verify(token) {
    const result = await fetcher(`${origin}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (result.status === 401 || result.status === 403) return null;
    if (!result.ok) throw new Error('Account service unavailable');
    const user = await result.json();
    if (!userId.safeParse(user.id).success) return null;
    // Supabase has authenticated this exact access token above.
    let secondFactor = false;
    try {
      const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
      secondFactor = claims.sub === user.id && claims.aal === 'aal2';
    } catch { /* Sessions without assurance claims have ordinary access only. */ }
    return { id: user.id, email: user.email, verified: Boolean(user.email_confirmed_at), secondFactor };
  }

  const editorFields = { ...profileFields, username: true, bio: true, genres: true };
  const find = (id, select = profileFields) => prisma.accountProfile.findUnique({ where: { userId: id }, select });
  const save = (id, input) => prisma.accountProfile.upsert({
    where: { userId: id }, create: { ...defaults, ...input, userId: id, handle: profileHandle(id, input.name ?? defaults.name) }, update: input, select: editorFields,
  });
  const authorized = (handler) => async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      const user = await authenticate(req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]);
      if (!user) return res.status(401).json({ error: 'Sign in to continue.' });
      req.accountUser = user;
      return await handler(req, res, next);
    } catch {
      return res.status(503).json({ error: 'Account settings are unavailable right now.' });
    }
  };

  router.post('/presence', authorized(async (req, res) => {
    await prisma.accountProfile.updateMany({ where: { userId: req.accountUser.id }, data: { lastActiveAt: new Date() } });
    res.json({ ok: true });
  }));
  router.get('/email-alerts', authorized(async (req, res) => {
    const profile = await prisma.accountProfile.findUnique({ where: { userId: req.accountUser.id }, select: { emailAlerts: true } });
    const delivery = !profile ? 'profile' : !req.accountUser.verified ? 'verify'
      : !emailConfigured(config) ? 'unconfigured'
      : await featureFlags(prisma).enabled('offlineEmails') ? 'configured' : 'paused';
    res.json({ enabled: profile?.emailAlerts ?? true, delivery });
  }));
  router.put('/email-alerts', authorized(async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'Choose on or off.' });
    const result = await prisma.accountProfile.updateMany({ where: { userId: req.accountUser.id }, data: { emailAlerts: req.body.enabled } });
    if (!result.count) return res.status(409).json({ error: 'Finish setting up your profile first.' });
    res.json({ enabled: req.body.enabled });
  }));
  router.get('/profile', authorized(async (req, res) => {
    res.json({ accountId: req.accountUser.id, email: req.accountUser.email, profile: await find(req.accountUser.id, editorFields), canUpload: Boolean(SUPABASE_SERVICE_ROLE_KEY) });
  }));
  router.put('/profile', authorized(async (req, res) => {
    const uploaded = typeof req.body?.avatar === 'string' ? uploadReference.exec(req.body.avatar) : null;
    if (uploaded && uploaded[1] !== req.accountUser.id) {
      return res.status(400).json({ error: 'Choose a picture from your own profile.' });
    }
    const input = profileInput.safeParse(uploaded ? { ...req.body, avatar: undefined } : req.body);
    if (!input.success) return res.status(400).json({ error: input.error.issues.some(issue => issue.path[0] === 'username')
      ? 'Use 3 to 24 letters, numbers or underscores. Start with a letter or number.'
      : 'Enter a name and choose a colour.' });
    if (uploaded) input.data.avatar = req.body.avatar;
    try {
      res.json({ accountId: req.accountUser.id, profile: await save(req.accountUser.id, input.data) });
    } catch (error) {
      if (error.code === 'P2002' && error.meta?.target?.includes('username')) {
        return res.status(409).json({ error: 'That username is already taken. Choose another.' });
      }
      throw error;
    }
  }));
  router.get('/playlists', authorized(async (req, res) => {
    const playlists = await prisma.savedPlaylist.findMany({
      where: { userId: req.accountUser.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_SAVED_PLAYLISTS,
      select: { id: true, name: true, tracks: true, createdAt: true, updatedAt: true },
    });
    res.json({ playlists: playlists.map(playlistView) });
  }));
  router.post('/playlists', authorized(async (req, res) => {
    const input = playlistInput.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ error: 'Give the playlist a name and at least one reusable song.' });
    }
    const tracks = dedupePlaylistTracks(input.data.tracks);
    const userId = req.accountUser.id;
    const headerKey = clientKeyInput.safeParse(req.get('Idempotency-Key') ?? undefined);
    if (!headerKey.success) return res.status(400).json({ error: 'Invalid playlist key. Try again.' });
    const clientKey = input.data.clientKey ?? headerKey.data;
    const select = { id: true, name: true, tracks: true, createdAt: true, updatedAt: true };
    // The playlist row references the account profile; create the
    // default profile for a signed-in listener who has not set one up
    // yet (same defaults as saving a profile).
    await save(userId, {});
    // Batch D (D10): the cap check and the insert used to be separate
    // awaits, so parallel saves (double tap, retry after a timeout)
    // could all pass the count check and exceed MAX_SAVED_PLAYLISTS,
    // and a retry created a duplicate. Now: a per-user advisory lock
    // serialises count+create in one transaction, and a clientKey
    // retry returns the first playlist (unique [userId, clientKey]
    // is the backstop if two requests still race past the lock).
    const create = async (db) => {
      if (clientKey && db.savedPlaylist.findUnique) {
        const existing = await db.savedPlaylist.findUnique({
          where: { userId_clientKey: { userId, clientKey } }, select,
        });
        if (existing) return { playlist: existing, deduplicated: true };
      }
      const count = await db.savedPlaylist.count({ where: { userId } });
      if (count >= MAX_SAVED_PLAYLISTS) return { full: true };
      const playlist = await db.savedPlaylist.create({
        data: { userId, name: input.data.name, tracks, ...(clientKey && { clientKey }) },
        select,
      });
      return { playlist };
    };
    let result;
    try {
      result = typeof prisma.$transaction === 'function'
        ? await prisma.$transaction(async (tx) => {
          if (tx.$executeRaw) {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'saved-playlists:' + userId}))`;
          }
          return create(tx);
        }, { maxWait: 5000, timeout: 10000 })
        : await create(prisma);
    } catch (error) {
      // Lost the unique-key race: the winner's row is the answer.
      if (clientKey && error?.code === 'P2002' && prisma.savedPlaylist.findUnique) {
        const existing = await prisma.savedPlaylist.findUnique({
          where: { userId_clientKey: { userId, clientKey } }, select,
        });
        if (existing) result = { playlist: existing, deduplicated: true };
      }
      if (!result) throw error;
    }
    if (result.full) {
      return res.status(409).json({ error: `You already have ${MAX_SAVED_PLAYLISTS} saved playlists.` });
    }
    return res.status(result.deduplicated ? 200 : 201)
      .json({ playlist: playlistView(result.playlist), ...(result.deduplicated && { deduplicated: true }) });
  }));
  const readImage = express.raw({ limit, inflate: false, type: ['image/jpeg', 'image/png', 'image/webp'] });
  router.put('/avatar', authorized((_req, _res, next) => next()), (req, res, next) => readImage(req, res, (error) => {
    if (error) return res.status(error.status === 413 ? 413 : 400).json({ error: imageMessage });
    next();
  }), async (req, res) => {
    if (!SUPABASE_SERVICE_ROLE_KEY) return res.status(503).json({ error: 'Picture uploads are unavailable.' });
    if (!req.is(['image/jpeg', 'image/png', 'image/webp'])) return res.status(415).json({ error: imageMessage });
    let image;
    try {
      image = await prepareAvatar(req.body, req.get('Content-Type'));
    } catch {
      return res.status(400).json({ error: imageMessage });
    }
    const id = req.accountUser.id;
    try {
      const stored = await fetcher(`${origin}/storage/v1/object/avatars/${objectPath(id)}`, {
        method: 'POST', body: image, signal: AbortSignal.timeout(12000),
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': 'image/webp', 'Cache-Control': 'max-age=60', 'x-upsert': 'true',
        },
      });
      if (!stored.ok) {
        console.warn('Avatar storage rejected an upload', { status: stored.status });
        return res.status(503).json({ error: 'Couldn’t upload your picture. Try again.' });
      }
      const avatar = `upload:${id}:${Date.now()}`;
      if (req.query.stage === '1') return res.json({ avatar });
      res.json({ profile: await save(id, { avatar }) });
    } catch (failure) {
      console.warn('Avatar upload did not complete', { type: failure?.name });
      res.status(503).json({ error: 'Couldn’t upload your picture. Try again.' });
    }
  });
  return {
    router,
    authenticate,
    async lookupEmail(id, { verifiedOnly = false } = {}) {
      if (!userId.safeParse(id).success) return null;
      if (!SUPABASE_SERVICE_ROLE_KEY) throw new Error('Directory credentials unavailable');
      const response = await fetcher(origin + '/auth/v1/admin/users/' + id, {
        headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY },
        signal: AbortSignal.timeout(5000),
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('Account directory unavailable');
      const user = await response.json();
      if (verifiedOnly && !user.email_confirmed_at) return null;
      return user.id === id && typeof user.email === 'string' ? user.email : null;
    },
    // Server-internal only: callers must never serialise userId to a
    // room/client. Batch D (D1): identity is returned whenever asked,
    // even when the account has no profile row yet — previously a
    // join (includeIdentity=false) or a profile-less account yielded
    // no userId, so the acct ban key was missing and a banned account
    // could rejoin under a fresh participant.
    async roomProfile(token, includeIdentity = false) {
      const user = await authenticate(token);
      if (!user) return null;
      const profile = await find(user.id);
      if (!includeIdentity) return profile;
      return profile ? { ...profile, userId: user.id } : { userId: user.id };
    },
    recordHostedRoom(userId, { code, name }) {
      return prisma.communityHostedRoom.upsert({
        where: { code }, create: { hostId: userId, code, name }, update: { hostId: userId, name },
      });
    },
  };
}
