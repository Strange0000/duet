import RoomDialogHeading from './RoomDialogHeading';
import { ListenerDot } from './ListenerProfile';
import React, { useEffect, useRef, useState } from 'react';
import { formatTime } from '../data/mockTracks';
import { getSocket } from '../services/socketClient';

import { API_URL } from '../services/apiClient';

export async function noteRequest(session, version, path = '', { method = 'GET', data, signal } = {}) {
  if (!session?.roomCode || !session?.sessionToken) throw new Error('Join the room before using song notes.');
  if (!version) throw new Error('Play a song first — notes belong to the current track.');
  const response = await fetch(`${API_URL}/api/rooms/${session.roomCode}/notes${path}?version=${version}`, {
    method, signal,
    headers: { Authorization: `Bearer ${session.sessionToken}`, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (response.status === 204) return {};
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export function useSongNotes(session, version) {
  const [saved, setSaved] = useState(null);
  const roomCode = session?.roomCode;
  const token = session?.sessionToken;
  useEffect(() => {
    if (!roomCode || !token || !version) return;
    const socket = getSocket();
    let request;
    const refresh = (update) => {
      if (update && (update.roomId !== roomCode || update.trackVersion !== version)) return;
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      noteRequest({ roomCode, sessionToken: token }, version, '', { signal })
        .then(({ notes }) => { if (!signal.aborted) setSaved({ roomCode, version, notes }); }).catch(() => {});
    };
    refresh();
    socket.on('notes:updated', refresh);
    return () => {
      request?.abort();
      socket.off('notes:updated', refresh);
    };
  }, [roomCode, token, version]);
  return saved && saved.roomCode === roomCode && saved.version === version ? saved.notes : [];
}

export function notesAtPosition(notes, positionMs) {
  const second = Math.floor(positionMs / 1000);
  return notes.filter((note) => note.second === second);
}

export function SongNotePopups({ notes, playback, getPosition, maySeek, onSeek }) {
  const [visible, setVisible] = useState([]);
  const version = playback?.trackVersion;
  useEffect(() => {
    setVisible([]);
  }, [version]);
  useEffect(() => {
    if (!notes.length || !getPosition || playback?.playbackState !== 'playing') return;
    let lastSecond = null;
    const refresh = () => {
      const position = getPosition(playback);
      const second = Math.floor(position / 1000);
      if (second === lastSecond) return;
      lastSecond = second;
      const found = notesAtPosition(notes, position);
      if (!found.length) return;
      setVisible((current) => [
        ...current.filter(({ note }) => !found.some(({ id }) => id === note.id)),
        ...found.map((note) => ({ note, expiresAt: Date.now() + 6000 })),
      ].slice(-3));
    };
    refresh();
    const timer = setInterval(refresh, 100);
    return () => clearInterval(timer);
  }, [notes, playback?.trackVersion, playback?.playbackState, playback?.anchorServerTimeMs, getPosition]);
  useEffect(() => {
    if (!visible.length) return;
    const expiry = Math.min(...visible.map(({ expiresAt }) => expiresAt));
    const timer = setTimeout(() => setVisible((items) => items.filter(({ expiresAt }) => expiresAt > Date.now())),
      Math.max(1, expiry - Date.now()));
    return () => clearTimeout(timer);
  }, [visible]);
  if (!visible.length) return null;
  return <div className="room-note-popups" aria-live="polite">{visible.map(({ note }) => (
    maySeek ? <button type="button" className="room-note-popup min-h-12" key={note.id} onClick={() => onSeek(note.second)}>
      <NoteText note={note} />
    </button> : <p className="room-note-popup" key={note.id}><NoteText note={note} /></p>
  ))}</div>;
}

function NoteText({ note }) {
  return <>
    <ListenerDot color={note.authorColor} />
    <strong>{note.authorName} at {formatTime(note.second)}</strong> · {note.text}
  </>;
}

export function SongNoteList({ notes, session, isHost, version }) {
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  if (!notes.length) return null;
  return <section className="mt-4">
    <h3 className="font-bold">Song notes</h3>
    {error && <p role="alert">{error}</p>}
    <ul>{notes.map((note) => (
      <li className="py-2" key={note.id}>
        <NoteText note={note} />
        {(isHost || note.authorId === session?.participantId) && (confirmDeleteId === note.id ? <>
          <span>Delete this note?</span>
          <button type="button" className="room-button min-h-12" onClick={() => setConfirmDeleteId(null)}>Cancel</button>
          <button type="button" className="room-button min-h-12" data-tone="danger"
            onClick={() => {
              setConfirmDeleteId(null);
              noteRequest(session, version, `/${encodeURIComponent(note.id)}`, { method: 'DELETE' }).catch((e) => setError(e.message));
            }}>
            Confirm delete
          </button>
        </> : <button type="button" className="room-button min-h-12" data-tone="danger"
          onClick={() => setConfirmDeleteId(note.id)}>
          Delete note
        </button>)}
      </li>
    ))}</ul>
  </section>;
}

export function SongNoteForm({ dialog, session, version, second }) {
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  return <dialog ref={dialog} className="room-sleep-dialog" aria-label="Add Note" onClose={() => setFeedback('')}>
    <RoomDialogHeading dialog={dialog}>Add Note at {formatTime(second)}</RoomDialogHeading>
    <form className="space-y-3" onSubmit={async (event) => {
      event.preventDefault();
      if (!version) { setFeedback('Play a song first — notes belong to the current track.'); return; }
      const form = event.currentTarget;
      const text = new FormData(form).get('note');
      setBusy(true);
      try {
        await noteRequest(session, version, '', { method: 'POST', data: { text, second } });
        form.reset();
        dialog.current.close();
      } catch (failure) { setFeedback(failure.message); }
      finally { setBusy(false); }
    }}>
      <label className="block">Your note<textarea className="block w-full rounded-lg border border-green-200 p-2" name="note" maxLength={240} required /></label>
      {feedback && <p role="alert">{feedback}</p>}
      {!version && <p role="status">No track is playing yet, so there is nothing to attach a note to.</p>}
      <button type="submit" className="room-button min-h-12" data-tone="primary" disabled={busy || !version} aria-busy={busy}>{busy ? 'Saving…' : 'Save note'}</button>
    </form>
    <form method="dialog"><button className="room-button min-h-12">Cancel</button></form>
  </dialog>;
}

export function SongNoteComposer({ session, version, getSecond }) {
  const dialog = useRef(null);
  const [second, setSecond] = useState(0);
  if (!session) return null;
  if (!version) return <p role="status">Play a song to add a note at this moment.</p>;
  return <>
    <button type="button" className="room-button min-h-12" onClick={() => {
      setSecond(Math.max(0, getSecond?.() || 0));
      dialog.current?.showModal?.();
    }}>Add note at this moment</button>
    <SongNoteForm dialog={dialog} session={session} version={version} second={second} />
  </>;
}
