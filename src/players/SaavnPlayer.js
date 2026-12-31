import { BasePlayer } from './BasePlayer.js';
import { applySinkId, getAudioPrefs, subscribeAudioPrefs } from '../utils/audioDevices.js';

import { fetchSaavnJson, saavnApiBase } from '../services/saavnApi.js';

// Search goes through the Duet backend proxy by default (the server's
// ENABLE_JIOSAAVN flag still decides whether rooms offer it). A tab can
// opt out with ?saavn=0 (kept in sessionStorage); ?saavn=1 clears the
// opt-out. Never accept a catalog URL from a link.
export function saavnSearchBase(search, base = saavnApiBase()) {
  const choice = new URLSearchParams(search).get('saavn');
  let optedOut = choice === '0';
  try {
    if (choice === '0') sessionStorage.setItem('duet.saavnOptOut', '1');
    if (choice === '1') sessionStorage.removeItem('duet.saavnOptOut');
    optedOut = sessionStorage.getItem('duet.saavnOptOut') === '1';
  } catch { /* Private browsing can block storage. Use the current URL only. */ }
  return optedOut ? undefined : base;
}

const api = saavnSearchBase(globalThis.location?.search);
export const saavnSearchEnabled = Boolean(api && (/^https:\/\//.test(api) || api.startsWith('/') ||
  (import.meta.env.DEV && /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(api))));

function mediaUrl(value, base) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    // Base may be a relative proxy path (same-origin); only absolute
    // bases contribute an allowed media origin.
    let baseOrigin = null;
    try { baseOrigin = new URL(base).origin; } catch { /* relative base */ }
    if ((baseOrigin && url.origin === baseOrigin) ||
      (url.protocol === 'https:' && /(^|\.)saavncdn\.com$/.test(url.hostname))) return url.href;
  } catch { /* Invalid upstream URL. */ }
  return null;
}

export function saavnCatalog(base) {
  // Switching between All and JioSaavn should not spend a second API request.
  const recent = new Map();
  async function read(path, signal) {
    if (!base) throw new Error('JioSaavn is unavailable on this site.');
    const json = await fetchSaavnJson(path, { base, signal });
    if (!json.data || json.success === false) throw new Error('JioSaavn returned an invalid response.');
    return json.data;
  }
  function audio(song) {
    const links = Array.isArray(song?.downloadUrl) ? song.downloadUrl : [];
    return links.map(link => mediaUrl(link?.url, base)).filter(Boolean).at(-1);
  }
  return {
    async search(query, signal, englishOnly = false) {
      // The catalog mixes languages and instrumental covers in its first page.
      const limit = englishOnly ? 40 : 10;
      const term = query || (englishOnly ? 'English songs' : '');
      const key = limit + ':' + term.toLowerCase();
      const cached = recent.get(key);
      if (cached && cached.expires > Date.now()) return cached.tracks;
      const data = await read('/search/songs?limit=' + limit + '&query=' + encodeURIComponent(term), signal);
      const matches = englishOnly
        ? data.results.filter(song => song?.language?.toLowerCase() === 'english')
        : data.results;
      const tracks = matches.filter(s => /^[\w-]{1,64}$/.test(s?.id || '') && s.name?.trim() && audio(s)).map(s => ({
        id: 'saavn-' + s.id, saavnId: s.id, title: s.name.trim().slice(0, 200),
        artist: s.artists?.primary?.map(a => a.name).join(', ').slice(0, 200) || 'Unknown artist',
        album: s.album?.name?.slice(0, 200) || 'Single',
        durationSec: s.duration > 0 && s.duration <= 43200 ? Number(s.duration) : null,
        coverImage: mediaUrl(s.image?.at(-1)?.url, base), sourceAttribution: 'JioSaavn',
      }));
      if (recent.size >= 15) recent.delete(recent.keys().next().value);
      recent.set(key, { tracks, expires: Date.now() + 10 * 60 * 1000 });
      return tracks;
    },
    async resolve(id, signal) {
      if (!/^[\w-]{1,64}$/.test(id || '')) throw new Error('Invalid song ID.');
      const songs = await read('/songs/' + id, signal);
      const url = audio(songs.find(s => s.id === id));
      if (!url) throw new Error('This recording is unavailable. Choose another song.');
      return url;
    },
  };
}

