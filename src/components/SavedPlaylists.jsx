import RoomDialogHeading from './RoomDialogHeading';
import React, { useEffect, useRef, useState } from 'react';
import { BookmarkPlus, ListMusic, Plus } from 'lucide-react';
import { accountSessionToken, requestAccount } from '../services/accountClient';
import { clearIntentKey, intentKey } from '../services/idempotency';
import {
  PLAYLIST_ADD_BATCH, defaultPlaylistName, makeLocalPlaylist, mergePlaylists,
  readLocalPlaylists, tracksFromQueue, tracksToAdd, writeLocalPlaylists,
} from '../utils/savedPlaylists';
import './ImproveB.css';

// Save the current queue as a named playlist and add a saved playlist
// to this room in one tap. Signed-in listeners save to their account
// (playlists follow them to the next room/device); guests save on this
// device. Adding goes through the same queue:import path as playlist
// import, so guest-add / DJ / host rules and server dedupe all apply.
export default function SavedPlaylists({ queue, roomCode, canAdd, addReason, onAddTracks, onToast }) {
  const dialog = useRef(null);
  const saveKey = useRef(null); // D3/D10 retry key for this save
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [playlists, setPlaylists] = useState(() => readLocalPlaylists());
  const [accountState, setAccountState] = useState('unknown'); // unknown | account | local
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');

  const { tracks: savable, skipped } = tracksFromQueue(queue);

  useEffect(() => {
    if (!open) return undefined;
    setName((current) => current || defaultPlaylistName(roomCode));
    setStatus('');
    let cancelled = false;
    (async () => {
      const local = readLocalPlaylists();
      setPlaylists((current) => mergePlaylists(current.filter((p) => p.source === 'account'), local));
      const token = await accountSessionToken().catch(() => undefined);
      if (cancelled) return;
      if (!token) { setAccountState('local'); return; }
      try {
        const result = await requestAccount(token, 'playlists');
        if (cancelled) return;
        setAccountState('account');
        setPlaylists(mergePlaylists(result.playlists, local));
      } catch {
        if (!cancelled) {
          setAccountState('local');
          setStatus('Your account playlists could not be loaded — showing playlists saved on this device.');
        }
      }
    })();
    return () => { cancelled = true; };
  }, [open, roomCode]);

  async function save(event) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || !savable.length || busy) return;
    setBusy('save');
    setStatus('');
    try {
      const token = await accountSessionToken().catch(() => undefined);
      if (token) {
        try {
          const result = await requestAccount(token, 'playlists', {
            method: 'POST', body: { name: trimmed, tracks: savable },
            clientKey: intentKey(saveKey, trimmed + '\n' + savable.map((t) => t.id).join(',')),
          });
          clearIntentKey(saveKey);
          setAccountState('account');
          setPlaylists((current) => mergePlaylists([result.playlist, ...current.filter((p) => p.source === 'account')],
            current.filter((p) => p.source !== 'account')));
          setStatus(`Saved “${trimmed}” to your account (${savable.length} ${savable.length === 1 ? 'song' : 'songs'}).`);
          onToast?.(`Playlist saved: ${trimmed}`);
          return;
        } catch (failure) {
          // Never lose the queue because the account save failed: keep
          // it on this device and say exactly that.
          const local = makeLocalPlaylist(trimmed, savable);
          if (!local || !writeLocalPlaylists([local, ...readLocalPlaylists()])) throw failure;
          setPlaylists((current) => mergePlaylists(current.filter((p) => p.source === 'account'),
            [local, ...current.filter((p) => p.source !== 'account')]));
          setStatus(`Account save failed (${failure.message}) — saved “${trimmed}” on this device instead.`);
          onToast?.(`Playlist saved on this device: ${trimmed}`);
          return;
        }
      }
      const local = makeLocalPlaylist(trimmed, savable);
      if (!local) throw new Error('Nothing in this queue can be saved as a playlist.');
      if (!writeLocalPlaylists([local, ...readLocalPlaylists()])) {
        throw new Error('This device could not store the playlist. Sign in to save it to your account.');
      }
      setAccountState('local');
      setPlaylists((current) => mergePlaylists(current.filter((p) => p.source === 'account'),
        [local, ...current.filter((p) => p.source !== 'account')]));
      setStatus(`Saved “${trimmed}” on this device (${savable.length} ${savable.length === 1 ? 'song' : 'songs'}). Sign in to keep playlists on your account.`);
      onToast?.(`Playlist saved: ${trimmed}`);
    } catch (failure) {
      setStatus(failure.message || 'Could not save this playlist.');
    } finally {
      setBusy('');
    }
  }

  async function addPlaylist(playlist) {
    if (!canAdd || busy) return;
    const toAdd = tracksToAdd(playlist, queue);
    const already = playlist.tracks.length - toAdd.length;
    if (!toAdd.length) {
      setStatus(`Every song in “${playlist.name}” is already in this queue.`);
      return;
    }
    setBusy(playlist.id);
    setStatus('');
    let added = 0;
    const failures = [];
    try {
      for (let index = 0; index < toAdd.length; index += PLAYLIST_ADD_BATCH) {
        const result = await onAddTracks(toAdd.slice(index, index + PLAYLIST_ADD_BATCH));
        if (!result?.ok) throw new Error(result?.error || 'Could not add this playlist.');
        added += result.added ?? 0;
        failures.push(...(result.failures ?? []));
      }
      const parts = [`Added ${added} ${added === 1 ? 'song' : 'songs'} from “${playlist.name}”`];
      if (already) parts.push(`${already} already in the queue`);
      if (failures.length) parts.push(`${failures.length} could not be added (${failures[0].reason})`);
      setStatus(`${parts.join(' · ')}.`);
      onToast?.(parts.join(' · '));
      if (added && typeof dialog.current?.close === 'function') dialog.current.close();
    } catch (failure) {
      setStatus(failure.message || 'Could not add this playlist.');
    } finally {
      setBusy('');
    }
  }

  return <>
    <button type="button" className="room-button room-queue-tool" aria-label="Save queue as playlist"
      title="Save queue as playlist" onClick={() => {
        setOpen(true);
        if (typeof dialog.current?.showModal === 'function') dialog.current.showModal();
        else dialog.current?.setAttribute('open', '');
      }}>
      <BookmarkPlus size={19} aria-hidden="true" />
    </button>
    <dialog className="room-sleep-dialog room-playlists-dialog" ref={dialog} aria-label="Saved playlists"
      onClose={() => setOpen(false)}>
      <RoomDialogHeading dialog={dialog}>Playlists</RoomDialogHeading>
      <form className="room-playlists-save" onSubmit={save}>
        <label>
          Playlist name
          <input className="min-h-12 w-full rounded-lg border border-zinc-400/40 px-3" type="text"
            maxLength={60} required value={name} onChange={(event) => setName(event.target.value)}
            aria-label="Playlist name" />
        </label>
        <p className="room-playlists-meta">
          {savable.length
            ? `${savable.length} ${savable.length === 1 ? 'song' : 'songs'} from this queue`
              + (skipped ? ` · ${skipped} cannot be reused in another room (uploads and duplicates)` : '')
              + (accountState === 'account' ? ' · saved to your account' : ' · saved on this device')
            : 'This queue has no songs that can be saved as a playlist yet.'}
        </p>
        <button type="submit" className="room-button min-h-12" data-tone="primary"
          disabled={!savable.length || !name.trim() || Boolean(busy)} aria-busy={busy === 'save'}>
          <BookmarkPlus size={16} aria-hidden="true" /> {busy === 'save' ? 'Saving…' : 'Save this queue'}
        </button>
      </form>

      <h3 className="room-playlists-meta"><ListMusic size={14} aria-hidden="true" /> Saved playlists</h3>
      {!canAdd && playlists.length > 0 && (
        <p className="room-playlists-meta" role="status">{addReason || 'You cannot add songs to this room right now.'}</p>
      )}
      {playlists.length ? (
        <ul className="room-playlists-list">
          {playlists.map((playlist) => {
            const remaining = tracksToAdd(playlist, queue).length;
            return (
              <li key={playlist.id} className="room-playlists-item">
                <span className="room-playlists-item-copy">
                  <strong title={playlist.name}>{playlist.name}</strong>
                  <small>
                    {playlist.tracks.length} {playlist.tracks.length === 1 ? 'song' : 'songs'}
                    {' · '}{playlist.source === 'account' ? 'Your account' : 'This device'}
                    {remaining < playlist.tracks.length ? ` · ${playlist.tracks.length - remaining} already queued` : ''}
                  </small>
                </span>
                <button type="button" className="room-button" disabled={!canAdd || Boolean(busy) || remaining === 0}
                  aria-label={`Add playlist ${playlist.name} to queue`} aria-busy={busy === playlist.id}
                  onClick={() => void addPlaylist(playlist)}>
                  <Plus size={15} aria-hidden="true" />
                  {busy === playlist.id ? 'Adding…' : remaining === 0 ? 'In queue' : `Add ${remaining}`}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="room-playlists-empty">
          No saved playlists yet. Name this queue above and save it — next room, one tap adds it back.
        </p>
      )}
      <p className="room-playlists-status" role="status">{status}</p>
      <form method="dialog"><button className="room-button min-h-12">Done</button></form>
    </dialog>
  </>;
}
