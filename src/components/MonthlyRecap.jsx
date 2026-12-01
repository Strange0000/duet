import { ListenerDot } from './ListenerProfile';
import React, { useEffect, useRef, useState } from 'react';
import { toBlob } from 'html-to-image';
import { previousMonth, requestRecapDetails } from '../services/historyClient';
import { getHomeTheme } from '../utils/appearance';

export async function recapImage(card, month) {
  const blob = await toBlob(card, { pixelRatio: 2, backgroundColor: '#fff' });
  if (!blob) throw new Error('Could not make the recap image.');
  return new File([blob], `duet-recap-${month}.png`, { type: 'image/png' });
}

export default function MonthlyRecap({ appearance = getHomeTheme() }) {
  const { value, label } = previousMonth();
  const card = useRef(null);
  const [recap, setRecap] = useState(undefined);
  const [sharedPlayCount, setSharedPlayCount] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    requestRecapDetails(value, controller.signal).then((details) => {
      if (controller.signal.aborted) return;
      setRecap(details.recap);
      setSharedPlayCount(details.sharedPlayCount ?? null);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [value]);

  async function exportCard(share) {
    setBusy(true);
    setError('');
    try {
      const file = await recapImage(card.current, value);
      if (share) {
        if (!navigator.canShare?.({ files: [file] })) throw new Error('Image sharing is unavailable here. Try Download.');
        await navigator.share({ files: [file] });
      } else {
        const url = URL.createObjectURL(file);
        const link = Object.assign(document.createElement('a'), { href: url, download: file.name });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (failure) {
      if (failure.name !== 'AbortError') setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const stats = recap ? [
    ['Listening hours', Number((recap.seconds / 3600).toFixed(2)).toLocaleString()],
    ['Top song', `${recap.topSong.title} · ${recap.topSong.count} plays`],
    ['Top artist', recap.topArtist],
    ['Longest session', `${Number((recap.longestSessionSeconds / 60).toFixed(1))} min`],
  ] : [];
  return (
    <main className="duet-library" data-theme={appearance}>
      <div className="duet-library-inner space-y-5" data-width="compact">
        <a className="inline-flex min-h-12 items-center text-green-800" href="/studio">Back to lobby</a>
        <h1>Monthly recap</h1>
        {error && <p role="alert">{error}</p>}
        {recap === undefined && !error && <p role="status">Loading recap…</p>}
        {recap === null && <section className="studio-library-panel">
          <h2>Listen together more to unlock your recap</h2>
          {sharedPlayCount !== null && <p>{sharedPlayCount} of 5 shared plays. Listen together {5 - sharedPlayCount} more {sharedPlayCount === 4 ? 'time' : 'times'} to unlock your {label} recap.</p>}
          <a className="studio-app-button" href="/studio/create">Create a room</a>
        </section>}
        {recap && <>
          <article ref={card} className="rounded-2xl border border-green-100 bg-white p-6">
            <h2 className="text-3xl font-bold leading-tight">
              {recap.listeners.length === 2 ? 'You two heard' : 'You heard'}{' '}
              <span className="text-amber-700">{recap.songCount}</span> songs together in {label}
            </h2>
            <dl className="mt-6 divide-y divide-green-100">
              {stats.map(([name, stat]) => (
                <div key={name} className="flex justify-between gap-4 py-3">
                  <dt className="text-zinc-600">{name}</dt>
                  <dd className="text-right font-bold text-zinc-900">{stat}</dd>
                </div>
              ))}
            </dl>
            <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-2" aria-label="Listeners">
              {recap.listeners.map((name, index) => (
                <li key={name} className="flex items-center gap-2">
                  <ListenerDot color={recap.listenerColors?.[name] ?? ['green', 'gold', 'blue', 'pink', 'purple', 'orange'][index % 6]} />
                  {name}
                </li>
              ))}
            </ul>
          </article>
          <div className="flex gap-3">
            <button type="button" disabled={busy} className="min-h-12 rounded-xl bg-green-800 px-5 font-bold text-white" onClick={() => exportCard(true)}>Share</button>
            <button type="button" disabled={busy} className="min-h-12 rounded-xl border border-green-200 px-5 font-bold text-green-900" onClick={() => exportCard(false)}>Download</button>
          </div>
        </>}
      </div>
    </main>
  );
}
