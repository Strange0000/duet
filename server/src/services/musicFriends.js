import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { pageResult, parsePage } from './pagination.js';

const person = { name: true, username: true, avatar: true, handle: true };
const key = value => value.trim().normalize('NFKC').toLowerCase();
const songKey = song => key(song.title) + '|' + key(song.artist);

export function compareTaste(first, second) {
  const songs = profile => (profile.posts ?? []).map(post => post.song).filter(song => song?.title && song?.artist);
  const left = songs(first);
  const right = songs(second);
  let shared = 0;
  let total = 0;
  function intersection(a, b, identify) {
    const mine = new Map(a.map(value => [identify(value), value]));
    const theirs = new Set(b.map(identify));
    const both = [...mine.keys()].filter(id => theirs.has(id));
    if (mine.size && theirs.size) {
      shared += both.length * 2;
      total += mine.size + theirs.size;
    }
    return both.map(id => mine.get(id));
  }
  const genres = intersection(first.genres, second.genres, key);
  const artists = intersection(left.map(song => song.artist), right.map(song => song.artist), key);
  const tracks = intersection(left, right, songKey);
  const mix = new Map();
  function add(song) {
    if (song?.youtubeId && !mix.has(songKey(song)) && mix.size < 12) mix.set(songKey(song), song);
  }
  tracks.forEach(add);
  const remaining = songs => [...new Map(songs.filter(song => song.youtubeId && !mix.has(songKey(song)))
    .map(song => [songKey(song), song])).values()];
  const a = remaining(left);
  const b = remaining(right);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    add(a[i]);
    add(b[i]);
  }
  return { score: total ? Math.round(100 * shared / total) : null, genres, artists, tracks, mix: [...mix.values()] };
}

