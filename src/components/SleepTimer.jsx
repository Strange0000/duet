import RoomDialogHeading from './RoomDialogHeading';
import React, { useEffect, useRef, useState } from 'react';
import { MoonStar } from 'lucide-react';
import { createPortal } from 'react-dom';

const OPTIONS = [
  [null, 'Off'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], ['end', 'End of queue'],
];

export default function SleepTimer({ timer, sleeping, onChange, onResume, detailsTarget }) {
  const dialog = useRef(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!timer?.deadline) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [timer?.deadline]);

  const remaining = Math.max(0, Math.ceil((timer?.deadline - now) / 60000));
  const details = <>
      {sleeping && <div className="room-sleep-status">
        <p role="status">Sleep timer stopped your music. The room is still playing for others.</p>
        <button type="button" className="room-button" onClick={onResume}>Resume on this device</button>
      </div>}
  </>;
  return (
    <div className="room-sleep-timer">
      <button type="button" className="room-button room-tool-icon" aria-label="Sleep Timer" title="Sleep Timer"
        aria-haspopup="dialog" onClick={() => dialog.current.showModal()}>
        <MoonStar size={19} aria-hidden="true" />
      </button>
      {detailsTarget ? createPortal(<div className="room-sleep-details">{details}</div>, detailsTarget) : details}
      <dialog ref={dialog} className="room-sleep-dialog room-timer-panel" aria-label="Sleep Timer">
        <RoomDialogHeading dialog={dialog}><MoonStar size={22} aria-hidden="true" /> Sleep timer</RoomDialogHeading>
        <p className="room-timer-description">Choose when music stops on this device.</p>
        {timer && <p role="status">{timer.option === 'end' ? 'Stops at end of queue' : remaining ? `Stops in ${remaining} min` : 'Fading out'}</p>}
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
