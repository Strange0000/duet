import { ErrorNotice } from './Errors';
import React, { useEffect, useState } from 'react';

export default function ChatSongRequest({ request, canAdd, guestControls, onAdd }) {
  const [expired, setExpired] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const expiresAt = request?.expiresAt;
  useEffect(() => {
    setExpired(false);
    if (!expiresAt) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);
  if (!request || expired || expiresAt <= Date.now()) return null;
  const { status, track, addedBy } = request;
  if (status === 'searching') return <p className="room-chat-request">Finding the song…</p>;
  if (status === 'missing') return <p className="room-chat-request">No match found</p>;
  return (
    <div className="room-chat-request">
      <strong>{track.title}</strong><p>{track.artist}</p>
      {status === 'ready' && <p>{guestControls ? 'Anyone in the room can add this song.' : 'Only the host or DJ can add this song.'}</p>}
      {status === 'added' ? <p>Added by {addedBy}</p> : canAdd && (
        <button type="button" className="room-button min-h-12" disabled={adding} onClick={async () => {
          setAdding(true);
          setError('');
          try {
            const result = await onAdd();
            if (!result?.ok) setError(result?.error || 'Could not add this request.');
          } finally {
            setAdding(false);
          }
        }}>Add to Queue</button>
      )}
      {error && <ErrorNotice>{error}</ErrorNotice>}
    </div>
  );
}
