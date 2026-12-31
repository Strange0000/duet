import { readTiming, timed } from './services/readTiming.js';
import { installRoomAudio } from './services/roomAudio.js';
import { installRoomMedia } from './services/roomMedia.js';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { sendOfflineEmails } from './services/offlineEmail.js';
import express from 'express';
import cron from 'node-cron';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { Server as SocketIOServer } from 'socket.io';
import { env, isJiosaavnEnabled } from './config/env.js';
import { createLyricsService, lyricsQuery } from './services/lyricsService.js';
import { createListeningHistory, isHistoryKey, HISTORY_PAGE_DEFAULT, HISTORY_PAGE_MAX } from './services/listeningHistory.js';
import { parsePage } from './services/pagination.js';
import { createPlaylistImporter, parsePlaylistLink } from './services/playlistImport.js';
import { createAutoDj } from './services/autoDj.js';
import { createJiosaavnProxy } from './services/jiosaavnProxy.js';
import { createScheduledParties, partyInput } from './services/scheduledParties.js';
import { createSongNotes, noteTrackKey } from './services/songNotes.js';
import { createVoiceTokenIssuer } from './services/voiceTokens.js';
import { createAccounts } from './services/accounts.js';
import { featureFlags } from './services/featureFlags.js';
import { createAdmin } from './services/admin.js';
import { inboxUpdates } from './services/inboxUpdates.js';
import { createCommunity } from './services/community.js';
import { createPushNotifications } from './services/pushNotifications.js';
import { createErrorReports } from './services/errorReports.js';
import { RoomPersistence } from './stores/roomPersistence.js';
import { RoomStore } from './stores/roomStore.js';
import { registerSocketHandlers } from './sockets/registerSocketHandlers.js';
import { unifiedSearch, lookupYouTubeVideo, resolveYouTubeTrack } from './services/searchService.js';

