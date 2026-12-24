// v0.3.7 local-only features: artwork tint, together streak, listening
// stats, playlist-link parsing and lyrics romanisation. Everything here is
// client-side; stats/streaks live in localStorage on this device only.

export const PLUM_TINT = { r: 109, g: 40, b: 140 };
export const ART_TINT_KEY = 'duet-art-tint';
export const VOICE_DUCKING_KEY = 'duet-voice-ducking';
export const ROMANISE_KEY = 'duet-lyrics-romanise';
const STATS_KEY = 'duet-listening-stats-v1';
const STREAK_KEY = 'duet-together-streak-v1';

export function readPref(key, fallback = true) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw === '1';
  } catch { return fallback; }
}
export function writePref(key, value) {
  try { localStorage.setItem(key, value ? '1' : '0'); } catch { /* private mode */ }
}

// ---- Album-art tint -------------------------------------------------------

/** Pick a vivid dominant colour from RGBA pixel data (canvas ImageData). */
export function dominantColorFromPixels(data) {
  if (!data?.length) return null;
  const buckets = new Map();
  let best = null;
  for (let i = 0; i + 3 < data.length; i += 16) { // every 4th pixel
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 200) continue;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b);
    if (max < 40 || min > 235) continue; // skip near-black / near-white
    const key = `${r >> 4},${g >> 4},${b >> 4}`;
    const saturation = max === 0 ? 0 : (max - min) / max;
    const entry = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0, score: 0 };
    entry.r += r; entry.g += g; entry.b += b; entry.n += 1;
    entry.score += 1 + saturation * 2;
    buckets.set(key, entry);
    if (!best || entry.score > best.score) best = entry;
  }
  if (!best) return null;
  return { r: Math.round(best.r / best.n), g: Math.round(best.g / best.n), b: Math.round(best.b / best.n) };
}

export const tintCss = ({ r, g, b }, alpha = 1) => `rgba(${r}, ${g}, ${b}, ${alpha})`;

/** Extract the dominant artwork colour via canvas; plum on any failure
 *  (CORS-tainted canvas, missing art, decode error). */
export function extractArtworkTint(url) {
  if (!url || typeof document === 'undefined') return Promise.resolve(PLUM_TINT);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24; canvas.height = 24;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 24, 24);
        resolve(dominantColorFromPixels(ctx.getImageData(0, 0, 24, 24).data) ?? PLUM_TINT);
      } catch { resolve(PLUM_TINT); }
    };
    img.onerror = () => resolve(PLUM_TINT);
    img.src = url;
  });
}

// ---- Listening stats + together streak (localStorage) ---------------------

function readJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

export function getListeningStats() {
  const raw = readJson(STATS_KEY, {});
  const artists = raw.artists && typeof raw.artists === 'object' ? raw.artists : {};
  const topArtist = Object.entries(artists).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    songsPlayed: Number(raw.songsPlayed) || 0,
    secondsListened: Number(raw.secondsListened) || 0,
    minutesListened: Math.floor((Number(raw.secondsListened) || 0) / 60),
    topArtist,
  };
}

export function recordSongPlayed(track) {
  if (!track) return getListeningStats();
  const raw = readJson(STATS_KEY, {});
  raw.songsPlayed = (Number(raw.songsPlayed) || 0) + 1;
  const artist = String(track.artist || '').trim();
  if (artist) {
    raw.artists = raw.artists && typeof raw.artists === 'object' ? raw.artists : {};
    raw.artists[artist] = (Number(raw.artists[artist]) || 0) + 1;
  }
  writeJson(STATS_KEY, raw);
  return getListeningStats();
}

export function addListeningSeconds(seconds) {
  const delta = Math.max(0, Math.min(3600, Number(seconds) || 0));
  if (!delta) return getListeningStats();
  const raw = readJson(STATS_KEY, {});
  raw.secondsListened = (Number(raw.secondsListened) || 0) + delta;
  writeJson(STATS_KEY, raw);
  return getListeningStats();
}

