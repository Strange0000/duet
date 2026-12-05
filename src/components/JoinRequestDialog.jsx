import React, { useEffect, useRef } from 'react';
import { ArrowLeft } from 'lucide-react';
import './LandingPage.css';

export default function JoinRequestDialog({ request, onBack }) {
  const dialogRef = useRef(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="home-join-dialog"
      aria-labelledby="join-request-heading"
      aria-describedby="join-request-status"
      onCancel={(event) => { event.preventDefault(); onBack(); }}
    >
      <h2 id="join-request-heading">{request.declined ? 'Request declined' : 'Request sent'}</h2>
      <p id="join-request-status" aria-live="polite">
        {request.declined
          ? 'The host declined your request.'
          : `Waiting for the host to let you into ${request.roomName || request.roomCode}.`}
      </p>
      <button type="button" className="home-primary" onClick={onBack} autoFocus><ArrowLeft size={17} aria-hidden="true" /> Back</button>
    </dialog>
  );
}
