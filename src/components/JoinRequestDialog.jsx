import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import './LandingPage.css';

export default function JoinRequestDialog({ request, onBack, onRetry }) {
  const dialogRef = useRef(null);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }, []);

  useEffect(() => {
    setTimedOut(false);
    if (request.ended || request.interrupted || request.declined) return;
    const timer = setTimeout(() => setTimedOut(true), 60000);
    return () => clearTimeout(timer);
  }, [request.requestId, request.ended, request.interrupted, request.declined]);

  const title = request.ended ? (request.error ? 'Couldn’t join' : 'Room closed')
    : request.interrupted ? 'Connection lost' : request.declined ? 'Request declined' : 'Request sent';
  const status = request.ended ? request.error || 'This room closed before you could join.'
    : request.interrupted ? 'Your request was interrupted. Check your connection and send it again.'
    : request.declined ? 'The host declined your request.'
    : timedOut ? 'The host hasn’t responded yet — they may be away or offline. You can keep waiting or go back.'
    : `Waiting for the host to let you into ${request.roomName || request.roomCode}.`;
  return (
    <dialog
      ref={dialogRef}
      className="home-join-dialog"
      aria-labelledby="join-request-heading"
      aria-describedby="join-request-status"
      onCancel={(event) => { event.preventDefault(); onBack(); }}
    >
      <h2 id="join-request-heading">{title}</h2>
      <p id="join-request-status" aria-live="polite">
        {status}
      </p>
      {request.interrupted && !request.ended && <button type="button" className="home-primary" onClick={onRetry}>Send again</button>}
      <button type="button" className="home-primary" onClick={onBack} autoFocus><ArrowLeft size={17} aria-hidden="true" /> Back</button>
    </dialog>
  );
}