export function createApp({ store: customStore, persistence, getLyrics, history, searchSongRequests, autoDj, parties, songNotes, accounts, communityDb, push: customPush, playlistImport = createPlaylistImporter(), jiosaavnProxy = createJiosaavnProxy({ upstream: env.JIOSAAVN_API_URL || undefined }), issueVoiceToken = createVoiceTokenIssuer(env) } = {}) {
  const app = express();
  // Direct development connections do not trust forwarding headers.
  const hops = process.env.DUET_PROXY_HOPS ?? (process.env.RENDER === 'true' ? '1' : '0');
  const trustedHops = /^[1-5]$/.test(hops) ? Number(hops) : 0;
  if (trustedHops) app.set('trust proxy', trustedHops);
  const server = http.createServer(app);
  // Startup state: while rooms are being restored from Postgres the HTTP
  // server already answers /health (Render cold start), but room traffic
  // is gated so nobody creates/joins against a half-restored store.
  const startup = { restoring: false, restoreFailed: false };

  const store =
    customStore ||
    new RoomStore({
      ttlMs: env.ROOM_TTL_SECONDS * 1000,
      maxParticipants: env.MAX_ROOM_PARTICIPANTS,
      maxRooms: env.MAX_ROOMS,
      maxRoomsPerCreator: env.MAX_ROOMS_PER_IP,
      hostGraceMs: env.HOST_GRACE_MS,
      persistence,
      history,
    });
  // Auto-DJ is free (JioSaavn/Audius/iTunes/YouTube sources Duet already
  // uses); no Last.fm key needed. Default-build it sharing the JioSaavn
  // proxy cache/breaker, with Prisma only for the optional Last.fm cache.
  const autoDjService = autoDj ?? createAutoDj({ prisma: communityDb, jiosaavn: jiosaavnProxy });
  store.autoDjAvailable = Boolean(autoDjService);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin(origin, cb) {
        // HTTP and Socket.IO share the configured origin list.
        if (env.isAllowedOrigin(origin)) {
          return cb(null, true);
        }
        return cb(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    })
  );

  app.use(readTiming);
  // Error reports carry an optional screenshot, so they get their own
  // larger JSON parser before the global 64kb one.
  if (communityDb) app.use('/api/error-reports', createErrorReports(communityDb));
  else app.use('/api/error-reports', (_req, res) => res.status(503).json({ error: 'Reports are temporarily unavailable.' }));
  // A saved playlist can hold a full 100-song queue, which does not fit
  // the global 64kb JSON limit; only that route gets a larger parser.
  app.use('/api/account/playlists', express.json({ limit: '256kb' }));
  app.use(express.json({ limit: '64kb' }));
  app.use('/api', (error, _req, res, next) => {
    if (error.message === 'Origin not allowed by CORS') return res.status(403).json({ error: 'This origin cannot access the Duet API.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'This request is too large.' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON request.' });
    return next(error);
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Try again in a minute.' },
  });
  app.use('/api/', apiLimiter);

  // S6: expensive unauthenticated endpoints get stricter per-IP quotas on
  // top of the global 120/min limiter, so one client cannot burn the
  // YouTube/lyrics provider quota or grow media storage at global-limit rate.
  const strictLimiter = (windowMs, max, message) => rateLimit({
    windowMs, max, standardHeaders: true, legacyHeaders: false, message: { error: message },
  });
  // Playlist preview fans out to YouTube/Spotify per call: 10 per 15 minutes.
  const playlistPreviewLimiter = strictLimiter(15 * 60 * 1000, 10, 'Too many playlist previews. Try again in a few minutes.');
  // Search + YouTube lookup/resolve share one quota: 30 per minute.
  const searchLimiter = strictLimiter(60 * 1000, 30, 'Too many searches. Try again in a minute.');
  // Lyrics lookups hit an external provider + DB cache: 30 per minute.
  const lyricsLimiter = strictLimiter(60 * 1000, 30, 'Too many lyrics requests. Try again in a minute.');
  // Uploads (avatar, room MP3) are already size-capped in their handlers
  // (2 MB avatar / 10 MB MP3 / community video limit); cap frequency too:
  // 20 per hour per IP. Community posts already carry their own 20/min
  // limiter in community.js, so they are not double-limited here.
  const uploadLimiter = strictLimiter(60 * 60 * 1000, 20, 'Too many uploads. Try again later.');
  app.put('/api/account/avatar', uploadLimiter);
  app.use('/api/rooms', (req, res, next) => (
    req.method === 'POST' && /^\/[^/]+\/(audio|media)\/?$/.test(req.path)
      ? uploadLimiter(req, res, next)
      : next()
  ));
  const restoringGate = (_req, res, next) => (startup.restoring
    ? res.status(503).json({ error: 'Duet is starting up. Please try again in a few seconds.' })
    : next());
  app.use('/api/rooms', restoringGate);
  app.post('/api/parties', restoringGate);
  const sweepAudio = installRoomAudio(app, store);
  const sweepMedia = installRoomMedia(app, store);
  const flags = featureFlags(communityDb);
  app.get('/api/features', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json({ features: await timed(_req, 'flags', () => flags.read()) }); }
    catch { res.status(503).json({ error: 'Feature settings are temporarily unavailable.' }); }
  });
  app.use('/api/history', flags.guard('history', 'GET'));
  app.use('/api/recap', flags.guard('recap', 'GET'));
  app.use('/api/rooms/live', flags.guard('live', 'GET'));
  app.use('/api/voice/token', flags.guard('voice', 'POST'));

  // Health & Readiness endpoints
  app.get('/health', (_req, res) => {
    // Liveness only: never touches the database, so it stays fast during
    // cold start and DB outages. Readiness (incl. restore) is /ready.
    res.json({
      status: startup.restoring ? 'starting' : 'ok',
      restoring: startup.restoring,
      restoreFailed: startup.restoreFailed,
      service: 'duet-server',
      uptimeSec: Math.round(process.uptime()),
      activeRooms: store.rooms.size,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/ready', async (_req, res) => {
    const database = persistence ? await persistence.isReady() : false;
    const ready = !startup.restoring && (!persistence || database);
    res.status(ready ? 200 : 503).json({
      ready,
      restoring: startup.restoring,
      storage: persistence ? 'postgresql' : 'in-memory',
      database: { connected: database },
      providers: {
        youtube: true,
        youtubeSearchApi: Boolean(env.YOUTUBE_API_KEY),
        localFixture: true,
        spotify: env.ENABLE_SPOTIFY,
        jiosaavn: isJiosaavnEnabled(),
        autoDj: Boolean(autoDjService),
      },
    });
  });

  // JioSaavn catalog via the backend proxy (shared cache/dedupe/429
  // breaker); clients no longer call the third-party catalog directly.
  app.use('/api/jiosaavn', searchLimiter, jiosaavnProxy.handler);

  app.get('/api/providers', (_req, res) => {
    res.json({
      youtube: {
        available: true,
        searchApiConfigured: Boolean(env.YOUTUBE_API_KEY),
        note: 'Official YouTube IFrame Player API',
      },
      local: {
        available: true,
        note: 'Built-in synthesized audio fixture for deterministic sync testing',
      },
      jiosaavn: {
        available: isJiosaavnEnabled(),
        via: 'backend-proxy',
        note: 'Catalog search/playback resolve through /api/jiosaavn',
      },
      autoDj: {
        // Free similar-song picks from JioSaavn/Audius/iTunes/YouTube;
        // no key or payment. LASTFM_API_KEY is only an optional extra.
        available: Boolean(autoDjService),
        reason: autoDjService ? 'Enabled' : 'Not set up on the server yet.',
      },
      spotify: {
        available: env.ENABLE_SPOTIFY,
        reason: env.ENABLE_SPOTIFY
          ? 'Enabled'
          : 'Unavailable pending Spotify developer policy authorization and OAuth setup.',
      },
    });
  });

  app.route('/api/history')
    .get(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const key = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
      if (!isHistoryKey(key)) return res.status(401).json({ error: 'Device history key required' });
      // D6: capped page (default 50, max 100). Older clients that send
      // no paging params still get { sessions } plus hasMore/offset/limit.
      const page = parsePage(req.query, HISTORY_PAGE_DEFAULT, HISTORY_PAGE_MAX);
      if (!page) return res.status(400).json({ error: 'Invalid history page.' });
      try {
        if (!history) return res.json({ sessions: [], hasMore: false, offset: page.offset, limit: page.limit });
        const result = history.listPage
          ? await history.listPage(key, page)
          : { sessions: (await history.list(key)).slice(page.offset, page.offset + page.limit), hasMore: false, ...page };
        return res.json(result);
      } catch {
        return res.status(503).json({ error: 'History is unavailable right now' });
      }
    })
    .delete(async (req, res) => {
      const key = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
      if (!isHistoryKey(key)) return res.status(401).json({ error: 'Device history key required' });
      try {
        await history?.clear(key);
        return res.status(204).end();
      } catch {
        return res.status(503).json({ error: 'History is unavailable right now' });
      }
    });

  const partyRoute = (handler, { signed = true } = {}) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!parties) return res.status(503).json({ error: 'Scheduled rooms are unavailable.' });
    const key = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
    if (signed && !isHistoryKey(key)) return res.status(401).json({ error: 'Device key required.' });
    try {
      await handler(req, res, isHistoryKey(key) ? key : undefined);
    } catch {
      res.status(503).json({ error: 'Could not update scheduled rooms right now.' });
    }
  };

  app.route('/api/parties')
    .get(partyRoute(async (_req, res, key) => res.json({ parties: await parties.list(key) })))
    .post(flags.guard('scheduling'), partyRoute(async (req, res, key) => {
      const parsed = partyInput.safeParse(req.body);
      if (!parsed.success || parsed.data.startsAt <= new Date()) {
        return res.status(400).json({ error: 'Enter a room name and a time in the future.' });
      }
      return res.status(201).json(await parties.create(store, key, parsed.data));
    }));
  app.get('/api/parties/:roomId', partyRoute(async (req, res, key) => {
    const roomId = req.params.roomId.toUpperCase();
    const party = await parties.byCode(roomId, key);
    if (!party) return res.status(404).json({ error: 'Scheduled room not found.' });
    if (key) await parties.invite(roomId, key);
    return res.json({ party, pushPublicKey: parties.publicKey });
  }, { signed: false }));
  app.post('/api/parties/:roomId/remind', partyRoute(async (req, res, key) => {
    const roomId = req.params.roomId.toUpperCase();
    if (!await parties.byCode(roomId, key)) return res.status(404).json({ error: 'Scheduled room not found.' });
    const token = req.get('X-Duet-Account');
    const account = token && accounts ? await accounts.authenticate(token) : null;
    await parties.remind(roomId, key, req.body?.subscription, account?.id ?? null);
    return res.status(204).end();
  }));

  const noteRoute = (handler) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!songNotes) return res.status(503).json({ error: 'Song notes are unavailable.' });
    const room = store.getRoom(req.params.roomId);
    const token = req.get('Authorization')?.match(/^Bearer (.{32,256})$/)?.[1];
    const author = room && store.getParticipantBySessionToken(room.code, token);
    if (!author?.connected) return res.status(403).json({ error: 'Join this room to see its notes.' });
    const { trackVersion } = room.playback;
    const trackKey = noteTrackKey(room.queue.find(({ queueItemId }) => queueItemId === room.currentQueueItemId)?.track);
    if (!trackKey || req.query.version !== String(trackVersion)) {
      return res.status(409).json({ error: 'The song changed. Try again on the current song.' });
    }
    try {
      await handler({ req, res, room, author, trackKey, trackVersion });
    } catch {
      res.status(503).json({ error: 'Could not update song notes right now.' });
    }
  };
  app.route('/api/rooms/:roomId/notes')
    .get(noteRoute(async ({ res, room, trackKey }) => res.json({ notes: await songNotes.list(room, trackKey) })))
    .post(noteRoute(async ({ req, res, room, trackKey, author, trackVersion }) => {
      const note = await songNotes.add(room, trackKey, author, req.body ?? {});
      if (!note) return res.status(400).json({ error: 'Enter a note at a valid playback second.' });
      io.to(room.code).emit('notes:updated', { roomId: room.code, trackVersion });
      return res.status(201).json({ note });
    }));
  app.delete('/api/rooms/:roomId/notes/:id', noteRoute(async ({ req, res, room, trackKey, author, trackVersion }) => {
    const result = await songNotes.remove(room, trackKey, author, req.params.id);
    if (!result.count) return res.status(403).json({ error: 'Only the author or host can delete this note.' });
    io.to(room.code).emit('notes:updated', { roomId: room.code, trackVersion });
    return res.status(204).end();
  }));

  app.post('/api/playlists/preview', playlistPreviewLimiter, async (req, res) => {
    const link = typeof req.body?.link === 'string' && req.body.link.length <= 2048
      ? parsePlaylistLink(req.body.link.trim()) : null;
    if (!link) return res.status(400).json({ error: 'Paste a YouTube or Spotify playlist link.' });
    res.set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
    const send = (data) => {
      if (!res.destroyed) res.write(`${JSON.stringify(data)}
`);
    };
    try {
      const result = await playlistImport[link.source](link.id, (progress) => send({ progress }));
      send({ result });
    } catch (error) {
      send({ error: error.message });
    } finally {
      res.end();
    }
  });

  app.post('/api/voice/token', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const roomCode = typeof req.body?.roomCode === 'string' ? req.body.roomCode.toUpperCase() : '';
    const sessionToken = req.get('Authorization')?.match(/^Bearer (.{32,256})$/)?.[1];
    const member = store.getParticipantBySessionToken(roomCode, sessionToken);
    if (!member?.connected) return res.status(403).json({ error: 'Join this room before joining voice.' });
    if (!issueVoiceToken) return res.status(503).json({ error: 'Voice chat is not set up yet.' });
    try {
      return res.json(await issueVoiceToken(roomCode, member));
    } catch {
      return res.status(503).json({ error: 'Voice chat is unavailable right now.' });
    }
  });

  app.get('/api/recap', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const key = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
    if (!isHistoryKey(key)) return res.status(401).json({ error: 'Device history key required' });
    const month = req.query.month;
    if (typeof month !== 'string' || !/^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/.test(month)) {
      return res.status(400).json({ error: 'Choose a month in YYYY-MM format.' });
    }
    const start = new Date(`${month}-01T00:00:00Z`);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);
    try {
      return res.json(await history?.recap(key, start, end) ?? { recap: null });
    } catch {
      return res.status(503).json({ error: 'Recap is unavailable right now.' });
    }
  });

  app.get('/api/lyrics', lyricsLimiter, async (req, res) => {
    const query = lyricsQuery.safeParse(req.query);
    if (!query.success) {
      return res.status(400).json({ error: 'A title, artist and duration in seconds are required.' });
    }
    try {
      if (!getLyrics) return res.status(503).json({ lrc: null });
      return res.json(await getLyrics(query.data));
    } catch {
      // Temporary provider and database failures must stay out of the cache.
      return res.status(503).json({ lrc: null });
    }
  });

  app.get('/api/search', searchLimiter, async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q || q.length > 200) {
      return res.status(400).json({ error: 'Query parameter q (1–200 chars) is required' });
    }
    try {
      const result = await unifiedSearch(q);
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: 'Music search failed' });
    }
  });

  app.get('/api/youtube/video', searchLimiter, async (req, res) => {
    const input = String(req.query.url || req.query.id || '').trim();
    if (!input || input.length > 200) {
      return res.status(400).json({ error: 'YouTube url or id parameter is required' });
    }
    try {
      const result = await lookupYouTubeVideo(input);
      if (result.error) {
        return res.status(404).json({ error: result.error });
      }
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: 'YouTube lookup failed' });
    }
  });

  // N-01: resolve an iTunes search result (title + artist) to the best
  // matching embeddable YouTube video. When no YOUTUBE_API_KEY is configured
  // this honestly returns { item: null, configured: false } — no scraping,
  // no fabricated video IDs.
  app.get('/api/youtube/resolve', searchLimiter, async (req, res) => {
    const title = String(req.query.title || '').trim();
    const artist = String(req.query.artist || '').trim();
    if (!title || title.length > 200 || artist.length > 200) {
      return res.status(400).json({ error: 'Query parameter title (1–200 chars) is required' });
    }
    try {
      const result = await resolveYouTubeTrack(title, artist);
      if (result.error) {
        return res.status(503).json({ item: null, configured: true, error: result.error });
      }
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: 'YouTube resolve failed' });
    }
  });

  app.get('/api/rooms/live', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ rooms: store.listLiveRooms() });
  });

  // Pre-join room summary. This is intentionally public: the 6-character
  // room code is the secret (about 1 billion combinations), and /api/ is
  // rate-limited, so it cannot be used to enumerate live rooms at scale.
  app.get('/api/rooms/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const room = store.getRoom(code);
    if (!room) {
      return res.status(404).json({ error: 'Room not found or expired' });
    }
    const serialized = store.serializeRoom(room);
    res.json({
      roomCode: serialized.roomCode,
      lifecycleState: serialized.lifecycleState,
      participantCount: serialized.participants.length,
      maxParticipants: store.maxParticipants,
      availableColors: store.availableListenerColors(room),
    });
  });

  const io = new SocketIOServer(server, {
    allowRequest: (req, callback) => callback(null, env.isAllowedOrigin(req.headers.origin)),
    cors: {
      // E-05/I-06: use the same centralized origin check for Socket.IO.
      origin: (origin, cb) => {
        if (env.isAllowedOrigin(origin)) return cb(null, true);
        return cb(new Error('Origin not allowed by CORS'));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
    maxHttpBufferSize: 64 * 1024,
  });

  // FCM push (Android): device registry + event fan-out. Sender no-ops
  // until FIREBASE_SERVICE_ACCOUNT_JSON is set on Render.
  const push = customPush ?? (communityDb && accounts
    ? createPushNotifications({ prisma: communityDb, accounts, config: env }) : null);
  if (push) app.use('/api/push', push.router);
  else app.use('/api/push', (_req, res) => res.status(503).json({ error: 'Push registration is unavailable.' }));
  if (accounts) app.use('/api/account', accounts.router);
  else app.use('/api/account', (_req, res) => res.status(503).json({ error: 'Duet accounts are unavailable.' }));
  if (!communityDb && env.NODE_ENV === 'production') {
    app.use('/api/community', (_req, res) => res.status(503).json({ error: 'Community is unavailable.' }));
  }
  if (accounts && communityDb) app.use('/api/admin', createAdmin({
    db: communityDb, accounts, store, io, flags, emailConfig: env, adminIds: env.ADMIN_ACCOUNT_IDS, ownerEmail: env.ADMIN_OWNER_EMAIL,
  }));
  if (communityDb) app.use('/api/community', createCommunity(communityDb, accounts, () => store.listLiveRooms(),
    (code, token) => Boolean(store.getParticipantBySessionToken(code, token)?.connected), flags, store,
    accounts ? inboxUpdates(io, accounts, flags) : undefined, push));
  // Socket.IO clients auto-reconnect, so refusing connections during the
  // brief restore window is safe and prevents joins against rooms that
  // have not been loaded yet (false "room not found") or code collisions.
  io.use((_socket, next) => (startup.restoring
    ? next(new Error('Duet is starting up. Please try again in a few seconds.'))
    : next()));
  registerSocketHandlers(io, store, env, { trustedHops, searchSongRequests, autoDj: autoDjService, songNotes, accounts, push });

  // Unknown API routes and unhandled route errors answer JSON, never
  // Express's default HTML page (which clients surface as a generic
  // "something went wrong" with no usable message).
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((error, _req, res, _next) => {
    if (res.headersSent) return;
    if (error?.message === 'Origin not allowed by CORS') return res.status(403).json({ error: 'This origin cannot access the Duet API.' });
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'This request is too large.' });
    if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON request.' });
    console.error(JSON.stringify({
      event: 'http:handler', outcome: 'error',
      errorName: error?.name ?? 'Error',
      databaseCode: typeof error?.code === 'string' && /^P\d{4}$/.test(error.code) ? error.code : undefined,
    }));
    return res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
  });

  const cleanupInterval = setInterval(() => {
    store.cleanupExpired();
    sweepAudio();
    sweepMedia();
  }, 60 * 1000);
  cleanupInterval.unref?.();

  const savePlayback = (playbackOnly = false) => {
    for (const room of store.rooms.values()) {
      if (room.playback.playbackState === 'playing' && room.emptySinceMs == null) {
        store.saveRoom(room, { playbackOnly });
      }
    }
    return persistence?.flush();
  };
  const snapshotInterval = persistence && setInterval(() => {
    void savePlayback(true).catch(() => console.error('Duet could not save playback to Postgres.'));
  }, 3000);
  snapshotInterval?.unref?.();

  async function restore() {
    startup.restoring = true;
    try {
    const broadcast = (room) => {
      // Batch B: per-viewer state so restored rooms do not leak
      // pre-join chat to late joiners.
      const roomSockets = io.sockets.adapter.rooms.get(room.code);
      if (roomSockets) {
        for (const sockId of roomSockets) {
          const memberSocket = io.sockets.sockets.get(sockId);
          if (!memberSocket) continue;
          const state = store.serializeRoom(room, memberSocket.data?.participantId || null);
          memberSocket.emit('room:state', state);
          memberSocket.emit('playback:state', state.playback);
        }
      }
    };
    store.restoreRooms(await persistence.load(), (room) => {
      broadcast(room);
      if (Array.from(room.participants.values()).some((p) => p.connected && p.role === 'host')) {
        io.to(room.code).emit('host:promoted', {
          reason: 'The host disconnected. You are now the host.',
        });
      }
    }, broadcast);
    await persistence.flush();
    startup.restoring = false;
    startup.restoreFailed = false;
    } catch (error) {
      // Keep the gate closed; the bootstrap retries instead of crash-looping.
      startup.restoreFailed = true;
      throw error;
    }
  }

  return { app, server, io, store, cleanupInterval, snapshotInterval, restore, savePlayback, startup };
}

