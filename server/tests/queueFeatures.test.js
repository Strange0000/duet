import { once } from 'node:events';
import { io } from 'socket.io-client';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/index.js';

const track = (id, youtubeId) => ({ id, youtubeId, title: id, artist: 'Artist', durationSec: 180 });
const first = track('first', 'dX3k_QDnzHE');
const pick = track('pick', '8GW6sLrK40k');
const human = track('human', 'dQw4w9WgXcQ');

async function connectRoom(run, options = {}) {
  const backend = createApp(options);
  const sockets = [];
  try {
    backend.server.listen(0);
    await once(backend.server, 'listening');
    for (let i = 0; i < 2; i++) {
      const socket = io(`http://127.0.0.1:${backend.server.address().port}`, { transports: ['websocket'] });
      sockets.push(socket);
      await once(socket, 'connect');
    }
    await run(backend, sockets[0], sockets[1]);
  } finally {
    sockets.forEach((socket) => socket.disconnect());
    clearInterval(backend.cleanupInterval);
    await new Promise((resolve) => backend.io.close(resolve));
  }
}

const send = (socket, event, data) => socket.timeout(2000).emitWithAck(event, data);

it('keeps chat intact and enforces request settings, cooldown, and add permissions', async () => {
  const searchSongRequests = vi.fn().mockResolvedValue({ items: [pick, human] });
  await connectRoom(async ({ store }, host, guest) => {
    const { roomCode } = await send(host, 'room:create', { initialTracks: [first] });
    await send(guest, 'room:join', { roomCode });
    const room = store.getRoom(roomCode);
    const normal = await send(guest, 'chat:send', { text: 'Hi everyone' });
    expect(room.chat[0]).toMatchObject({ id: normal.message.id, text: 'Hi everyone' });
    expect(searchSongRequests).not.toHaveBeenCalled();

    const requested = await send(guest, 'chat:send', { text: '/request a song' });
    const messageId = requested.message.id;
    await vi.waitFor(() => expect(room.songRequests?.get(messageId)?.track).toEqual(pick));
    expect(searchSongRequests).toHaveBeenCalledWith('a song', 1);
    await send(guest, 'chat:send', { text: '!song another song' });
    expect(room.songRequests.size).toBe(1);
    expect((await send(guest, 'chat:request-add', { messageId })).ok).toBe(false);
    await send(host, 'room:settings', { allowGuestControl: true });
    expect((await send(guest, 'chat:request-add', { messageId })).ok).toBe(true);
    expect(room.queue.at(-1).track.requestedByName).toBe('Guest');
    expect(room.songRequests.get(messageId).addedBy).toBe('Guest');
    await send(host, 'room:settings', { allowSongRequests: false });
    await send(host, 'chat:send', { text: '/request switch off' });
    expect(room.songRequests.size).toBe(0);
    expect(searchSongRequests).toHaveBeenCalledOnce();
  }, { searchSongRequests });
});

it('adds only at the playing queue boundary and keeps human songs ahead of picks', async () => {
  const autoDj = vi.fn().mockResolvedValue({ tracks: [pick] });
  await connectRoom(async ({ store }, host) => {
    const { roomCode } = await send(host, 'room:create', { initialTracks: [first] });
    const room = store.getRoom(roomCode);
    await send(host, 'player:play', {});
    expect(autoDj).not.toHaveBeenCalled();
    await send(host, 'room:settings', { autoDj: true });
    await vi.waitFor(() => expect(room.queue.at(-1).track.autoDj).toBe(true));
    expect(autoDj).toHaveBeenCalledOnce();
    expect(autoDj.mock.calls[0][1].exclude.map((t) => t.id)).toContain(first.id);
    await send(host, 'queue:add', { track: human });
    expect(room.queue.map(({ track }) => track.id)).toEqual(['first', 'human', 'pick']);
  }, { autoDj });
});

it('keeps existing playback and queue intact when Auto-DJ reaches the daily quota', async () => {
  const autoDj = vi.fn().mockResolvedValue({ tracks: [], quotaExceeded: true });
  await connectRoom(async ({ store }, host) => {
    const { roomCode } = await send(host, 'room:create', { initialTracks: [first, human] });
    const room = store.getRoom(roomCode);
    await send(host, 'room:settings', { autoDj: true });
    await send(host, 'player:play', {});
    expect(autoDj).not.toHaveBeenCalled();
    await send(host, 'player:next', {});
    await vi.waitFor(() => expect(room.autoDjNotice).toContain('paused for today'));
    expect(room.playback.trackId).toBe(human.id);
    expect(room.playback.playbackState).toBe('playing');
    expect(room.queue.map(({ track }) => track.id)).toEqual(['first', 'human']);
  }, { autoDj });
});

it('accepts a guest profile, rejects conflicting colours, and broadcasts profile changes', async () => {
  await connectRoom(async (_backend, host, guest) => {
    const { roomCode } = await send(host, 'room:create', { initialTracks: [] });
    const conflicting = await send(guest, 'room:join', { roomCode, name: 'Guest', color: 'green' });
    expect(conflicting).toMatchObject({ ok: false, code: 'COLOR_TAKEN' });
    const joined = await send(guest, 'room:join', { roomCode, name: `<b>${'A'.repeat(45)}</b>`, color: 'pink' });
    expect(joined).toMatchObject({ ok: true, role: 'guest' });
    expect(joined.state.participants.find(({ id }) => id === joined.participantId))
      .toMatchObject({ name: 'A'.repeat(32), color: 'pink' });
    const updated = once(host, 'participant:updated');
    expect((await send(guest, 'participant:update', { color: 'blue' })).ok).toBe(true);
    expect((await updated)[0].participant).toMatchObject({ id: joined.participantId, color: 'blue' });
  });
});
