import React from 'react';
import { bestTogetherStreak, getListeningStats } from '../utils/localFeatures';

/** Local (this-device) listening stats + best together streak. */
export default function ListeningStats({ compact = false }) {
  const stats = getListeningStats();
  const streak = bestTogetherStreak();
  if (!stats.songsPlayed && !streak.totalDays) {
    return compact ? null : <p className="text-sm">Play a song together and your listening stats will show up here (saved on this device only).</p>;
  }
  const items = [
    ['Songs played', stats.songsPlayed],
    ['Minutes listened', stats.minutesListened],
    ['Top artist', stats.topArtist ?? '—'],
    ...(streak.totalDays ? [[streak.name ? `Streak with ${streak.name}` : 'Together streak',
      `${streak.streak} ${streak.streak === 1 ? 'day' : 'days'}`]] : []),
  ];
  return (
    <div className="room-listening-stats" aria-label="Your listening stats on this device">
      {items.map(([label, value]) => (
        <div key={label} className="room-listening-stat">
          <strong>{value}</strong>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}
