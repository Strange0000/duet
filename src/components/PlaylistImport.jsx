import RoomDialogHeading from './RoomDialogHeading';
import React, { useEffect, useRef, useState } from 'react';
import { ListPlus } from 'lucide-react';

import { API_URL } from '../services/apiClient';
import { parsePlaylistLinkClient } from '../utils/localFeatures';

export async function previewPlaylist(link, onProgress, signal) {
  const response = await fetch(`${API_URL}/api/playlists/preview`, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link }),
  });
  if (!response.ok) throw new Error((await response.json()).error || 'Could not read the playlist.');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error('The playlist did not finish loading.');
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const { progress, result, error } = JSON.parse(line);
        if (error) throw new Error(error);
        if (result) return result;
        if (progress) onProgress(progress);
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export default function PlaylistImport({ disabled, onAdd, onDone }) {
  const dialog = useRef(null);
  const request = useRef(null);
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState([]);
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failures, setFailures] = useState([]);
  useEffect(() => () => request.current?.abort(), []);

  async function load(event) {
    event.preventDefault();
    if (!parsePlaylistLinkClient(link)) {
      setError('That is not a supported playlist link. Paste a public YouTube playlist link (with list= in it) or a Spotify playlist link — YouTube mixes (RD…) cannot be imported.');
      return;
    }
    setError('');
    setPreview(null);
    setFailures([]);
    setProgress(null);
    setBusy(true);
    const aborter = new AbortController();
    request.current = aborter;
    try {
      const value = await previewPlaylist(link.trim(), setProgress, aborter.signal);
      setPreview(value);
      setSelected(value.entries.flatMap((item, index) => item.track ? [index] : []));
    } catch (failure) {
      if (!aborter.signal.aborted) setError(failure.message);
    } finally {
      if (!aborter.signal.aborted) setBusy(false);
    }
  }

  async function add() {
    if (busy) return;
    setBusy(true);
    setError('');
    const attempted = selected.filter((index) => preview.entries[index]?.track);
    try {
      const result = await onAdd(attempted.map((index) => preview.entries[index].track));
      if (!result?.ok) throw new Error(result?.error || 'Could not add the playlist.');
      const failed = result.failures ?? [];
      setFailures(failed);
      // Partial failure: keep only the failed tracks selected so the user
      // can retry them; added tracks are deselected. Failures carry the
      // track title, matched back in order (duplicates consumed one by one).
      const failedTitles = failed.map((failure) => failure.title);
      setSelected(attempted.filter((index) => {
        const at = failedTitles.indexOf(preview.entries[index].track.title);
        if (at === -1) return false;
        failedTitles.splice(at, 1);
        return true;
      }));
      if (result.added) onDone(result.added);
      if (!failed.length) dialog.current.close();
    } catch (failure) {
      // Whole-batch failure: selection stays untouched for retry.
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const unavailable = [...(preview?.entries ?? []).filter((value) => !value.track), ...failures];
  return <>
    <button type="button" className="room-button room-queue-tool" aria-label="Import playlist" title="Import playlist"
      disabled={disabled} onClick={() => dialog.current.showModal()}><ListPlus size={20} aria-hidden="true" /></button>
    <dialog className="room-sleep-dialog room-import-dialog" ref={dialog} aria-label="Import playlist"
      onClose={() => { request.current?.abort(); setBusy(false); }}>
      <RoomDialogHeading dialog={dialog}>Import playlist</RoomDialogHeading>
      <form onSubmit={load} className="space-y-2">
        <label className="block">
          Paste a YouTube or Spotify playlist link (first 50 songs)
          <input className="mt-1 min-h-12 w-full rounded-lg border border-zinc-400/40 px-3" type="url" required value={link}
            onChange={(event) => setLink(event.target.value)} />
        </label>
        <button type="submit" className="room-button min-h-12" data-tone="primary" disabled={busy} aria-busy={busy}>{busy ? 'Importing…' : 'Import'}</button>
      </form>
      {busy && <p role="status">{progress ? `Read ${progress.processed} of ${progress.total} songs` : 'Reading playlist…'}</p>}
      {error && <p role="alert">{error}</p>}
      {preview?.limited && <p>Showing the first 50 songs from this playlist.</p>}
      {preview?.quotaExceeded && <p>YouTube search is paused for today. Cached matches are still available.</p>}
      {preview && <ul className="divide-y divide-zinc-400/30">
        {preview.entries.map(({ track }, index) => track && (
          <li key={index}>
            <label className="flex min-h-12 items-center gap-3 py-2">
              <input type="checkbox" checked={selected.includes(index)} onChange={(event) => {
                setSelected(event.target.checked ? [...selected, index] : selected.filter((value) => value !== index));
              }} />
              <span>{track.title} <small className="block">{track.artist}</small></span>
            </label>
          </li>
        ))}
      </ul>}
      {unavailable.length > 0 && <section>
        <h3 className="font-bold">Could not add</h3>
        {failures.length > 0 && <p role="status">The failed songs stay selected below — tap Add again to retry them.</p>}
        <ul>{unavailable.map(({ title, reason }, index) => <li key={index}>{title} · {reason}</li>)}</ul>
      </section>}
      {preview && <button type="button" className="room-button min-h-12" disabled={!selected.length || busy || disabled} onClick={add}>
        Add {selected.length} {selected.length === 1 ? 'Song' : 'Songs'}
      </button>}
      <form method="dialog"><button className="room-button min-h-12">Done</button></form>
    </dialog>
  </>;
}
