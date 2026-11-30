import React, { useEffect, useRef, useState } from 'react';
import { getSyncedLyrics } from '../services/apiClient';
import './RoomLyrics.css';

const unavailable = 'Lyrics not available for this song';

function parseLrc(lrc) {
  const offset = Number(lrc.match(/^\s*\[offset:([+-]?\d+)\]/im)?.[1] ?? 0);
  const timestamp = /\[(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?\]/g;
  return lrc.split(/\r?\n/).flatMap((line) => {
    const content = line.trimStart();
    const leading = content.match(/^(?:\[\d{1,3}:[0-5]\d(?:\.\d{1,3})?\])+/)?.[0];
    if (!leading) return [];
    const text = content.slice(leading.length).trim();
    return Array.from(leading.matchAll(timestamp), ([, minutes, seconds, fraction = '']) => ({
      timeMs: (Number(minutes) * 60 + Number(seconds)) * 1000 + Number(fraction.padEnd(3, '0')) - offset,
      text,
    }));
  }).sort((first, second) => first.timeMs - second.timeMs);
}

function activeLine(lines, positionMs) {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle].timeMs <= positionMs) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

export default function RoomLyrics({ track, duration, playback, getSyncedPositionMs }) {
  const title = track?.title;
  const artist = track?.artist;
  const seconds = Math.round(duration);
  const signature = title && artist && seconds >= 1 && seconds <= 3600
    ? JSON.stringify([title, artist, seconds])
    : null;
  const [result, setResult] = useState(null);
  const [positionMs, setPositionMs] = useState(0);
  const viewport = useRef(null);
  const currentLine = useRef(null);

  useEffect(() => {
    if (!signature) return;
    const controller = new AbortController();
    getSyncedLyrics({ title, artist, duration: seconds }, controller.signal)
      .then((lrc) => {
        if (!controller.signal.aborted) setResult({ signature, lines: lrc ? parseLrc(lrc) : [] });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ signature, lines: [] });
      });
    return () => controller.abort();
  }, [signature, title, artist, seconds]);

  useEffect(() => {
    if (!playback || !getSyncedPositionMs) return;
    const update = () => setPositionMs(getSyncedPositionMs(playback));
    update();
    if (playback.playbackState !== 'playing') return;
    const timer = setInterval(update, 100);
    return () => clearInterval(timer);
  }, [playback, getSyncedPositionMs]);

  const lines = result?.signature === signature ? result.lines : [];
  const index = activeLine(lines, positionMs);
  useEffect(() => {
    const container = viewport.current;
    if (!container) return;
    const line = currentLine.current;
    const top = line ? line.offsetTop - (container.clientHeight - line.offsetHeight) / 2 : 0;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    container.scrollTo?.({ top, behavior: reduceMotion ? 'instant' : 'smooth' });
  }, [index, result]);

  if (signature && result?.signature !== signature) return <p className="room-lyrics-status" role="status">Loading lyrics…</p>;
  if (!lines.some((line) => line.text)) return <p className="room-lyrics-status" role="status">{unavailable}</p>;

  return (
    <div ref={viewport} className="room-lyrics-scroll" data-started={index >= 0} aria-label="Synced lyrics" role="region" tabIndex={0}>
      <ol className="room-lyrics-lines">
        {lines.map(({ timeMs, text }, lineIndex) => (
          <li
            key={`${timeMs}:${lineIndex}`}
            ref={index === lineIndex ? currentLine : null}
            aria-current={index === lineIndex && text ? 'true' : undefined}
            data-past={lineIndex < index || undefined}
            aria-hidden={!text || undefined}
          >
            {text || '\u00a0'}
          </li>
        ))}
      </ol>
    </div>
  );
}
