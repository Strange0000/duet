import { createPreviewHistory, createPreviewParties } from './src/services/previewStores.js';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to start dev-local.mjs in production mode. Use server/src/index.js instead.');
  process.exit(1);
}

process.env.ENABLE_JIOSAAVN = 'true';
import { createApp } from './src/index.js';
import { env } from './src/config/env.js';
import { cleanNote } from './src/services/songNotes.js';

const decodeEntities = (text = '') =>
  String(text)
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');

// 1. In-memory Listening History (so /studio stats & /history update live)
const memoryHistory = createPreviewHistory();

// 2. In-memory Timestamped Song Notes (zero 503s inside live rooms!)
const notesByKey = new Map();
const sessionKey = (room, trackKey) => `${room.code}:${room.createdAtMs}:${trackKey}`;
const memorySongNotes = {
  async list(room, trackKey) {
    return [...(notesByKey.get(sessionKey(room, trackKey)) || [])].sort(
      (a, b) => a.second - b.second || new Date(a.createdAt) - new Date(b.createdAt)
    );
  },
  async add(room, trackKey, author, { second, text }) {
    const clean = cleanNote(text);
    const max = room.playback.durationMs > 0 ? Math.floor(room.playback.durationMs / 1000) : 43200;
    if (!clean || !Number.isInteger(second) || second < 0 || second > max) return null;
    const note = {
      id: crypto.randomUUID(),
      roomId: room.code,
      sessionId: `${room.code}:${room.createdAtMs}`,
      trackKey,
      second,
      text: clean,
      authorId: author.id,
      authorName: author.name,
      authorColor: author.color ?? null,
      createdAt: new Date().toISOString(),
    };
    const key = sessionKey(room, trackKey);
    const list = notesByKey.get(key) || [];
    list.push(note);
    notesByKey.set(key, list);
    return note;
  },
  async remove(room, trackKey, author, id) {
    const key = sessionKey(room, trackKey);
    const list = notesByKey.get(key) || [];
    const next = list.filter((n) => n.id !== id || (author.role !== 'host' && n.authorId !== author.id));
    notesByKey.set(key, next);
    return { count: list.length - next.length };
  },
  async replay() {},
};

// 3. In-memory Scheduled Rooms
const memoryParties = createPreviewParties();

// 4. Free Keyless Auto-DJ (powered by JioSaavn search — zero Last.fm/YouTube key needed)
async function memoryAutoDj(track) {
  try {
    const query = `${track?.artist || ''} ${track?.title || ''}`.trim() || 'indie synthwave';
    const upstream = (process.env.JIOSAAVN_API_URL || 'https://saavn.sumit.co/api').replace(/\/+$/, '');
    const res = await fetch(`${upstream}/search/songs?limit=6&query=${encodeURIComponent(query)}`);
    if (!res.ok) return { tracks: [] };
    const json = await res.json();
    const results = json?.data?.results || [];
    const tracks = results
      .filter((s) => s?.id && s?.name && Array.isArray(s.downloadUrl) && s.downloadUrl.length)
      .slice(0, 4)
      .map((s) => ({
        id: `saavn-${s.id}`,
        saavnId: s.id,
        title: decodeEntities(s.name.trim()),
        artist: decodeEntities(s.artists?.primary?.map((a) => a.name).join(', ') || 'Unknown artist'),
        album: decodeEntities(s.album?.name || 'Single'),
        durationSec: s.duration > 0 ? Number(s.duration) : 180,
        coverImage: s.image?.at(-1)?.url || null,
        sourceAttribution: 'JioSaavn',
      }));
    return { tracks };
  } catch {
    return { tracks: [] };
  }
}

// 5. Free LRCLIB Synced Lyrics Proxy
async function getLyrics(query) {
  const params = new URLSearchParams({
    track_name: query.title || '',
    artist_name: query.artist || '',
  });
  if (query.duration >= 1 && query.duration <= 3600) params.set('duration', String(Math.round(query.duration)));
  try {
    const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, { signal: AbortSignal.timeout(3500) });
    if (res.status === 404) return { lrc: null };
    if (!res.ok) throw new Error('Provider unavailable');
    const data = await res.json();
    return typeof data?.syncedLyrics === 'string' && !data.instrumental
      ? { lrc: data.syncedLyrics, source: 'lrclib' } : { lrc: null };
  } catch {
    throw new Error('Provider unavailable');
  }
}

