import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getSyncedLyrics } from '../services/apiClient';
import { ROMANISE_KEY, hasRomanisableScript, readPref, romaniseLyrics, writePref } from '../utils/localFeatures';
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

// 1.0.33 root-cause fix (empty lyrics while playing): exact duration was
// part of the lyrics identity. Track duration (253s) is later replaced by
// server/YouTube duration (257s), which discarded good lines and forced a
// refetch; a null/failed refetch (or a tab round-trip remount, since the
// room activity pane is keyed by tab) then rendered empty. Identity is now
// title+artist only, good lines are cached for the session and are never
// replaced by an empty/failed refetch. Duration is only a fetch hint.
const lyricsCache = new Map();
export function lyricsCacheKey(title, artist) {
  return JSON.stringify([String(title || '').trim().toLowerCase(), String(artist || '').trim().toLowerCase()]);
}
export function cachedLyrics(title, artist) {
  return lyricsCache.get(lyricsCacheKey(title, artist)) || null;
}
export function clearLyricsCache() { lyricsCache.clear(); }
export function rememberLyrics(title, artist, lines) {
  if (lines?.some((line) => line.text)) lyricsCache.set(lyricsCacheKey(title, artist), lines);
  return lines;
}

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
  const signature = !track?.uploadId && !track?.localFixtureId && title && artist
    ? lyricsCacheKey(title, artist)
    : null;
  const [result, setResult] = useState(() => {
    const cached = signature ? cachedLyrics(title, artist) : null;
    return cached ? { signature, lines: cached } : null;
  });
  const [romanise, setRomanise] = useState(() => readPref(ROMANISE_KEY, false));
  const [playingLine, setPlayingLine] = useState(null);
  const viewport = useRef(null);
  const currentLine = useRef(null);
  // Manual scroll pauses following only temporarily (auto-resume after 4s),
  // same behaviour as karaoke; clicking/scrolling must not kill it.
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);
  const programmaticScrollRef = useRef(false);
  const resumeTimerRef = useRef(null);
  const pauseAutoScrollTemporarily = () => {
    setAutoScrollPaused(true);
    window.clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = window.setTimeout(() => setAutoScrollPaused(false), 4000);
  };
  const resumeAutoScrollNow = () => {
    window.clearTimeout(resumeTimerRef.current);
    setAutoScrollPaused(false);
  };
  useEffect(() => () => window.clearTimeout(resumeTimerRef.current), []);

  useEffect(() => {
    if (!signature) return;
    const cached = cachedLyrics(title, artist);
    if (cached) { setResult({ signature, lines: cached }); return; }
    if (seconds < 1 || seconds > 3600) return;
    const controller = new AbortController();
    getSyncedLyrics({ title, artist, duration: seconds }, controller.signal)
      .then((lrc) => {
        if (controller.signal.aborted) return;
        const lines = lrc ? parseLrc(lrc) : [];
        // Never let an empty refetch erase lines we already have.
        const keep = lines.some((line) => line.text) ? rememberLyrics(title, artist, lines) : cachedLyrics(title, artist);
        setResult({ signature, lines: keep || [] });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setResult({ signature, lines: cachedLyrics(title, artist) || [] });
        }
      });
    return () => controller.abort();
  }, [signature, title, artist, seconds]);

  const lines = result?.signature === signature ? result.lines : cachedLyrics(title, artist);
  const playing = playback?.playbackState === 'playing';
  useLayoutEffect(() => {
    if (!playing || !lines?.length || !getSyncedPositionMs) return;
    let timer;
    function update() {
      const position = getSyncedPositionMs(playback);
      // Keep the 100 ms sync resolution without rebuilding the list on every tick.
      setPlayingLine(position <= 0 ? null : activeLine(lines, position));
    }
    function resume() {
      clearInterval(timer);
      if (document.hidden) return;
      update();
      timer = setInterval(update, 100);
    }
    resume();
    document.addEventListener('visibilitychange', resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [playing, playback, getSyncedPositionMs, lines]);

  const position = !playing && playback && getSyncedPositionMs ? getSyncedPositionMs(playback) : 0;
  const index = playing && playingLine !== null ? playingLine : activeLine(lines ?? [], position);
  const following = index >= 0 && (playing ? playingLine !== null : position >= 1000);
  useLayoutEffect(() => {
    const container = viewport.current;
    if (!container || autoScrollPaused) return;
    const line = currentLine.current;
    programmaticScrollRef.current = true;
    if (!following || !line) {
      container.scrollTop = 0;
      requestAnimationFrame(() => { programmaticScrollRef.current = false; });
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
    requestAnimationFrame(() => { programmaticScrollRef.current = false; });
  }, [following, index, result, signature, playback, autoScrollPaused]);

  if (signature && result?.signature !== signature && !cachedLyrics(title, artist)) return <p className="room-lyrics-status" role="status">Loading lyrics…</p>;
  if (!lines?.some((line) => line.text)) return <p className="room-lyrics-status" role="status">{unavailable}</p>;

  const canRomanise = lines.some((line) => hasRomanisableScript(line.text));
  const currentText = index >= 0 ? lines[index]?.text : '';
  return (
    <>
    {/* B (1.0.34): lyrics strip pinned directly above the pill nav on
        Android (CSS); current line + controls never overlap lyric text. */}
    <div className="duet-lyrics-strip" role="group" aria-label="Current lyric line">
      <span className="duet-lyrics-strip-line">{currentText || 'Lyrics'}</span>
      {autoScrollPaused && index >= 0 && (
        <button type="button" className="room-button room-lyrics-resume" onClick={resumeAutoScrollNow}>
          Back to current line
        </button>
      )}
      {canRomanise && (
        <button type="button" className="room-button room-lyrics-romanise" aria-pressed={romanise}
          onClick={() => { setRomanise(!romanise); writePref(ROMANISE_KEY, !romanise); }}>
          {romanise ? 'Show original lyrics' : 'Romanise lyrics (A–Z)'}
        </button>
      )}
    </div>
    <div ref={viewport} className="room-lyrics-scroll" data-started={following} aria-label="Synced lyrics" role="region" tabIndex={0}
      onScroll={() => { if (!programmaticScrollRef.current && playing) pauseAutoScrollTemporarily(); }}>
      <ol className="room-lyrics-lines">
        {lines.map(({ timeMs, text }, lineIndex) => (
          <li
            key={`${timeMs}:${lineIndex}`}
            ref={index === lineIndex ? currentLine : null}
            aria-current={index === lineIndex && text ? 'true' : undefined}
            data-past={lineIndex < index || undefined}
            aria-hidden={!text || undefined}
          >
            {text ? (romanise ? romaniseLyrics(text) : text) : '\u00a0'}
          </li>
        ))}
      </ol>
    </div>
    </>
  );
}
