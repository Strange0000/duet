import RoomDialogHeading from './RoomDialogHeading';
import React, { useEffect, useRef, useState } from 'react';
import { Moon, MoreHorizontal } from 'lucide-react';
import { createPortal } from 'react-dom';

const OPTIONS = [
  [null, 'Off'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], ['end', 'End of queue'],
];

export default function SleepTimer({ timer, sleeping, onChange, onResume, onAddNote, detailsTarget }) {
  const dialog = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!timer?.deadline) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [timer?.deadline]);

  const remaining = Math.max(0, Math.ceil((timer?.deadline - now) / 60000));
  const details = <>
      {menuOpen && (
        <button type="button" className="room-button" onClick={() => {
          dialog.current.showModal();
        }}>
          <Moon size={16} aria-hidden="true" /> Sleep Timer
        </button>
      )}
      {menuOpen && onAddNote && <button type="button" className="room-button" onClick={onAddNote}>Add Note</button>}
      {timer && (
        <button type="button" className="room-button" title="Cancel sleep timer" onClick={() => onChange(null)}>
          <Moon size={16} aria-hidden="true" />
          {timer.option === 'end' ? 'Stops at end of queue' : remaining ? `Stops in ${remaining} min` : 'Fading out'}
        </button>
      )}
      {sleeping && <div className="room-sleep-status">
        <p role="status">Sleep timer stopped your music. The room is still playing for others.</p>
        <button type="button" className="room-button" onClick={onResume}>Resume on this device</button>
      </div>}
  </>;
  return (
    <div className="room-sleep-timer">
      <button type="button" className="room-button room-tool-icon" aria-label="Player menu" title="Player menu"
        aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
        <MoreHorizontal size={20} aria-hidden="true" />
      </button>
      {detailsTarget ? createPortal(<div className="room-sleep-details">{details}</div>, detailsTarget) : details}
      <dialog ref={dialog} className="room-sleep-dialog" aria-label="Sleep Timer" onClose={() => setMenuOpen(false)}>
        <RoomDialogHeading dialog={dialog}>Sleep Timer</RoomDialogHeading>
        <div className="room-sleep-options">
          {OPTIONS.map(([option, label]) => (
            <button key={label} type="button" className="room-button" aria-pressed={option === (timer?.option ?? null)}
              onClick={() => {
                if (sleeping && option === null) onResume();
                else onChange(option);
                dialog.current.close();
              }}>
              {label}
            </button>
          ))}
        </div>
        <form method="dialog"><button className="room-button">Done</button></form>
      </dialog>
    </div>
  );
}