export const localDay = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Consecutive-day streak ending today (or yesterday, still alive). */
export function streakFromDays(days, today = localDay()) {
  const set = new Set(days ?? []);
  const cursor = new Date(`${today}T12:00:00`);
  if (!set.has(localDay(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (set.has(localDay(cursor))) { streak += 1; cursor.setDate(cursor.getDate() - 1); }
  return streak;
}

export function recordTogetherDay(key, name, today = localDay()) {
  if (!key) return { streak: 0, totalDays: 0, name: name ?? null };
  const all = readJson(STREAK_KEY, {});
  const entry = all[key] && typeof all[key] === 'object' ? all[key] : { days: [] };
  entry.days = [...new Set([...(entry.days ?? []), today])].sort().slice(-400);
  if (name) entry.name = name;
  all[key] = entry;
  writeJson(STREAK_KEY, all);
  return { streak: streakFromDays(entry.days, today), totalDays: entry.days.length, name: entry.name ?? name ?? null };
}

export function getTogetherStreak(key, today = localDay()) {
  if (!key) return { streak: 0, totalDays: 0, name: null };
  const entry = readJson(STREAK_KEY, {})[key];
  if (!entry) return { streak: 0, totalDays: 0, name: null };
  return { streak: streakFromDays(entry.days, today), totalDays: entry.days?.length ?? 0, name: entry.name ?? null };
}

export function bestTogetherStreak(today = localDay()) {
  return Object.values(readJson(STREAK_KEY, {}))
    .map((entry) => ({ streak: streakFromDays(entry?.days, today), totalDays: entry?.days?.length ?? 0, name: entry?.name ?? null }))
    .sort((a, b) => b.streak - a.streak || b.totalDays - a.totalDays)[0]
    ?? { streak: 0, totalDays: 0, name: null };
}

// ---- Playlist link parsing (client-side validation, mirrors server) -------

export function parsePlaylistLinkClient(input) {
  try {
    const url = new URL(String(input).trim());
    if (url.protocol !== 'https:') return null;
    if (['youtube.com', 'www.youtube.com', 'music.youtube.com', 'm.youtube.com', 'youtu.be'].includes(url.hostname)) {
      const id = url.searchParams.get('list');
      // RD…/WL/LL are personal mixes the API cannot read as playlists.
      if (!id || /^(RD|WL|LL|LM)/.test(id)) return null;
      return /^[\w-]{10,100}$/.test(id) ? { source: 'youtube', id } : null;
    }
    const id = /^\/(?:intl-[\w-]+\/)?playlist\/([a-zA-Z0-9]{22})\/?$/.exec(url.pathname)?.[1];
    return url.hostname === 'open.spotify.com' && id ? { source: 'spotify', id } : null;
  } catch { return null; }
}

// ---- Lyrics romanisation (Devanagari / Hangul / Cyrillic) -----------------

const CYRILLIC = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  і: 'i', ї: 'yi', є: 'ye', ґ: 'g',
};

const DEVANAGARI_VOWELS = { अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o' };
const DEVANAGARI_MATRAS = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ं': 'n', 'ँ': 'n', 'ः': 'h' };
const DEVANAGARI_CONSONANTS = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'ng', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'ny',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh',
  ष: 'sh', स: 's', ह: 'h', क्ष: 'ksh', ज्ञ: 'gy', ड़: 'r', ढ़: 'rh', फ़: 'f', ज़: 'z', क़: 'q', ख़: 'kh', ग़: 'gh',
};
const VIRAMA = '्';

function romaniseDevanagari(text) {
  const chars = [...text];
  let out = '';
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (DEVANAGARI_VOWELS[ch]) { out += DEVANAGARI_VOWELS[ch]; continue; }
    const nukta = chars[i + 1] === '़' ? ch + '़' : null;
    const consonant = (nukta && DEVANAGARI_CONSONANTS[nukta]) || DEVANAGARI_CONSONANTS[ch];
    if (consonant) {
      if (nukta && DEVANAGARI_CONSONANTS[nukta]) i += 1;
      const next = chars[i + 1];
      if (next === VIRAMA) { out += consonant; i += 1; }
      else if (DEVANAGARI_MATRAS[next] && !'ंँः'.includes(next)) { out += consonant + DEVANAGARI_MATRAS[next]; i += 1; }
      else out += `${consonant}a`;
      continue;
    }
    if (DEVANAGARI_MATRAS[ch]) { out += DEVANAGARI_MATRAS[ch]; continue; }
    if (ch >= '०' && ch <= '९') { out += String(ch.charCodeAt(0) - 0x966); continue; }
    out += ch;
  }
  // Drop the trailing inherent "a" the way Hindi is usually sung/read (राम -> raam).
  return out.replace(/([bcdfghjklmnpqrstvwxz])a(?=\s|$|[.,!?;:])/g, '$1');
}

const HANGUL_INITIAL = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const HANGUL_MEDIAL = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const HANGUL_FINAL = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];

function romaniseHangul(text) {
  return [...text].map((ch) => {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code < 0 || code > 11171) return ch;
    const initial = Math.floor(code / 588);
    const medial = Math.floor((code % 588) / 28);
    const final = code % 28;
    return HANGUL_INITIAL[initial] + HANGUL_MEDIAL[medial] + HANGUL_FINAL[final];
  }).join('');
}

export const hasRomanisableScript = (text) => /[\u0900-\u097F\u0400-\u04FF\uAC00-\uD7AF]/.test(text ?? '');

/** Best-effort sing-along romanisation; non-target scripts pass through. */
export function romaniseLyrics(text) {
  if (!text) return text ?? '';
  let out = romaniseHangul(romaniseDevanagari(String(text)));
  out = [...out].map((ch) => {
    const lower = CYRILLIC[ch.toLowerCase()];
    if (lower === undefined) return ch;
    return ch === ch.toLowerCase() ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
  }).join('');
  return out;
}
