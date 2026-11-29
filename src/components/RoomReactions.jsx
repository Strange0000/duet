import React from 'react';
import './RoomReactions.css';

const REACTIONS = [
  { label: 'Heart', emoji: '❤️' },
  { label: 'Fire', emoji: '🔥' },
  { label: 'Wow', emoji: '😮' },
  { label: 'Clap', emoji: '👏' },
];

export function RoomReactionBar({ disabled, onReaction }) {
  return (
    <div className="room-reactions" role="group" aria-label="Reactions">
      {REACTIONS.map(({ label, emoji }) => (
        <button key={label} type="button" disabled={disabled} onClick={() => onReaction(emoji)}>
          <span aria-hidden="true">{emoji}</span>
          {label}
        </button>
      ))}
    </div>
  );
}

export function RoomReactionFloats({ reactions }) {
  if (!reactions.length) return null;
  return (
    <div className="room-reaction-layer" aria-hidden="true">
      {reactions.map(({ id, emoji }) => (
        <span key={id} className="room-reaction-float" style={{ insetInlineEnd: `${12 + (id.charCodeAt(id.length - 1) % 3) * 23}%` }}>
          {emoji}
        </span>
      ))}
    </div>
  );
}
