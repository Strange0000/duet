import React, { useEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { uploadRoomAudio } from '../services/roomAudio';

export default function RoomUpload({ session, onAdd }) {
  const fileInput = useRef(null);
  const request = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => request.current?.abort(), [session.roomCode]);

  async function select(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || busy) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const track = await uploadRoomAudio(session, file, controller.signal);
      if (!controller.signal.aborted) await onAdd(track);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <details className="room-upload">
    <summary><Upload size={16} aria-hidden="true" /> Upload an MP3</summary>
    <p>Share only music you have permission to share. Up to 10 MB per file, three per room. Files are temporary and expire when the room closes or the server restarts.</p>
    <input hidden ref={fileInput} type="file" accept=".mp3,audio/mpeg" onChange={select} />
    <button className="room-button" type="button" disabled={busy} onClick={() => fileInput.current.click()}>
      {busy ? 'Uploading…' : 'Choose file and add to queue'}
    </button>
    {error && <p role="alert">{error}</p>}
  </details>;
}
