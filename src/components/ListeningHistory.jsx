import { ListenerDot } from './ListenerProfile';
import AccountProfile from './AccountProfile';
import RoomSwitch from './RoomSwitch';
import React, { useEffect, useState } from 'react';
import { searchMusicBackend } from '../services/apiClient';
import { groupHistory, requestHistory } from '../services/historyClient';
import { getHomeTheme } from '../utils/appearance';

const REPLAY_TRACK_LIMIT = 50;

export default function ListeningHistory({ onBack, onReplay, view = 'history', appearance = getHomeTheme(), glass, onGlassChange }) {
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [songQuery, setSongQuery] = useState('');
  const [matches, setMatches] = useState(null);

  useEffect(() => {
    if (!songQuery) return;
    const controller = new AbortController();
    searchMusicBackend(songQuery, controller.signal).then(({ items }) => {
      if (!controller.signal.aborted) setMatches(items.filter(({ youtubeId }) => youtubeId));
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [songQuery]);

  async function replay(tracks, replaySessionId) {
    setBusy(true);
    try { await onReplay(tracks, replaySessionId); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (view !== 'history') return;
    const controller = new AbortController();
    requestHistory({ signal: controller.signal }).then(setSessions).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [view]);

  async function clear() {
    setBusy(true);
    setError('');
    try {
      await requestHistory({ method: 'DELETE' });
      setSessions([]);
      setConfirmClear(false);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="duet-library" data-theme={appearance}>
      <div className="duet-library-inner space-y-6">
        <button className="min-h-12 rounded-xl px-3 text-green-800" onClick={onBack}>Back to lobby</button>
        <h1 className="text-3xl font-bold">{{ profile: 'Profile', settings: 'Settings', history: 'Listening history' }[view]}</h1>
        {view === 'settings' && <section className="space-y-3" aria-labelledby="studio-settings-appearance">
          <h2 className="text-xl font-bold" id="studio-settings-appearance">Appearance</h2>
          <RoomSwitch className="studio-settings-switch" checked={glass} onChange={onGlassChange}>Glass mode</RoomSwitch>
        </section>}
        {view === 'history' && <p className="text-zinc-600">Your guest history is available on this device.</p>}
        {error && <p role="alert">{error}</p>}
        {view === 'profile' ? <AccountProfile /> : songQuery ? (
          <section className="space-y-3">
            <button className="min-h-12 text-green-800" onClick={() => setSongQuery('')}>Back to sessions</button>
            <h2 className="font-bold">Search results for {songQuery}</h2>
            {matches === null ? !error && <p role="status">Searching…</p> : matches.length ? (
              <ul>{matches.map((match) => (
                <li key={match.id}>
                  <button className="min-h-12 text-left text-green-800" disabled={busy} onClick={() => replay([match])}>
                    Add {match.title} · {match.artist}
                  </button>
                </li>
              ))}</ul>
            ) : <p>No playable matches found.</p>}
          </section>
        ) : view === 'settings' ? (
          <section className="space-y-3">
            <h2 className="text-xl font-bold">Listening data</h2>
            <a href="/history" className="flex min-h-12 items-center text-green-800">Listening history</a>
            <a href="/recap" className="flex min-h-12 items-center text-green-800">Recap</a>
            {confirmClear && <p>Clear listening history for this device?</p>}
            {confirmClear && <button className="min-h-12 px-4" onClick={() => setConfirmClear(false)}>Cancel</button>}
            <button data-tone="danger" disabled={busy} aria-busy={busy}
              onClick={confirmClear ? clear : () => setConfirmClear(true)}>
              {busy ? 'Clearing…' : confirmClear ? 'Clear now' : 'Clear History'}
            </button>
            {sessions?.length === 0 && <p role="status">History cleared.</p>}
          </section>
        ) : sessions ? (
          sessions.length ? Object.entries(groupHistory(sessions)).map(([label, entries]) => entries.length > 0 && (
            <section className="space-y-4" key={label}>
              <h2 className="text-xl font-bold">{label}</h2>
              {entries.map((session) => (
                <article key={session.id} className="space-y-3 rounded-2xl border border-zinc-200 p-4">
                  <h3 className="font-bold">{session.roomName}</h3>
                  <p className="text-sm text-zinc-600">{new Date(session.startedAt).toLocaleDateString()} · {session.memberNames.map((name, index) => (
                    <React.Fragment key={name}>{index > 0 && ', '}<ListenerDot color={session.memberColors?.[name]} />{name}</React.Fragment>
                  ))}</p>
                  <ul>{session.plays.map((play) => (
                    <li key={play.id}>
                      <button className="min-h-12 text-left text-green-800" onClick={() => {
                        setMatches(null);
                        setError('');
                        setSongQuery(`${play.title} ${play.artist}`);
                      }}>
                        {play.title} · {play.artist}
                      </button>
                    </li>
                  ))}</ul>
                  <button className="min-h-12 rounded-xl bg-green-700 px-4 text-white" disabled={busy}
                    onClick={() => replay(session.plays.slice(0, REPLAY_TRACK_LIMIT).map((play) => play.track), session.id)}>
                    {session.plays.length > REPLAY_TRACK_LIMIT
                      ? `Replay first ${REPLAY_TRACK_LIMIT} of ${session.plays.length} songs`
                      : `Replay — ${session.plays.length} ${session.plays.length === 1 ? 'song' : 'songs'}, ${Math.max(1, Math.round(session.plays.reduce((seconds, play) => seconds + (play.secondsListened || 0), 0) / 60))} min`}
                  </button>
                </article>
              ))}
            </section>
          )) : <p>No listening history yet.</p>
        ) : !error && <p role="status">Loading history…</p>}
      </div>
    </main>
  );
}
