import { useFeature } from '../services/features';
import React, { useEffect, useState } from 'react';
import { LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import { getLiveRooms } from '../services/apiClient';

export default function LiveRooms({ onJoin, roomLoading }) {
  const directoryEnabled = useFeature('live');
  const [rooms, setRooms] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!directoryEnabled) return;
    if (!directoryEnabled) return;
    let request;
    const refresh = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const live = await getLiveRooms(controller.signal);
        if (controller.signal.aborted) return;
        setRooms(live);
        setUnavailable(false);
      } catch {
        if (!controller.signal.aborted) setUnavailable(true);
      }
    };
    void refresh();
    const timer = setInterval(refresh, 15000);
    return () => { clearInterval(timer); request?.abort(); };
  }, [retry, directoryEnabled]);

  if (!directoryEnabled) return <section className="home-shell"><p>The live room directory is currently disabled.</p></section>;

  return (
    <section className="home-shell home-live" id="live-rooms" aria-labelledby="live-rooms-title">
      <h2 id="live-rooms-title">Live now</h2>
      {unavailable ? (
        <div className="home-live-status"><p role="status">Couldn’t load live rooms.</p><button type="button" className="home-link" onClick={() => setRetry((version) => version + 1)}>Try again</button></div>
      ) : rooms?.length ? (
        <ul>
          {rooms.map((room) => (
            <li key={room.roomCode}>
              <div><strong>{room.roomName || room.roomCode}</strong><p>{room.track ? `${room.track.title} · ${room.track.artist}` : 'No track selected'}</p></div>
              <span className="live-access">{room.requireApproval ? <LockKeyhole size={16} aria-hidden="true" /> : <LockKeyholeOpen size={16} aria-hidden="true" />}{room.requireApproval ? 'Host approval' : 'Open'}</span>
              <span>{room.listenerCount} listening</span>
              <button type="button" className="home-primary" disabled={roomLoading || room.full} onClick={() => onJoin(room.roomCode)}>
                {room.full ? 'Full' : room.requireApproval ? 'Request to join' : 'Join'}
              </button>
            </li>
          ))}
        </ul>
      ) : rooms ? (
        <div className="studio-live-empty">
          <p role="status">No rooms are live right now.</p>
          <a className="studio-app-button" href="/studio/create">Create a room</a>
        </div>
      ) : <p role="status">Looking for live rooms…</p>}
    </section>
  );
}
