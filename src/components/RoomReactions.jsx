import { ListenerDot } from './ListenerProfile';
import React from 'react';
import { createPortal } from 'react-dom';
import './RoomReactions.css';

const REACTIONS = [
  { label: 'Heart', emoji: '❤️' },
  { label: 'Fire', emoji: '🔥' },
  { label: 'Wow', emoji: '😮' },
  { label: 'Clap', emoji: '👏' },
];

export function RoomReactionBar({ disabled, onReaction, lastReceivedReaction, senderName, senderColor, detailsTarget }) {
  const status = <div className="room-reaction-status" role="status">
        {lastReceivedReaction && (
          <span
            key={lastReceivedReaction.id}
            className="room-last-reaction"
            style={{ '--reaction-duration': `${lastReceivedReaction.durationMs}ms` }}
          >
            {lastReceivedReaction.emoji} <ListenerDot color={senderColor} />{senderName}
          </span>
        )}
      </div>;
  return (
    <div className="room-reactions" role="group" aria-label="Reactions">
      {detailsTarget ? createPortal(status, detailsTarget) : status}
      {REACTIONS.map(({ label, emoji }) => (
        <button key={label} type="button" className="room-tool-icon" aria-label={label} title={label}
          disabled={disabled} onClick={() => onReaction(emoji)}>
          <span aria-hidden="true">{emoji}</span>
        </button>
      ))}
    </div>
  );
}

export function RoomReactionFloats({ reactions }) {
  if (!reactions.length) return null;
  return (
    <div className="room-reaction-layer" aria-hidden="true">
      {reactions.map(({ id, emoji, durationMs }) => (
        <span
          key={id}
          className="room-reaction-float"
          style={{
            insetInlineEnd: `${12 + (id.charCodeAt(id.length - 1) % 3) * 23}%`,
            '--reaction-duration': durationMs ? `${durationMs}ms` : undefined,
          }}
        >
          {emoji}
        </span>
      ))}
    </div>
  );
}
