import { API_URL } from './apiClient';

const audiusApi = 'https://api.audius.co/v1';

export async function searchAudius(query, signal) {
  const params = new URLSearchParams({ query, app_name: 'Duet', limit: '10' });
  const response = await fetch(audiusApi + '/tracks/search?' + params, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]), credentials: 'omit',
  });
  if (!response.ok) throw new Error('Audius search failed.');
  const { data } = await response.json();
  return data.filter(t => t?.is_streamable && !t.is_stream_gated && !t.stream_conditions &&
    t.access?.stream !== false && /^[a-zA-Z0-9]{1,32}$/.test(t.id) && t.title?.trim()).map(t => ({
    id: 'audius-' + t.id, audiusId: t.id, title: t.title.trim().slice(0, 200),
    artist: t.user?.name?.trim().slice(0, 200) || 'Unknown artist',
    durationSec: t.duration > 0 && t.duration <= 43200 ? t.duration : null,
    coverImage: t.artwork?.['150x150']?.startsWith('https://') && t.artwork['150x150'].length <= 500
      ? t.artwork['150x150'] : null,
    sourceAttribution: 'Audius',
  }));
}

export function mixResults(groups) {
  const rows = [];
  for (let i = 0; groups.some(group => i < group.length); i++) {
    for (const group of groups) if (group[i]) rows.push(group[i]);
  }
  return rows;
}

export function audiusStream(id) {
  if (!/^[a-zA-Z0-9]{1,32}$/.test(id)) throw new Error('Invalid Audius ID.');
  return audiusApi + '/tracks/' + id + '/stream?app_name=Duet';
}

async function roomAudio(session, suffix, options) {
  if (!session?.sessionToken) throw new Error('Reconnect to the room first.');
  const response = await fetch(API_URL + '/api/rooms/' + encodeURIComponent(session.roomCode) + '/audio' + suffix, {
    ...options, headers: { ...options.headers, Authorization: 'Bearer ' + session.sessionToken },
    cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || 'This upload is unavailable. Ask the host to upload it again.');
  }
  return response;
}

export async function loadRoomAudio(session, id, signal) {
  const response = await roomAudio(session, '/' + encodeURIComponent(id), { signal });
  return response.blob();
}

export async function uploadRoomAudio(session, file, signal) {
  if (!file.size || file.size > 10 * 1024 * 1024 || !/\.mp3$/i.test(file.name)) throw new Error('Choose an MP3 up to 10 MB.');
  const url = URL.createObjectURL(file);
  const audio = new Audio();
  let duration;
  try {
    duration = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Could not read this MP3. Try another file.')), 10000);
      audio.onloadedmetadata = () => { clearTimeout(timeout); resolve(audio.duration); };
      audio.onerror = () => { clearTimeout(timeout); reject(new Error('This file cannot be played. Choose another MP3.')); };
      audio.preload = 'metadata';
      audio.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
  if (!Number.isFinite(duration) || duration < 1 || duration > 43200) throw new Error('Invalid song length.');
  const response = await roomAudio(session, '', {
    method: 'POST', body: file, headers: { 'Content-Type': 'audio/mpeg' }, signal,
  });
  const { id } = await response.json();
  return { id: 'upload-' + id, uploadId: id, title: file.name.slice(0, -4).trim().slice(0, 200) || 'Shared MP3',
    artist: 'Room upload', durationSec: Math.round(duration), sourceAttribution: 'Upload' };
}