const { app, server } = createApp({
  history: memoryHistory,
  songNotes: memorySongNotes,
  parties: memoryParties,
  autoDj: memoryAutoDj,
  getLyrics,
});

// Clean empty responses for optional Postgres-backed social endpoints
app.get('/api/community/posts', (_req, res) => {
  res.json({ posts: [], nextCursor: null });
});
app.get('/api/community/search', (_req, res) => {
  res.json({ people: [], posts: [] });
});
app.get('/api/community/me', (_req, res) => {
  res.json({ profile: null });
});
app.get('/api/community/notifications', (_req, res) => {
  res.json({ notifications: [], unread: 0 });
});

// 6. Smart Keyless YouTube Auto-Search Resolver (scores title/artist + verifies embeddable via oEmbed)
const ytSmartCache = new Map();
const YT_CACHE_TTL_MS = 60 * 60 * 1000;
const YT_CACHE_MAX = 500;
const LOCAL_MAX_USERS = 1000;
const LOCAL_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const smartResolveLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { item: null, error: 'Too many smart resolve requests. Try again in a minute.' },
});

const localAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many auth attempts. Please wait a few minutes.' },
});

function setBoundedMap(map, key, value, maxSize) {
  if (map.has(key)) map.delete(key);
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

function tokenize(text = '') {
  return decodeEntities(String(text))
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !['the', 'and', 'feat', 'ft', 'official', 'video', 'audio', 'music'].includes(w));
}