export function registerMusicFriends({ router, prisma, store, liveRooms, signedIn, flags, limit, handle, songInput }) {
  // A new connection needs fresh permission. Never serialize activity into room snapshots.
  const sharing = new WeakMap();
  const activityInput = z.object({
    roomCode: z.string().regex(/^[A-Z2-9]{6}$/), sessionToken: z.string().min(32).max(256),
    enabled: z.boolean().optional(),
  });
  router.post('/presence', signedIn, handle(async (req, res) => {
    const parsed = activityInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose a room.' });
    const { roomCode, sessionToken, enabled } = parsed.data;
    const member = store?.getParticipantBySessionToken(roomCode, sessionToken);
    if (!member?.connected) return res.status(403).json({ error: 'Reconnect to the room first.' });
    if (enabled === false) sharing.delete(member);
    if (enabled === true) {
      if (!await flags.enabled('live') || !liveRooms().some(room => room.roomCode === roomCode)) {
        return res.status(403).json({ error: 'Only public rooms can appear in Friends.' });
      }
      sharing.set(member, { id: req.viewer.userId, socket: member.socketId });
    }
    const entry = sharing.get(member);
    res.json({ enabled: entry?.id === req.viewer.userId && entry.socket === member.socketId });
  }));

  const mutual = id => ({
    followers: { some: { followerId: id, muted: false } },
    following: { some: { targetId: id, muted: false } },
  });
  // Duet friendships are mutual follows. A one-way follower can be accepted by following back.
  router.get('/friends/requests', signedIn, handle(async (req, res) => {
    const page = parsePage(req.query, 100);
    if (!page) return res.sendStatus(400);
    const id = req.viewer.userId;
    const found = await prisma.accountProfile.findMany({
      where: { following: { some: { targetId: id, muted: false } }, followers: { none: { followerId: id } } },
      select: person, skip: page.offset, take: page.limit + 1, orderBy: [{ name: 'asc' }, { handle: 'asc' }],
    });
    const { rows: requests, hasMore } = pageResult(found, page);
    res.json({ requests, hasMore, offset: page.offset, limit: page.limit });
  }));

  // The picker needs mutual friends only, never room presence or user IDs.
  router.get('/friends/picker', flags.guard('messages'), signedIn, handle(async (req, res) => {
    const term = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const match = { contains: term.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' };
    const page = parsePage(req.query, 100);
    if (!page) return res.sendStatus(400);
    const found = await prisma.accountProfile.findMany({
      where: { ...mutual(req.viewer.userId), userId: { not: req.viewer.userId },
        ...(term && { OR: [{ name: match }, { username: match }, { handle: match }] }) },
      select: person, skip: page.offset, take: page.limit + 1, orderBy: [{ name: 'asc' }, { handle: 'asc' }],
    });
    const { rows: friends, hasMore } = pageResult(found, page);
    res.json({ friends, more: hasMore, hasMore, offset: page.offset, limit: page.limit });
  }));

  router.get('/friends', signedIn, handle(async (req, res) => {
    const page = parsePage(req.query, 100);
    if (!page) return res.sendStatus(400);
    const found = await prisma.accountProfile.findMany({
      where: mutual(req.viewer.userId), select: { ...person, userId: true },
      skip: page.offset, take: page.limit + 1, orderBy: [{ name: 'asc' }, { handle: 'asc' }],
    });
    const { rows: friends, hasMore } = pageResult(found, page);
    const activity = new Map();
    if (store && friends.length && await flags.enabled('live')) {
      for (const live of liveRooms()) {
        const room = store.getRoom(live.roomCode);
        if (!room?.settings.isPublic) continue;
        for (const member of room.participants.values()) {
          const entry = sharing.get(member);
          if (member.connected && entry && entry.socket === member.socketId) {
            activity.set(entry.id, { ...live, playing: room.playback.playbackState === 'playing' });
          }
        }
      }
    }
    res.json({ friends: friends.map(({ userId, ...profile }) => ({ ...profile, room: activity.get(userId) ?? null })),
      hasMore, offset: page.offset, limit: page.limit });
  }));

  router.get('/taste/:handle', signedIn, handle(async (req, res) => {
    const showPosts = !req.query.genresOnly && await flags.enabled('community');
    const select = { ...person, genres: true, posts: showPosts && {
      where: { hidden: false, song: { not: Prisma.DbNull } }, select: { song: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 30,
    } };
    const [mine, theirs] = await Promise.all([
      prisma.accountProfile.findUnique({ where: { userId: req.viewer.userId }, select }),
      prisma.accountProfile.findUnique({ where: { handle: req.params.handle }, select }),
    ]);
    if (!mine || !theirs || mine.handle === theirs.handle) return res.status(404).json({ error: 'Choose another listener.' });
    const { posts, genres, ...peer } = theirs;
    res.json({ peer, ...compareTaste(mine, theirs) });
  }));

  const input = z.object({
    recipient: z.string().min(1).max(100), song: songInput, note: z.string().trim().max(280),
    startSec: z.number().int().min(0).max(43199), deliverAt: z.string().datetime().optional(),
  });
  router.post('/dedications', limit, signedIn, handle(async (req, res) => {
    const parsed = input.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check your song, note and delivery time.' });
    const { recipient, song, note, startSec, deliverAt } = parsed.data;
    if (song.durationSec && startSec >= song.durationSec) return res.status(400).json({ error: 'Choose a moment before the song ends.' });
    const now = Date.now();
    const when = deliverAt ? new Date(deliverAt) : new Date(now);
    if (deliverAt && (+when <= now || +when > now + 30 * 86400000)) {
      return res.status(400).json({ error: 'Choose a future time within 30 days.' });
    }
    const senderId = req.viewer.userId;
    const friend = await prisma.accountProfile.findFirst({
      where: { handle: recipient, ...mutual(senderId) }, select: { userId: true },
    });
    if (!friend || friend.userId === senderId) return res.status(403).json({ error: 'You can only dedicate songs to mutual followers.' });
    const result = await prisma.songDedication.create({
      data: { senderId, recipientId: friend.userId, song, note, startSec, deliverAt: when },
      select: { id: true, deliverAt: true },
    });
    res.status(201).json(result);
  }));

  router.get('/dedications', signedIn, handle(async (req, res) => {
    const userId = req.viewer.userId;
    const sent = req.query.view === 'sent';
    const where = sent ? { senderId: userId } : { recipientId: userId, deliverAt: { lte: new Date() } };
    if (req.query.view === 'saved') where.saved = true;
    if (req.query.id) where.id = String(req.query.id);
    const page = parsePage(req.query, 50);
    if (!page) return res.sendStatus(400);
    const found = await prisma.songDedication.findMany({
      where, orderBy: [{ deliverAt: 'desc' }, { id: 'desc' }], skip: page.offset, take: page.limit + 1,
      select: { id: true, song: true, note: true, startSec: true, deliverAt: true,
        ...(sent ? { recipient: { select: person } } : { sender: { select: person }, saved: true }) },
    });
    const { rows: items, hasMore } = pageResult(found, page);
    res.json({ items, hasMore, offset: page.offset, limit: page.limit });
  }));

  router.put('/dedications/:id', limit, signedIn, handle(async (req, res) => {
    if (typeof req.body?.saved !== 'boolean') return res.sendStatus(400);
    const result = await prisma.songDedication.updateMany({
      where: { id: req.params.id, recipientId: req.viewer.userId, deliverAt: { lte: new Date() } },
      data: { saved: req.body.saved },
    });
    res.sendStatus(result.count ? 204 : 404);
  }));
}