// Start server when run directly.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!env.DATABASE_URL) {
    console.error('DATABASE_URL is required to start the Duet backend.');
    process.exit(1);
  }
  const prisma = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
  const persistence = new RoomPersistence(prisma);
  const accounts = createAccounts(prisma, env);
  const push = accounts ? createPushNotifications({ prisma, accounts, config: env }) : null;
  const parties = createScheduledParties({ prisma, persistence, push });
  const { server, io, cleanupInterval, snapshotInterval, restore, savePlayback } = createApp({ persistence, parties, accounts, communityDb: prisma, push, songNotes: createSongNotes(prisma), getLyrics: createLyricsService(prisma), history: createListeningHistory(prisma), playlistImport: createPlaylistImporter({ prisma }) });
  server.listen(env.PORT, () => {
    console.log(JSON.stringify({
      level: 'info',
      msg: 'Duet backend listening',
      port: env.PORT,
      origins: env.ALLOWED_ORIGINS,
      spotifyEnabled: env.ENABLE_SPOTIFY,
      youtubeApiConfigured: Boolean(env.YOUTUBE_API_KEY),
    }));
  });

  // Restore after listen so /health answers during Render cold start
  // instead of the port staying closed until Postgres responds. Room
  // traffic stays gated (see startup.restoring) until restore succeeds;
  // a database blip at boot retries with backoff instead of crash-looping.
  const restoreWithRetry = async (attempt = 1) => {
    try {
      await restore();
      if (attempt > 1) console.log(JSON.stringify({ event: 'restore', outcome: 'recovered', attempt }));
    } catch {
      const delayMs = Math.min(30000, 2000 * attempt);
      console.error(JSON.stringify({
        event: 'restore', outcome: 'failed', attempt, retryInMs: delayMs,
        hint: 'Check DATABASE_URL and apply the migrations.',
      }));
      setTimeout(() => void restoreWithRetry(attempt + 1), delayMs).unref?.();
    }
  };
  void restoreWithRetry();

  const reminders = cron.schedule('* * * * *', async () => {
    await parties.sendDue().catch(() => console.error('Could not send scheduled party reminders.'));
  }, { noOverlap: true });
  const emailWorker = cron.schedule('* * * * *', () =>
    sendOfflineEmails(prisma, accounts, env).catch(() => console.error('Offline notification queue unavailable.')),
  { noOverlap: true });
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    reminders.stop();
    emailWorker.stop();
    clearInterval(cleanupInterval);
    clearInterval(snapshotInterval);
    try {
      await Promise.all([savePlayback(), new Promise((resolve) => io.close(resolve))]);
      await persistence.flush();
      await prisma.$disconnect();
      process.exit(0);
    } catch {
      console.error('Duet could not save all rooms before shutdown.');
      await prisma.$disconnect();
      process.exit(1);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // Last-resort guard: log and shut down cleanly (saving playback) so
  // Render restarts a known-good process instead of serving corrupt state
  // or dying with no log line. Socket/HTTP handlers already ack/respond
  // on their own errors; reaching here means a bug outside those paths.
  const fatal = (event) => (error) => {
    console.error(JSON.stringify({
      event, outcome: 'fatal', errorName: error?.name ?? 'Error',
      databaseCode: typeof error?.code === 'string' && /^P\d{4}$/.test(error.code) ? error.code : undefined,
    }));
    void shutdown();
  };
  process.on('uncaughtException', fatal('process:uncaughtException'));
  process.on('unhandledRejection', fatal('process:unhandledRejection'));
}
