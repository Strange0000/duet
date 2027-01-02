import { pollSignal, visiblePoll } from '../services/visiblePoll';
import { useFeature } from '../services/features';
import React, { useEffect, useState } from 'react';
import { Headphones, LockKeyhole, LockKeyholeOpen, Plus, Radio, Users } from 'lucide-react';
import { getLiveRooms } from '../services/apiClient';

export default function LiveRooms({ onJoin, roomLoading }) {
  const directoryEnabled = useFeature('live');
  const [rooms, setRooms] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const [retry, setRetry] = useState(0);
  const [joiningCode, setJoiningCode] = useState(null);

  useEffect(() => { if (!roomLoading) setJoiningCode(null); }, [roomLoading]);

  useEffect(() => {
    if (!directoryEnabled) return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const live = await getLiveRooms(pollSignal(controller.signal));
        if (controller.signal.aborted) return;
        setRooms(live);
        setUnavailable(false);
      } catch {
        if (!controller.signal.aborted) setUnavailable(true);
      }
    };
    const stop = visiblePoll(refresh, 15000);
    return () => { stop(); controller.abort(); };
  }, [retry, directoryEnabled]);

  if (!directoryEnabled) return <section className="home-shell"><p>The live room directory is currently disabled.</p></section>;

  return (
    <section className="home-shell home-live live-rooms-redesigned" id="live-rooms" aria-labelledby="live-rooms-title">
      <header className="live-rooms-head">
        <div>
          <span className="trending-live-pill" data-live={Boolean(rooms?.length)}>
            <i aria-hidden="true" />
            {rooms?.length ? `${rooms.length} live now` : 'Live directory'}
          </span>
          <h2 id="live-rooms-title">Live now</h2>
        </div>
        <a className="studio-app-button" data-variant="primary" href="/studio/create">
          <Plus size={16} aria-hidden="true" /> Create a room
        </a>
      </header>
      {unavailable && rooms?.length ? (
        <div className="home-live-status"><p role="status">Couldn’t refresh live rooms — showing the last loaded list, which may be out of date.</p><button type="button" className="home-link" onClick={() => setRetry((version) => version + 1)}>Try again</button></div>
      ) : null}
      {unavailable && !rooms?.length ? (
        <div className="home-live-status"><p role="status">Couldn’t load live rooms.</p><button type="button" className="home-link" onClick={() => setRetry((version) => version + 1)}>Try again</button></div>
      ) : rooms?.length ? (
        <ul className="live-rooms-grid">
          {rooms.map((room) => (
            <li key={room.roomCode} className="live-room-card">
              <div className="live-room-card-top">
                <span className="live-access">{room.requireApproval ? <LockKeyhole size={14} aria-hidden="true" /> : <LockKeyholeOpen size={14} aria-hidden="true" />}{room.requireApproval ? 'Host approval' : 'Open'}</span>
                <span className="live-count"><Users size={14} aria-hidden="true" />{room.listenerCount} listening</span>
              </div>
              <div className="live-room-card-body">
                {room.track?.coverImage && <img className="live-room-cover" src={room.track.coverImage} alt="" width="52" height="52" loading="lazy" onError={(e) => { e.currentTarget.hidden = true; }} />}
                <div className="live-room-meta">
                  <strong>{room.roomName || room.roomCode}</strong>
                  <p><Headphones size={13} aria-hidden="true" />{room.track ? `${room.track.title} · ${room.track.artist}` : 'Waiting for first track'}</p>
                  <p className="live-room-info">
                    {room.hostName ? `Host ${room.hostName} · ` : ''}
                    {room.track ? (room.playing ? 'Playing now' : 'Paused') : 'Not started'}
                    {room.queueCount ? ` · ${room.queueCount} in queue` : ''}
                    {room.karaoke ? ' · Karaoke on' : ''}
                  </p>
                  <p className="live-room-info">
                    {room.spotsLeft != null ? (room.full ? 'No spots left' : `${room.spotsLeft} of ${room.maxParticipants || 6} spots left`) : ''}
                    {room.theme ? ` · ${room.theme} theme` : ''}
                    {room.startedAtMs ? ` · started ${new Date(room.startedAtMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}
                    {` · Code ${room.roomCode}`}
                  </p>
                </div>
              </div>
              <button type="button" className="home-primary live-join-btn" disabled={roomLoading || room.full || joiningCode === room.roomCode}
                aria-busy={joiningCode === room.roomCode}
                onClick={() => { setJoiningCode(room.roomCode); onJoin(room.roomCode); }}>
                {joiningCode === room.roomCode ? 'Joining…' : room.full ? 'Room full' : room.requireApproval ? 'Request to join' : 'Join room'}
              </button>
            </li>
          ))}
        </ul>
      ) : rooms ? (
        <div className="studio-live-empty">
          <span className="live-empty-icon" aria-hidden="true"><Radio size={26} /></span>
          <h3>No rooms live yet</h3>
          <p role="status">No rooms live yet — start one with Create a room above.</p>
        </div>
      ) : <p role="status">Looking for live rooms…</p>}
    </section>
  );
}
