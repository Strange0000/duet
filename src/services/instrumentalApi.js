import { availableAudio } from './audioEligibility';

const CACHE_PREFIX = 'duet_free_inst_v3:';

function decodeEntities(text = '') {
  return String(text)
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}
const CACHE_TTL_MS = 10 * 60 * 1000;
const SAAVN_API = 'https://saavn.sumit.co/api';
const AUDIUS_API = 'https://api.audius.co/v1';

export const INSTRUMENTAL_TYPES = [
  { id: 'all', label: 'All' },
  { id: 'instrumental', label: 'Instrumental' },
  { id: 'karaoke', label: 'Karaoke' },
  { id: 'piano', label: 'Piano' },
  { id: 'acoustic', label: 'Acoustic' },
  { id: 'lofi', label: 'Lo-Fi' },
];

function classifyVersion(trackName = '', collectionName = '', artistName = '') {
  const hay = `${trackName} ${collectionName} ${artistName}`.toLowerCase();
  if (/\bkaraoke\b|sing[- ]?along|originally performed by|in the style of/.test(hay)) {
    return { type: 'karaoke', label: 'Karaoke' };
  }
  if (/\bpiano\b/.test(hay)) {
    return { type: 'piano', label: 'Piano' };
  }
  if (/\bacoustic\b|unplugged|guitar version/.test(hay)) {
    return { type: 'acoustic', label: 'Acoustic' };
  }
  if (/\blo[- ]?fi\b|chillhop|slowed|reverb/.test(hay)) {
    return { type: 'lofi', label: 'Lo-Fi' };
  }
  if (/\binstrumental\b|no vocals|backing track|minus one|beat/.test(hay)) {
    return { type: 'instrumental', label: 'Instrumental' };
  }
  return { type: 'instrumental', label: 'Cover' };
}

function readCache(key) {
  try {
    const raw = JSON.parse(sessionStorage.getItem(CACHE_PREFIX + key) || 'null');
    if (raw && Date.now() - raw.at < CACHE_TTL_MS && Array.isArray(raw.items)) {
      return raw.items;
    }
  } catch { /* ignore storage errors */ }
  return null;
}

function writeCache(key, items) {
  try {
    sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ at: Date.now(), items }));
  } catch { /* ignore quota */ }
}

function pickBestSaavnAudio(song) {
  const links = Array.isArray(song?.downloadUrl) ? song.downloadUrl : [];
  const valid = links.map((l) => l?.url).filter((u) => typeof u === 'string' && /^https:\/\//.test(u));
  return valid.at(-1) || null;
}

function pickBestSaavnImage(song) {
  const imgs = Array.isArray(song?.image) ? song.image : [];
  const valid = imgs.map((i) => i?.url).filter((u) => typeof u === 'string' && /^https:\/\//.test(u));
  return valid.at(-1) || null;
}

function matchesSongTitle(candidateTitle, candidateAlbum, cleanTitle) {
  const norm = cleanTitle.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  if (!norm) return true;
  const hay = `${candidateTitle || ''} ${candidateAlbum || ''}`.toLowerCase().replace(/[^a-z0-9\s]/g, '');
  if (hay.includes(norm)) return true;
  const words = norm.split(/\s+/).filter((w) => w.length > 2);
  return words.length > 0 && words.every((w) => hay.includes(w));
}

async function querySaavn(term, signal) {
  const res = await fetch(`${SAAVN_API}/search/songs?limit=12&query=${encodeURIComponent(term)}`, {
    signal,
    credentials: 'omit',
  });
  if (!res.ok) return [];
  const json = await res.json();
  const list = json?.data?.results;
  return Array.isArray(list) ? list : [];
}

async function queryAudius(term, signal) {
  const res = await fetch(`${AUDIUS_API}/tracks/search?query=${encodeURIComponent(term)}&app_name=duet_app&limit=10`, {
    signal,
    credentials: 'omit',
  });
  if (!res.ok) return [];
  const json = await res.json();
  return Array.isArray(json?.data) ? json.data : [];
}

/**
 * Finds FREE full-length instrumental, karaoke, piano, acoustic & lo-fi versions
 * with ZERO subscription required — powered by JioSaavn (matching Duet's built-in
 * SaavnPlayer) and Audius open full-length streaming. No Apple Music required.
 */
export async function fetchInstrumentalVersions({ title, artist }, signal) {
  const cleanTitle = String(title || '').trim();
  const cleanArtist = String(artist || '').trim();
  if (!cleanTitle) return [];

  const cacheKey = `${cleanTitle.toLowerCase()}::${cleanArtist.toLowerCase()}`;
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const queries = [
    `${cleanTitle} ${cleanArtist} instrumental`,
    `${cleanTitle} ${cleanArtist} karaoke`,
    `${cleanTitle} piano acoustic lofi`,
  ];

  const [saavnSettled, audiusSettled] = await Promise.all([
    Promise.allSettled(queries.map((q) => querySaavn(q, signal))),
    Promise.allSettled([queryAudius(`${cleanTitle} ${cleanArtist} instrumental`, signal)]),
  ]);

  const seen = new Set();
  const results = [];

  for (const batch of saavnSettled) {
    if (batch.status !== 'fulfilled') continue;
    for (const song of batch.value) {
      const id = `saavn:${song?.id}`;
      const streamUrl = pickBestSaavnAudio(song);
      if (!song?.id || seen.has(id) || !streamUrl) continue;
      if (!matchesSongTitle(song.name, song.album?.name, cleanTitle)) continue;
      seen.add(id);
      const artistName = song.artists?.primary?.map((a) => a.name).join(', ') || 'Backing Track';
      const { type, label } = classifyVersion(song.name, song.album?.name, artistName);
      results.push({
        id,
        title: decodeEntities(song.name || cleanTitle),
        artist: decodeEntities(artistName),
        album: decodeEntities(song.album?.name || ''),
        coverImage: pickBestSaavnImage(song),
        durationSec: song.duration >= 1 && song.duration <= 43200 ? Number(song.duration) : null,
        previewUrl: streamUrl,
        fullLength: true,
        provider: 'Free Stream',
        type,
        typeLabel: label,
      });
    }
  }

  for (const batch of audiusSettled) {
    if (batch.status !== 'fulfilled') continue;
    for (const track of batch.value) {
      const id = `audius:${track?.id}`;
      if (!availableAudio(track) || seen.has(id)) continue;
      if (!matchesSongTitle(track.title, track.mood, cleanTitle)) continue;
      seen.add(id);
      const artistName = track.user?.name || track.user?.handle || 'Independent Artist';
      const { type, label } = classifyVersion(track.title, track.genre, artistName);
      results.push({
        id,
        title: track.title || cleanTitle,
        artist: artistName,
        album: track.genre || '',
        coverImage: track.artwork?.['480x480'] || track.artwork?.['150x150'] || null,
        durationSec: track.duration >= 1 && track.duration <= 43200 ? Number(track.duration) : null,
        previewUrl: `${AUDIUS_API}/tracks/${encodeURIComponent(track.id)}/stream?app_name=duet_app`,
        fullLength: true,
        provider: 'Audius Free',
        type,
        typeLabel: label,
      });
    }
  }

  const priority = { karaoke: 0, instrumental: 1, piano: 2, acoustic: 3, lofi: 4 };
  results.sort((a, b) => (priority[a.type] ?? 9) - (priority[b.type] ?? 9));

  const trimmed = results.slice(0, 18);
  if (trimmed.length) writeCache(cacheKey, trimmed);
  return trimmed;
}