function parseLengthText(text = '') {
  const parts = String(text).split(':').map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function scoreCandidate(cand, titleTokens, artistTokens, prefer) {
  const hay = `${cand.title} ${cand.channel}`.toLowerCase();
  let score = 0;
  for (const t of titleTokens) if (hay.includes(t)) score += 12;
  for (const a of artistTokens) if (hay.includes(a)) score += 10;
  if (/official (music )?video|official audio|vevo| - topic/i.test(hay)) score += 14;
  if (/lyrics|lyric video/i.test(hay)) score += prefer === 'audio' ? 6 : 2;
  if (/shorts|#short|reaction|review|tutorial|guitar lesson|1 hour|10 hours|slowed|nightcore/i.test(hay)) score -= 35;
  if (cand.durationSec && (cand.durationSec < 45 || cand.durationSec > 900)) score -= 25;
  if (cand.durationSec && cand.durationSec >= 90 && cand.durationSec <= 420) score += 8;
  return score;
}

async function extractYouTubeCandidates(query) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAQ%253D%253D`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) return [];
  const html = await res.text();
  const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!match) return [];
  let data;
  try {
    data = JSON.parse(match[1]);
  } catch {
    return [];
  }
  const contents =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
  const out = [];
  for (const section of contents) {
    const items = section?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const v = item?.videoRenderer;
      if (!v?.videoId || !/^[A-Za-z0-9_-]{11}$/.test(v.videoId)) continue;
      const title = v.title?.runs?.map((r) => r.text).join('') || '';
      const channel = v.ownerText?.runs?.map((r) => r.text).join('') || '';
      const durationSec = parseLengthText(v.lengthText?.simpleText);
      const coverImage = v.thumbnail?.thumbnails?.at(-1)?.url || null;
      out.push({ youtubeId: v.videoId, title, channel, durationSec, coverImage });
      if (out.length >= 10) return out;
    }
  }
  return out;
}

app.get('/api/smart-resolve/youtube', smartResolveLimiter, async (req, res) => {
  const title = String(req.query.title || '').trim().slice(0, 120);
  const artist = String(req.query.artist || '').trim().slice(0, 120);
  const prefer = req.query.prefer === 'audio' ? 'audio' : 'video';
  if (!title) return res.status(400).json({ item: null, error: 'Missing title' });

  const cacheKey = `${title.toLowerCase()}::${artist.toLowerCase()}::${prefer}`;
  const cached = ytSmartCache.get(cacheKey);
  if (cached && Date.now() - cached.at < YT_CACHE_TTL_MS) {
    return res.json({ configured: true, cached: true, item: cached.item });
  }

  try {
    const query = `${title} ${artist} ${prefer === 'audio' ? 'official audio' : 'official music video'}`.trim();
    const candidates = await extractYouTubeCandidates(query);
    const titleTokens = tokenize(title);
    const artistTokens = tokenize(artist);
    const ranked = candidates
      .map((c) => ({ ...c, score: scoreCandidate(c, titleTokens, artistTokens, prefer) }))
      .sort((a, b) => b.score - a.score);

    // Verify top candidates are embeddable via YouTube public oEmbed
    for (const cand of ranked.slice(0, 4)) {
      if (cand.score < 5 && ranked[0]?.score < 5) break;
      try {
        const oe = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${cand.youtubeId}`)}&format=json`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (oe.ok) {
          const item = {
            youtubeId: cand.youtubeId,
            title: title,
            artist: artist || cand.channel,
            durationSec: cand.durationSec || 210,
            coverImage: cand.coverImage,
            sourceAttribution: 'YouTube (Smart Match)',
            matchScore: cand.score,
          };
          setBoundedMap(ytSmartCache, cacheKey, { at: Date.now(), item }, YT_CACHE_MAX);
          return res.json({ configured: true, cached: false, item });
        }
      } catch { /* Try next candidate */ }
    }
    return res.json({ configured: true, item: null });
  } catch {
    return res.json({ configured: true, item: null });
  }
});

// Local in-memory auth (username/email + scrypt-hashed password + uploaded avatar)
// Used only during local preview when Supabase cloud auth keys are not configured.
const localUsers = new Map(); // id -> user
const localSessions = new Map(); // token -> userId

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, expected] = String(stored || '').split(':');
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expected, 'hex');
  return actual.length === expectedBuf.length && crypto.timingSafeEqual(actual, expectedBuf);
}

function safeUser(user) {
  if (!user) return null;
  const { passwordHash: _ignored, ...rest } = user;
  return rest;
}

function findUserByIdentifier(identifier) {
  const norm = String(identifier || '').trim().toLowerCase();
  if (!norm) return null;
  for (const user of localUsers.values()) {
    if (user.email.toLowerCase() === norm || user.username.toLowerCase() === norm) return user;
  }
  return null;
}

app.post('/api/local-auth/signup', localAuthLimiter, (req, res) => {
  const { email, username, fullName, password } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanUser = String(username || '').trim().toLowerCase().replace(/^@/, '');
  const cleanName = String(fullName || cleanUser || '').trim().slice(0, 40);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (!/^[a-z0-9._]{3,24}$/.test(cleanUser)) {
    return res.status(400).json({ error: 'Username must be 3–24 letters, numbers, dots, or underscores.' });
  }
  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }
  if (findUserByIdentifier(cleanEmail)) {
    return res.status(409).json({ error: 'An account with that email already exists.' });
  }
  if (findUserByIdentifier(cleanUser)) {
    return res.status(409).json({ error: 'That username is already taken.' });
  }
  const user = {
    id: crypto.randomUUID(),
    email: cleanEmail,
    username: cleanUser,
    name: cleanName || cleanUser,
    color: 'purple',
    avatarDataUrl: null,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  setBoundedMap(localUsers, user.id, user, LOCAL_MAX_USERS);
  const token = crypto.randomBytes(32).toString('hex');
  setBoundedMap(localSessions, token, { userId: user.id, expiresAt: Date.now() + LOCAL_SESSION_TTL_MS }, LOCAL_MAX_USERS * 4);
  return res.status(201).json({ token, user: safeUser(user) });
});

app.post('/api/local-auth/login', localAuthLimiter, (req, res) => {
  const { identifier, password } = req.body || {};
  const user = findUserByIdentifier(identifier);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Incorrect username/email or password.' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  setBoundedMap(localSessions, token, { userId: user.id, expiresAt: Date.now() + LOCAL_SESSION_TTL_MS }, LOCAL_MAX_USERS * 4);
  return res.json({ token, user: safeUser(user) });
});

app.get('/api/local-auth/me', (req, res) => {
  const token = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
  const entry = token && localSessions.get(token);
  if (!entry || entry.expiresAt <= Date.now()) {
    if (token) localSessions.delete(token);
    return res.status(401).json({ error: 'Not signed in.' });
  }
  const user = localUsers.get(entry.userId);
  if (!user) return res.status(401).json({ error: 'Not signed in.' });
  return res.json({ user: safeUser(user) });
});

app.post('/api/local-auth/logout', (req, res) => {
  const token = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (token) localSessions.delete(token);
  return res.status(204).end();
});

server.listen(env.PORT, '127.0.0.1', () => {
  console.log(JSON.stringify({
    level: 'info',
    mode: 'local-full-in-memory',
    msg: 'Duet local backend listening (Rooms, Sync, Song Notes, Auto-DJ, Scheduled, Lyrics active)',
    port: env.PORT,
    origins: env.ALLOWED_ORIGINS,
  }));
});
