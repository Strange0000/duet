import express from 'express';
import { randomUUID } from 'node:crypto';

const maxBytes = 10 * 1024 * 1024;

// Skip the optional ID3 tag and require an MPEG Layer III frame header.
function isMp3(data) {
  if (!Buffer.isBuffer(data) || data.length < 128) return false;
  let offset = 0;
  if (data.toString('ascii', 0, 3) === 'ID3') {
    const size = data.subarray(6, 10);
    if (size.some(n => n > 127)) return false;
    offset = 10 + size.reduce((n, byte) => n * 128 + byte, 0);
  }
  const [a, b, c] = data.subarray(offset, offset + 3);
  return a === 255 && (b & 230) === 226 && (b & 24) !== 8 &&
    (c >> 4) > 0 && (c >> 4) < 15 && (c & 12) !== 12;
}

export function installRoomAudio(app, store) {
  const files = new Map();
  const pending = new Set();
  function sweep() {
    for (const [id, file] of files) {
      if (store.getRoom(file.room.code) !== file.room ||
          (Date.now() - file.created > 120000 && !file.room.queue.some(q => q.track.uploadId === id))) {
        files.delete(id);
      }
    }
  }
  store.hasRoomAudio = (room, id) => files.get(id)?.room === room;
  const path = '/api/rooms/:code/audio';
  function member(req, res, next) {
    const token = req.get('Authorization')?.match(/^Bearer (.{32,256})$/)?.[1];
    const person = store.getParticipantBySessionToken(req.params.code, token);
    if (!person?.connected) return res.status(403).json({ error: 'Join the room first.' });
    req.listener = person;
    req.audioRoom = store.getRoom(req.params.code);
    next();
  }
  app.get(path + '/:id', member, (req, res) => {
    const item = files.get(req.params.id);
    if (!item || item.room !== req.audioRoom) return res.sendStatus(404);
    const total = item.bytes.length;
    res.set({ 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes' }).type('audio/mpeg');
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
  const read = express.raw({ type: 'audio/mpeg', limit: maxBytes, inflate: false });
  app.post(path, member, (req, res) => {
    const room = req.audioRoom;
    if (req.listener.role !== 'host') return res.status(403).json({ error: 'Only the host can upload music.' });
    sweep();
    if (pending.has(room) || pending.size + files.size >= 6 ||
        [...files.values()].filter(f => f.room === room).length >= 3) {
      return res.status(429).json({ error: 'Upload space is full. Remove a track and try again in a few minutes.' });
    }
    pending.add(room);
    res.once('close', () => pending.delete(room));
    read(req, res, error => {
      if (error || !isMp3(req.body)) return res.status(error?.status || 400).json({ error: 'Choose a valid MP3 up to 10 MB.' });
      if (store.getRoom(room.code) !== room || !req.listener.connected || req.listener.role !== 'host') return res.sendStatus(403);
      const id = randomUUID();
      files.set(id, { room, bytes: req.body, created: Date.now() });
      res.status(201).json({ id });
    });
  });
  return sweep;
}
