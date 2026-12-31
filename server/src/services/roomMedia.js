import express from 'express';
import { randomUUID } from 'node:crypto';
import { CHAT_MEDIA_LIMITS, validateChatMedia } from './chatMediaValidation.js';

// Ephemeral in-memory media for room chat. Every entry is tied to the live
// Room object and cleared immediately when the room ends (store.clearRoomMedia)
// or on sweep when store.getRoom(code) !== file.room.
export const ROOM_MEDIA_LIMITS = {
  perRoomFiles: 12,
  perRoomBytes: 60 * 1024 * 1024,
  perRoomPending: 2,
  globalFiles: 120,
  globalBytes: 300 * 1024 * 1024,
  globalPending: 16,
};

export function installRoomMedia(app, store, limits = ROOM_MEDIA_LIMITS) {
  const files = new Map();
  const pending = new Map();

  function clearRoom(room) {
    if (!room) return;
    for (const [id, file] of files) {
      if (file.room === room) files.delete(id);
    }
    pending.delete(room);
  }

  function sweep() {
    for (const [id, file] of files) {
      if (store.getRoom(file.room.code) !== file.room || file.room.closed) {
        files.delete(id);
      }
    }
  }

  store.clearRoomMedia = clearRoom;
  store.getRoomMedia = (room, id) => {
    const item = files.get(id);
    if (!item || item.room !== room || store.getRoom(room.code) !== room) return null;
    return { id, kind: item.kind, contentType: item.contentType, size: item.bytes.length };
  };

  const basePath = '/api/rooms/:code/media';

  function member(req, res, next) {
    const token = req.get('Authorization')?.match(/^Bearer (.{32,256})$/)?.[1];
    const person = store.getParticipantBySessionToken(req.params.code, token);
    if (!person?.connected) return res.status(403).json({ error: 'Join the room first.' });
    const room = store.getRoom(req.params.code);
    if (!room || room.closed) return res.status(404).json({ error: 'Room has ended.' });
    req.listener = person;
    req.mediaRoom = room;
    next();
  }

  app.get(`${basePath}/:id`, member, (req, res) => {
    const item = files.get(req.params.id);
    if (!item || item.room !== req.mediaRoom) return res.sendStatus(404);
    const total = item.bytes.length;
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
    }).type(item.contentType);

    const range = req.get('Range');
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) return res.status(416).set('Content-Range', `bytes */${total}`).end();
      const suffix = !match[1];
      const start = suffix ? Math.max(0, total - Number(match[2])) : Number(match[1]);
      const end = !suffix && match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= total) {
        return res.status(416).set('Content-Range', `bytes */${total}`).end();
      }
      return res.status(206).set({
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': String(end - start + 1),
      }).send(item.bytes.subarray(start, end + 1));
    }
    return res.set('Content-Length', String(total)).send(item.bytes);
  });

  const readRaw = express.raw({
    type: ['image/*', 'video/*', 'application/octet-stream'],
    limit: CHAT_MEDIA_LIMITS.videoMaxBytes,
    inflate: false,
  });

  app.post(basePath, member, (req, res) => {
    const room = req.mediaRoom;
    sweep();

    const roomEntries = [...files.values()].filter((f) => f.room === room);
    const roomBytes = roomEntries.reduce((sum, f) => sum + f.bytes.length, 0);
    const activeForRoom = pending.get(room) || 0;
    const totalPending = [...pending.values()].reduce((sum, n) => sum + n, 0);
    const totalBytes = [...files.values()].reduce((sum, f) => sum + f.bytes.length, 0);

    if (activeForRoom >= limits.perRoomPending || roomEntries.length >= limits.perRoomFiles || roomBytes >= limits.perRoomBytes) {
      return res.status(429).json({ error: 'This room reached its temporary media limit.' });
    }
    if (totalPending >= limits.globalPending || files.size + totalPending >= limits.globalFiles || totalBytes >= limits.globalBytes) {
      return res.status(429).json({ error: 'Media uploads are busy right now. Try again shortly.' });
    }

    pending.set(room, activeForRoom + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const left = (pending.get(room) || 1) - 1;
      if (left <= 0) pending.delete(room);
      else pending.set(room, left);
    };
    res.once('close', release);

    readRaw(req, res, (error) => {
      if (error) {
        release();
        return res.status(error.status === 413 ? 413 : 400).json({
          error: error.status === 413
            ? 'Files must be 5 MB max for images or 15 MB max for videos.'
            : 'Could not read that file. Try again.',
        });
      }
      const checked = validateChatMedia(req.body);
      if (!checked.ok) {
        release();
        return res.status(400).json({ error: checked.error });
      }
      if (store.getRoom(room.code) !== room || room.closed || !req.listener.connected) {
        release();
        return res.status(404).json({ error: 'Room has ended.' });
      }
      if (roomBytes + req.body.length > limits.perRoomBytes || totalBytes + req.body.length > limits.globalBytes) {
        release();
        return res.status(429).json({ error: 'Room media space is full.' });
      }

      const id = randomUUID();
      files.set(id, {
        room,
        kind: checked.kind,
        contentType: checked.contentType,
        bytes: req.body,
        created: Date.now(),
      });
      release();
      return res.status(201).json({
        id,
        kind: checked.kind,
        contentType: checked.contentType,
        size: req.body.length,
      });
    });
  });

  return sweep;
}
