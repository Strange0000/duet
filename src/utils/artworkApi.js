const artworkCache = new Map();
const pendingArtwork = new Map();
const SAAVN_API = 'https://saavn.sumit.co/api';
const AUDIUS_API = 'https://api.audius.co/v1';

function decodeEntities(text = '') {
  return String(text)
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/**
 * Fetches real 600x600 album artwork and track metadata from the free iTunes Search API
 * (no API key required). Falls back gracefully if offline or not found.
 */
export async function fetchSongArtwork(title, artist = '') {
  const key = `${title}::${artist}`.toLowerCase();
  if (artworkCache.has(key)) {
    return artworkCache.get(key);
  }

  if (!pendingArtwork.has(key)) {
    pendingArtwork.set(key, loadArtwork(title, artist, key).finally(() => pendingArtwork.delete(key)));
  }
  return pendingArtwork.get(key);
}

async function loadArtwork(title, artist, key) {
  try {
    const query = encodeURIComponent(`${title} ${artist}`.trim());
    const res = await fetch(
      `https://itunes.apple.com/search?term=${query}&media=music&entity=song&limit=1`
    );
    if (!res.ok) return null;
    const data = await res.json();
    const item = data?.results?.[0];
    if (!item?.artworkUrl100) return null;

    const hiRes = item.artworkUrl100.replace('100x100bb', '600x600bb');
    artworkCache.set(key, hiRes);
    return hiRes;
  } catch {
    return null;
  }
}

/**
 * Searches real songs via the free iTunes Search API (no API key required).
 */
export async function searchRealSongs(query, limit = 8) {
  const trimmed = query.trim();
  if (!trimmed) return [];

  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(
        trimmed
      )}&media=music&entity=song&limit=${limit}`
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.results || []).map((item) => ({
      id: `itunes-${item.trackId}`,
      title: item.trackName,
      artist: item.artistName,
      album: item.collectionName || 'Single',
      durationSec: item.trackTimeMillis > 0 ? Math.max(1, Math.round(item.trackTimeMillis / 1000)) : null,
      coverImage: item.artworkUrl100
        ? item.artworkUrl100.replace('100x100bb', '600x600bb')
        : null,
      coverGradient: 'from-violet-600 via-fuchsia-500 to-orange-400',
      accentColor: '#7c3aed',
      secondaryColor: '#f43f5e',
      youtubeId: null,
      spotifyUri: null,
    }));
  } catch {
    return [];
  }
}

import { API_URL, localPreview } from '../services/apiClient';

/**
 * Resolve a title/artist to a real, playable YouTube video via the backend
 * (GET /api/youtube/resolve). Returns { item | null, configured } where item
 * has a real youtubeId + durationSec when the YouTube API key is configured.
 * Returns null on network/HTTP failure.
 */
export async function resolveYouTubeTrack(title, artist = '', prefer = 'video') {
  if (localPreview) try {
    const smartRes = await fetch(
      `${API_URL}/api/smart-resolve/youtube?title=${encodeURIComponent(title || '')}&artist=${encodeURIComponent(artist || '')}&prefer=${encodeURIComponent(prefer)}`
    );
    if (smartRes.ok) {
      const smartData = await smartRes.json();
      if (smartData?.item?.youtubeId) return smartData;
    }
  } catch { /* fall through to configured backend API */ }
  try {
    const res = await fetch(
      `${API_URL}/api/youtube/resolve?title=${encodeURIComponent(title || '')}&artist=${encodeURIComponent(artist || '')}`
    );
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function resolveSaavnTrack(title, artist = '') {
  try {
    const query = `${title || ''} ${artist || ''}`.trim();
    if (!query) return null;
    const res = await fetch(`${SAAVN_API}/search/songs?limit=4&query=${encodeURIComponent(query)}`);
    if (!res.ok) return null;
    const json = await res.json();
    const list = json?.data?.results || [];
    const match = list.find((s) => s?.id && Array.isArray(s.downloadUrl) && s.downloadUrl.length);
    if (!match) return null;
    return {
      id: `saavn:${match.id}`,
      saavnId: match.id,
      title: decodeEntities(match.name || title),
      artist: decodeEntities(match.artists?.primary?.map((a) => a.name).join(', ') || artist || 'Unknown artist'),
      durationSec: match.duration > 0 ? Number(match.duration) : 180,
      coverImage: match.image?.at(-1)?.url || null,
      sourceAttribution: 'JioSaavn',
      source: 'saavn',
    };
  } catch {
    return null;
  }
}

async function resolveAudiusTrack(title, artist = '') {
  try {
    const query = `${title || ''} ${artist || ''}`.trim();
    if (!query) return null;
    const res = await fetch(`${AUDIUS_API}/tracks/search?app_name=duet_app&limit=4&query=${encodeURIComponent(query)}`);
    if (!res.ok) return null;
    const json = await res.json();
    const match = (json?.data || []).find((t) => t?.id && t?.title);
    if (!match) return null;
    return {
      id: `audius:${match.id}`,
      audiusId: String(match.id),
      title: decodeEntities(match.title || title),
      artist: decodeEntities(match.user?.name || match.user?.handle || artist || 'Independent Artist'),
      durationSec: match.duration > 0 ? Number(match.duration) : 180,
      coverImage: match.artwork?.['480x480'] || match.artwork?.['150x150'] || null,
      sourceAttribution: 'Audius',
      source: 'audius',
    };
  } catch {
    return null;
  }
}

/**
 * Smart AI-style auto-resolver for ANY song (trending, searched, or source-switched):
 * - prefer: 'youtube' -> searches YouTube via smart scoring + oEmbed check; falls back to JioSaavn -> Audius
 * - prefer: 'audio'   -> searches free full-length JioSaavn first, then Audius
 * - prefer: 'auto'    -> keeps existing playable IDs or runs Smart YouTube -> JioSaavn -> Audius
 */
export async function resolvePlayableTrack(song, { prefer = 'auto' } = {}) {
  if (!song) return null;
  const id = String(song.id || '');

  // Explicit Audio mode (JioSaavn / Audius)
  if (prefer === 'audio') {
    const { youtubeId: _dropYt, saavnId: _dropSaavn, audiusId: _dropAudius, ...base } = song;
    if (song.saavnId || id.startsWith('saavn:') || id.startsWith('saavn-')) {
      const cleanId = String(song.saavnId || id.replace(/^saavn[:-]/, ''));
      return { track: { ...base, id: `saavn:${cleanId}`, saavnId: cleanId }, source: 'saavn' };
    }
    const saavn = await resolveSaavnTrack(song.title, song.artist);
    if (saavn) return { track: { ...base, ...saavn, coverImage: song.coverImage || saavn.coverImage }, source: 'saavn' };
    if (song.audiusId || id.startsWith('audius:') || id.startsWith('audius-')) {
      const cleanId = String(song.audiusId || id.replace(/^audius[:-]/, ''));
      return { track: { ...base, id: `audius:${cleanId}`, audiusId: cleanId }, source: 'audius' };
    }
    const audius = await resolveAudiusTrack(song.title, song.artist);
    if (audius) return { track: { ...base, ...audius, coverImage: song.coverImage || audius.coverImage }, source: 'audius' };
    return null;
  }

  // Explicit YouTube video mode: try to auto-find matching YouTube video first!
  if (prefer === 'youtube') {
    const { youtubeId: _dropYt, saavnId: _dropSaavn, audiusId: _dropAudius, ...base } = song;
    if (song.youtubeId) return { track: song, source: 'youtube' };
    const yt = await resolveYouTubeTrack(song.title, song.artist, 'video');
    if (yt?.item?.youtubeId) {
      return {
        track: {
          ...base,
          id: `yt:${yt.item.youtubeId}`,
          youtubeId: yt.item.youtubeId,
          durationSec: yt.item.durationSec || song.durationSec,
          coverImage: song.coverImage || yt.item.coverImage,
          sourceAttribution: yt.item.sourceAttribution || 'YouTube (Smart Match)',
        },
        source: 'youtube',
      };
    }
    // Seamless fallback to free audio if no embeddable YouTube video exists
    return resolvePlayableTrack(song, { prefer: 'audio' });
  }

  // Default auto mode
  if (song.youtubeId) return { track: song, source: 'youtube' };
  if (song.saavnId || id.startsWith('saavn:') || id.startsWith('saavn-')) {
    return {
      track: {
        ...song,
        id: id.startsWith('saavn:') ? id : `saavn:${song.saavnId || id.replace(/^saavn-/, '')}`,
        saavnId: song.saavnId || id.replace(/^saavn[:-]/, ''),
      },
      source: 'saavn',
    };
  }
  if (song.audiusId || id.startsWith('audius:') || id.startsWith('audius-')) {
    const cleanAudiusId = String(song.audiusId || id.replace(/^audius[:-]/, ''));
    return {
      track: {
        ...song,
        id: id.startsWith('audius:') ? id : `audius:${cleanAudiusId}`,
        audiusId: cleanAudiusId,
      },
      source: 'audius',
    };
  }

  const yt = await resolveYouTubeTrack(song.title, song.artist, 'video');
  if (yt?.item?.youtubeId) {
    return {
      track: {
        ...song,
        youtubeId: yt.item.youtubeId,
        durationSec: yt.item.durationSec || song.durationSec,
      },
      source: 'youtube',
    };
  }

  const saavn = await resolveSaavnTrack(song.title, song.artist);
  if (saavn) return { track: { ...song, ...saavn, coverImage: song.coverImage || saavn.coverImage }, source: 'saavn' };

  const audius = await resolveAudiusTrack(song.title, song.artist);
  if (audius) return { track: { ...song, ...audius, coverImage: song.coverImage || audius.coverImage }, source: 'audius' };

  return null;
}
