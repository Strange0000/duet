import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getSyncedLyrics } from '../services/apiClient';
import './RoomLyrics.css';

export function dedupeRepeatedStanzas(lines) {
  const normalized = (line) => line.text.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  const unique = [];
  let index = 0;
  while (index < lines.length) {
    const maxLength = Math.min(8, Math.floor((lines.length - index) / 2));
    let repeatedLength = 0;
    for (let length = 2; length <= maxLength; length += 1) {
      const stanza = lines.slice(index, index + length);
      const repeats = stanza.every((line, offset) => normalized(line)
        && normalized(line) === normalized(lines[index + length + offset]));
      if (repeats) {
        repeatedLength = length;
        break;
      }
    }
    if (repeatedLength) {
      unique.push(...lines.slice(index, index + repeatedLength));
      const stanzaStart = index;
      index += repeatedLength;
      while (index + repeatedLength <= lines.length
        && lines.slice(stanzaStart, stanzaStart + repeatedLength).every((line, offset) =>
          normalized(line) === normalized(lines[index + offset]))) {
        index += repeatedLength;
      }
    } else {
      unique.push(lines[index]);
      index += 1;
    }
  }
  return unique;
}

const unavailable = 'Lyrics not available for this song';

export function parseLrc(lrc) {
  const offset = Number(lrc.match(/^\s*\[offset:([+-]?\d+)\]/im)?.[1] ?? 0);
  const timestamp = /\[(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?\]/g;
  const lines = lrc.split(/\r?\n/).flatMap((line) => {
    const content = line.trimStart();
    const leading = content.match(/^(?:\[\d{1,3}:[0-5]\d(?:\.\d{1,3})?\])+/)?.[0];
    if (!leading) return [];
    const text = content.slice(leading.length).trim();
    return Array.from(leading.matchAll(timestamp), ([, minutes, seconds, fraction = '']) => ({
      timeMs: (Number(minutes) * 60 + Number(seconds)) * 1000 + Number(fraction.padEnd(3, '0')) - offset,
      text,
    }));
  }).sort((first, second) => first.timeMs - second.timeMs);
  return dedupeRepeatedStanzas(lines);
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
    if (playback?.playbackState !== 'playing' || !getSyncedPositionMs) return;
    const update = () => setPositionMs(getSyncedPositionMs(playback));
    update();
    const timer = setInterval(update, 100);
    return () => clearInterval(timer);
  }, [playback, getSyncedPositionMs]);

  const lines = result?.signature === signature ? result.lines : [];
  const playing = playback?.playbackState === 'playing';
  const position = playing ? positionMs : (playback && getSyncedPositionMs ? getSyncedPositionMs(playback) : 0);
  const atStart = position <= 0 || (!playing && position < 1000);
  const index = activeLine(lines, position);
  const following = !atStart && index >= 0;
  useLayoutEffect(() => {
    const container = viewport.current;
    if (!container) return;
    const line = currentLine.current;
    if (!following || !line) {
      container.scrollTop = 0;
      return;
    }
    const centeredTop = line.offsetTop - Math.max(0, (container.clientHeight - line.offsetHeight) / 2);
    const target = Math.min(centeredTop, container.scrollHeight - container.clientHeight);
    // Align to a row boundary so centering the active line never slices an earlier line.
    let firstVisible = line;
    while (firstVisible && firstVisible.offsetTop > target) {
      firstVisible = firstVisible.previousElementSibling;
    }
    container.scrollTop = firstVisible?.offsetTop ?? 0;
  }, [following, index, result, signature, playback]);

  if (signature && result?.signature !== signature) return <p className="room-lyrics-status" role="status">Loading lyrics…</p>;
  if (!lines.some((line) => line.text)) return <p className="room-lyrics-status" role="status">{unavailable}</p>;

  return (
    <div ref={viewport} className="room-lyrics-scroll" data-started={following} aria-label="Synced lyrics" role="region" tabIndex={0}>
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
