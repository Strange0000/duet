import { INITIAL_TRACKS } from '../data/mockTracks';
import { TRENDING_TRACKS } from '../data/trendingTracks';

import { availableAudio } from './audioEligibility';

const CACHE_KEY = 'duet_live_trending_free_v5';
const CACHE_TTL_MS = 15 * 60 * 1000;
const SAAVN_API = 'https://saavn.sumit.co/api';
const AUDIUS_API = 'https://api.audius.co/v1';

export const TRENDING_REGIONS = [
  { id: 'global', label: 'Global Hits', provider: 'audius' },
  { id: 'in', label: 'India', query: 'arijit singh trending hindi' },
  { id: 'chill', label: 'Late Night', query: 'synthwave chill night' },
];

function decodeEntities(text = '') {
  return String(text)
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

const FALLBACK_COVERS = [
  '/optimized/cover-midnight-480.webp',
  '/optimized/cover-instant-480.webp',
  '/optimized/cover-resonance-480.webp',
  '/optimized/cover-indie-480.webp',
  '/optimized/cover-soul-480.webp',
  '/optimized/cover-synth-480.webp',
];

export function curatedTrendingFallback() {
  const combined = [...TRENDING_TRACKS, ...INITIAL_TRACKS];
  const seen = new Set();
  const list = [];
  for (const track of combined) {
    if (!track?.title || seen.has(track.title.toLowerCase())) continue;
    seen.add(track.title.toLowerCase());
    list.push({
      ...track,
      rank: list.length + 1,
      genre: track.genre || 'Featured',
      coverImage: track.coverImage?.startsWith('http')
        ? track.coverImage
        : FALLBACK_COVERS[list.length % FALLBACK_COVERS.length],
      fallbackCover: FALLBACK_COVERS[list.length % FALLBACK_COVERS.length],
      previewUrl: track.previewUrl || null,
      live: false,
    });
  }
  return list;
}

function readCache(region) {
  try {
    const raw = JSON.parse(sessionStorage.getItem(`${CACHE_KEY}_${region}`) || 'null');
    if (raw && Date.now() - raw.at < CACHE_TTL_MS && Array.isArray(raw.items) && raw.items.length) {
      return raw;
    }
  } catch { /* ignore storage errors */ }
  return null;
}

function writeCache(region, payload) {
  try {
    sessionStorage.setItem(`${CACHE_KEY}_${region}`, JSON.stringify(payload));
  } catch { /* ignore quota errors */ }
}

function pickBestAudio(song) {
  const links = Array.isArray(song?.downloadUrl) ? song.downloadUrl : [];
  const valid = links.map((l) => l?.url).filter((u) => typeof u === 'string' && /^https:\/\//.test(u));
  return valid.at(-1) || null;
}

function pickBestImage(song) {
  const imgs = Array.isArray(song?.image) ? song.image : [];
  const valid = imgs.map((i) => i?.url).filter((u) => typeof u === 'string' && /^https:\/\//.test(u));
  return valid.at(-1) || null;
}

/**
 * Fetch live trending songs with FULL-LENGTH free audio streams (no Apple Music
 * or paid subscription needed) using the same JioSaavn API already wired into
 * Duet's SaavnPlayer. Falls back cleanly to curated Duet picks if unreachable.
 */
export async function fetchLiveTrendingSongs(region = 'global', signal) {
  const preset = TRENDING_REGIONS.find((r) => r.id === region) || TRENDING_REGIONS[0];
  const cached = readCache(preset.id);
  if (cached) return { items: cached.items, live: true, source: 'Live Free Charts', updatedAt: cached.at };

  let items = [];
  if (preset.provider === 'audius') {
    const response = await fetch(`${AUDIUS_API}/tracks/trending?app_name=duet_app&limit=16`, {
      signal,
      credentials: 'omit',
    });
    if (!response.ok) throw new Error('Chart unavailable');
    const json = await response.json();
    const tracks = Array.isArray(json?.data) ? json.data : [];
    items = tracks
      .filter(t => availableAudio(t) && t.title?.trim())
      .map((t, index) => ({
        id: `audius:${t.id}`,
        audiusId: String(t.id),
        rank: index + 1,
        title: decodeEntities(t.title.trim()),
        artist: decodeEntities(t.user?.name || t.user?.handle || 'Independent Artist'),
        genre: t.genre || 'Trending',
        durationSec: t.duration >= 1 && t.duration <= 43200 ? Number(t.duration) : null,
        coverImage: t.artwork?.['480x480'] || t.artwork?.['150x150'] || FALLBACK_COVERS[index % FALLBACK_COVERS.length],
        fallbackCover: FALLBACK_COVERS[index % FALLBACK_COVERS.length],
        previewUrl: `${AUDIUS_API}/tracks/${encodeURIComponent(t.id)}/stream?app_name=duet_app`,
        fullLength: true,
        live: true,
      }));
  } else {
    const endpoint = `${SAAVN_API}/search/songs?limit=16&query=${encodeURIComponent(preset.query)}`;
    const response = await fetch(endpoint, { signal, credentials: 'omit' });
    if (!response.ok) throw new Error('Chart unavailable');
    const json = await response.json();
    const songs = json?.data?.results || [];
    items = songs
      .filter((s) => s?.id && s?.name && pickBestAudio(s))
      .map((s, index) => ({
        id: `saavn:${s.id}`,
        saavnId: s.id,
        rank: index + 1,
        title: decodeEntities(s.name.trim()),
        artist: decodeEntities(s.artists?.primary?.map((a) => a.name).join(', ') || 'Unknown artist'),
        genre: s.language ? s.language.charAt(0).toUpperCase() + s.language.slice(1) : 'Trending',
        durationSec: s.duration >= 1 && s.duration <= 43200 ? Number(s.duration) : null,
        coverImage: pickBestImage(s) || FALLBACK_COVERS[index % FALLBACK_COVERS.length],
        fallbackCover: FALLBACK_COVERS[index % FALLBACK_COVERS.length],
        previewUrl: pickBestAudio(s),
        fullLength: true,
        live: true,
      }));
  }

  if (!items.length) throw new Error('Empty chart');
  const payload = { at: Date.now(), items };
  writeCache(preset.id, payload);
  return { items, live: true, source: 'Live Free Charts', updatedAt: payload.at };
}
