import React, { useEffect, useState } from 'react';
import { ArrowRight, Headphones, Play, RotateCcw } from 'lucide-react';
import { coverArt } from '../utils/coverArt';
import { requestHistory } from '../services/historyClient';
import {
  mergeRecentRooms, mergeRecentSongs, readRecentRooms, readRecentSongs,
  relativeTime, roomsFromHistory, songsFromHistory,
} from '../utils/continueListening';
import './ImproveB.css';
import { isAndroidApp } from '../utils/androidApp';

function Cover({ src, icon }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <span className="continue-art-fallback" aria-hidden="true">{icon}</span>;
  }
  return <img src={coverArt(src, 160)} alt="" width="48" height="48" loading="lazy"
    onError={() => setFailed(true)} />;
}

// Continue listening on the home/lobby: fast rejoin for rooms this
// device was really in, and one-tap new rooms from songs it really
// played/added. No data -> honest empty state, never invented rooms.
export default function ContinueListening({ lastRoomCode, busy, historyEnabled = true, onJoinRoom, onPlaySong }) {
  const [localRooms] = useState(readRecentRooms);
  const [localSongs] = useState(readRecentSongs);
  const [sessions, setSessions] = useState(null);
  const [historyFailed, setHistoryFailed] = useState(false);

  useEffect(() => {
    if (!historyEnabled) { setSessions([]); return undefined; }
    const controller = new AbortController();
    requestHistory({ signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setSessions(value); })
      .catch(() => { if (!controller.signal.aborted) { setSessions([]); setHistoryFailed(true); } });
    return () => controller.abort();
  }, [historyEnabled]);

  const loading = sessions === null;
  const rooms = mergeRecentRooms({
    local: localRooms,
    history: roomsFromHistory(sessions ?? []),
    lastRoomCode,
  }).slice(0, isAndroidApp() ? 2 : 3);
  const songs = isAndroidApp() ? [] : mergeRecentSongs(localSongs, songsFromHistory(sessions ?? []), 6);
  const empty = !loading && rooms.length === 0 && songs.length === 0;

  return (
    <section className="continue-listening" aria-labelledby="continue-listening-title">
      <header>
        <div>
          <h2 id="continue-listening-title">Continue listening</h2>
          <p>Jump back into a recent room, or start again from a song you played.</p>
        </div>
        {isAndroidApp() && rooms.length > 0 && <a className="continue-see-all" href="/history">See all</a>}
      </header>

      {loading && rooms.length === 0 && songs.length === 0 && (
        <p className="continue-note" role="status">Loading your recent rooms and songs…</p>
      )}

      {empty && (
        <div className="continue-empty">
          <p>No recent rooms or songs on this device yet.</p>
          <p>Rooms you join and songs you play will show up here for a fast rejoin.</p>
          <a href="/studio/create">Create your first room <ArrowRight size={15} aria-hidden="true" /></a>
        </div>
      )}

      {rooms.length > 0 && (
        <div>
          <h3>Recent rooms</h3>
          <ul className="continue-rooms">
            {rooms.map((room) => (
              <li key={room.code}>
                <button type="button" className="continue-room" disabled={busy} aria-busy={busy}
                  aria-label={`Rejoin room ${room.name || room.code}`}
                  onClick={() => onJoinRoom(room.code)}>
                  <Cover src={room.coverImage} icon={<Headphones size={20} />} />
                  <span className="continue-copy">
                    <strong title={room.name || room.code}>{room.name || `Room ${room.code}`}</strong>
                    {room.trackTitle && <small>{room.trackTitle}{room.trackArtist ? ` · ${room.trackArtist}` : ''}</small>}
                    <small>
                      {room.code}
                      {room.at ? ` · ${relativeTime(room.at)}` : ''}
                      {room.people.length > 0 ? ` · With ${room.people.slice(0, 3).join(', ')}` : ''}
                    </small>
                  </span>
                  <span className="continue-action"><RotateCcw size={15} aria-hidden="true" /> Rejoin</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {songs.length > 0 && (
        <div>
          <h3>Recent songs</h3>
          <ul className="continue-songs">
            {songs.map((track, index) => (
              <li key={`${track.id || track.title}-${index}`}>
                <button type="button" className="continue-song" disabled={busy} aria-busy={busy}
                  aria-label={`Start a room with ${track.title}`}
                  onClick={() => onPlaySong(track)}>
                  <Cover src={track.coverImage || track.artwork} icon={<Play size={18} />} />
                  <span className="continue-copy">
                    <strong title={track.title}>{track.title}</strong>
                    <small>{track.artist || 'Unknown artist'}</small>
                  </span>
                  <span className="continue-action"><Play size={15} aria-hidden="true" /> Play</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {historyFailed && (rooms.length > 0 || songs.length > 0) && (
        <p className="continue-note" role="status">
          Listening history could not be loaded — showing what is saved on this device.
        </p>
      )}
    </section>
  );
}
