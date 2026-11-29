import { ListenerDot } from './ListenerProfile';
import React from 'react';
import './RoomReactions.css';

const REACTIONS = [
  { label: 'Heart', emoji: '❤️' },
  { label: 'Fire', emoji: '🔥' },
  { label: 'Wow', emoji: '😮' },
  { label: 'Clap', emoji: '👏' },
];

export function RoomReactionBar({ disabled, onReaction, lastReceivedReaction, senderName, senderColor }) {
  return (
    <div className="room-reactions" role="group" aria-label="Reactions">
      <div className="room-reaction-status" role="status">
        {lastReceivedReaction && (
          <span
            key={lastReceivedReaction.id}
            className="room-last-reaction"
            style={{ '--reaction-duration': `${lastReceivedReaction.durationMs}ms` }}
          >
            {lastReceivedReaction.emoji} <ListenerDot color={senderColor} />{senderName}
          </span>
        )}
      </div>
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
