import React from 'react';
import { X } from 'lucide-react';

export default function RoomDialogHeading({ children, dialog }) {
  return (
    <div className="room-dialog-heading">
      <h2>{children}</h2>
      <button type="button" className="room-button room-dialog-close" onClick={() => dialog.current?.close()}>
        <X size={16} aria-hidden="true" /> Close
      </button>
    </div>
  );
}