// Guests joining by code or invite have no trial flag. The server-validated
// track determines playback, independently of who can search the catalog.
export function roomPlaybackSource(track, preference) {
  if (track?.audiusId) return 'audius';
  if (track?.uploadId) return 'upload';
  if (track?.saavnId) return 'saavn';
  if (track?.youtubeId && !track.spotifyUri && preference === 'audio') return 'youtube';
  return preference || 'youtube';
}

export const saavn = saavnCatalog(saavnSearchEnabled ? api : saavnApiBase());

export const audioId = track => track?.saavnId || track?.audiusId || track?.uploadId;

export class RoomAudioPlayer extends BasePlayer {
  constructor(callbacks, catalog = saavn, source = 'saavn') {
    super(callbacks);
    this.catalog = catalog;
    this.source = source;
    this.audio = new Audio();
    this.audio.preload = 'metadata';
    void applySinkId(this.audio, getAudioPrefs().outputId);
    this._unsubOutput = subscribeAudioPrefs(({ outputId }) => {
      void applySinkId(this.audio, outputId);
    });
    this.audio.onended = () => { this.change('ended'); callbacks.onEnded?.(); };
    this.audio.onplaying = () => this.change('playing');
    this.audio.onwaiting = () => this.change('buffering');
    this.audio.onerror = () => this.fail('Could not play this audio track.');
  }
  change(state) { this.state = state; this.callbacks.onStateChange?.(state); }
  fail(message) {
    this.change('error');
    this.callbacks.onError?.({ code: this.source.toUpperCase() + '_AUDIO', message });
  }
  async initialize() { this.callbacks.onReady?.(); }
  async loadTrack(track, position = 0, play = false) {
    // Batch B: remember the track so play() can retry after an error
    // (resolve/network failure used to dead-end: play() returned on
    // state==='error' and only a full player reload recovered).
    this.track = track;
    this.request?.abort();
    this.request = new AbortController();
    const { signal } = this.request;
    this.audio.pause();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    this.audio.removeAttribute('src');
    this.audio.load();
    this.id = null;
    this.position = position;
    this.wanted = play;
    this.change('buffering');
    try {
      const url = await this.catalog.resolve(audioId(track), signal);
      if (signal.aborted) return;
      if (url instanceof Blob) this.objectUrl = URL.createObjectURL(url);
      this.audio.src = this.objectUrl || url;
      this.id = audioId(track);
      await this.seek(this.position);
      if (signal.aborted) return;
      if (this.wanted) await this.play();
      else this.change('paused');
    } catch (err) { if (!signal.aborted) this.fail(err.message); }
  }
  async play() {
    this.wanted = true;
    if (this.state === 'error' && this.track) {
      await this.loadTrack(this.track, this.position || 0, true);
      return;
    }
    if (!this.id) return;
    const request = this.request;
    try { await this.audio.play(); }
    catch (error) {
      if (request.signal.aborted || !this.wanted || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError') { this.change('paused'); this.callbacks.onAutoplayBlocked?.(); }
      else this.fail('Unable to play this track. Try reloading the player.');
    }
  }
  async pause() { this.wanted = false; this.audio.pause(); this.change('paused'); }
  async seek(ms) { this.position = ms; if (this.id) this.audio.currentTime = Math.max(0, ms / 1000); }
  async getPosition() { return this.id ? this.audio.currentTime * 1000 : this.position || 0; }
  async getDuration() { return Number.isFinite(this.audio.duration) ? this.audio.duration * 1000 : 0; }
  async getLoadedVideoId() { return this.id; }
  async getState() { return this.state || 'idle'; }
  async setVolume(level) { this.audio.volume = Math.max(0, Math.min(1, level)); }
  async getVolume() { return this.audio.volume; }
  async setMuted(muted) { this.audio.muted = muted; }
  getCapabilities() { return { ...super.getCapabilities(), canSeek: true, canReportPosition: true, backgroundPlayback: true }; }
  async destroy() {
    this._unsubOutput?.();
    this._unsubOutput = null;
    this.request?.abort();
    this.id = null;
    this.track = null;
    this.audio.onended = this.audio.onplaying = this.audio.onwaiting = this.audio.onerror = null;
    this.audio.pause();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    this.audio.removeAttribute('src');
    this.audio.load();
  }
}
