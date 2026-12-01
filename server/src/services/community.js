import express from 'express';
import rateLimit from 'express-rate-limit';
import sharp from 'sharp';
import { z } from 'zod';
import { trackSchema } from '../validators/events.js';

const photoLimit = 8 * 1024 * 1024;
const imageTypes = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
const publicFields = { handle: true, name: true, avatar: true, bio: true, genres: true };
const latest = [{ createdAt: 'desc' }, { id: 'desc' }];
const songInput = trackSchema.pick({
  id: true, title: true, artist: true, album: true, durationSec: true,
  coverImage: true, youtubeId: true, spotifyUri: true,
}).refine((song) => {
  const playable = /^[A-Za-z0-9_-]{11}$/.test(song.youtubeId ?? '') || Boolean(song.spotifyUri);
  if (!song.coverImage || /^\/cover-[a-z0-9-]+\.jpg$/.test(song.coverImage)) return playable;
  try {
    const url = new URL(song.coverImage);
    return playable && url.protocol === 'https:' && /(^|\.)(ytimg\.com|mzstatic\.com|scdn\.co)$/.test(url.hostname);
  } catch { return false; }
});
const postInput = z.object({ text: z.string().trim().max(500), song: songInput.optional() });
const commentInput = z.string().trim().min(1).max(300);
const followInput = z.enum(['follow', 'mute', 'unmute', 'unfollow']);

function authorFields(viewer) {
  return {
    ...publicFields,
    ...(viewer && { followers: { where: { followerId: viewer.userId }, select: { muted: true }, take: 1 } }),
  };
}

function authorSummary({ followers, ...profile }) {
  return { ...profile, following: Boolean(followers?.length), muted: Boolean(followers?.[0]?.muted) };
}

function postFields(viewer) {
  return {
    id: true, text: true, song: true, createdAt: true,
    author: { select: authorFields(viewer) },
    photo: { select: { postId: true } },
    _count: { select: { likes: true, comments: true } },
    ...(viewer && { likes: { where: { userId: viewer.userId }, select: { userId: true }, take: 1 } }),
  };
}

function showPost(post) {
  return {
    id: post.id, text: post.text, song: post.song, createdAt: post.createdAt,
    author: authorSummary(post.author), hasPhoto: Boolean(post.photo),
    likeCount: post._count.likes, commentCount: post._count.comments, liked: Boolean(post.likes?.length),
  };
}

async function readPhoto(file) {
  if (!file || !Object.hasOwn(imageTypes, file.type) || !file.size || file.size > photoLimit) return null;
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 24_000_000, failOn: 'warning' });
    const info = await image.metadata();
    if (info.format !== imageTypes[file.type] || (info.pages ?? 1) > 1) return null;
    return await image.rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 83 }).toBuffer();
  } catch { return null; }
}

export function createCommunity(prisma, accounts, liveRooms = () => []) {
  const router = express.Router();
  const limit = rateLimit({
    windowMs: 60_000, max: 20, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many changes. Try again in a minute.' },
  });
  const handle = (work) => async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      await work(req, res, next);
    } catch (error) {
      if (error.code === 'P2025' || error.code === 'P2003') return res.status(404).json({ error: 'This item is no longer available.' });
      res.status(503).json({ error: 'Community is unavailable right now. Try again.' });
    }
  };
  const getViewer = async (req) => {
    const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    const account = token && await accounts?.authenticate(token);
    return account ? prisma.accountProfile.findUnique({ where: { userId: account.id }, select: { userId: true, ...publicFields } }) : null;
  };
  const signedIn = handle(async (req, res, next) => {
    req.viewer = await getViewer(req);
    if (!req.viewer) return res.status(401).json({ error: 'Sign in and save your listener profile to take part.' });
    next();
  });
  const byHandle = (handle, select) => prisma.accountProfile.findUnique({ where: { handle }, select });
  const readUpload = express.raw({ type: 'multipart/form-data', limit: photoLimit + 16384, inflate: false });

  router.get('/me', handle(async (req, res) => {
    const viewer = await getViewer(req);
    const profile = viewer && await prisma.accountProfile.findUnique({ where: { userId: viewer.userId }, select: { ...publicFields, color: true } });
    res.json({ profile });
  }));

  router.get('/profiles/:handle', handle(async (req, res) => {
    const viewer = await getViewer(req);
    const profile = await byHandle(req.params.handle, {
      ...authorFields(viewer),
      _count: { select: { posts: true, followers: true, following: true } },
    });
    if (!profile) return res.status(404).json({ error: 'This profile could not be found.' });
    const { _count, ...author } = profile;
    res.json({ profile: { ...authorSummary(author), counts: _count } });
  }));

  router.get('/profiles/:handle/:kind', handle(async (req, res) => {
    const { kind, handle: name } = req.params;
    const viewer = await getViewer(req);
    const target = await byHandle(name, { userId: true });
    if (!target) return res.status(404).json({ error: 'This profile could not be found.' });
    if (kind === 'rooms') {
      const owned = viewer?.userId === target.userId;
      const publicRooms = new Map(liveRooms().map((room) => [room.roomCode, room]));
      const rooms = await prisma.communityHostedRoom.findMany({
        where: { hostId: target.userId, ...(!owned && { code: { in: [...publicRooms.keys()] } }) },
        orderBy: { createdAt: 'desc' }, take: 50,
      });
      return res.json({ rooms: rooms.map(({ code, name, createdAt }) => ({
        name: publicRooms.get(code)?.roomName ?? name, createdAt, code: publicRooms.has(code) ? code : null,
      })) });
    }
    if (kind !== 'followers' && kind !== 'following') return res.sendStatus(404);
    const isFollowers = kind === 'followers';
    const person = isFollowers ? 'follower' : 'target';
    const follows = await prisma.profileFollow.findMany({
      where: { [isFollowers ? 'targetId' : 'followerId']: target.userId },
      select: { [person]: { select: authorFields(viewer) } },
      orderBy: { createdAt: 'desc' }, take: 100,
    });
    res.json({ profiles: follows.map((entry) => authorSummary(entry[person])) });
  }));

  router.put('/profiles/:handle/follow', limit, signedIn, handle(async (req, res) => {
    const action = followInput.safeParse(req.body?.action);
    const target = await byHandle(req.params.handle, { userId: true });
    if (!target) return res.status(404).json({ error: 'This profile could not be found.' });
    if (!action.success || target.userId === req.viewer.userId) return res.status(400).json({ error: 'Choose an action for another listener.' });
    const key = { followerId: req.viewer.userId, targetId: target.userId };
    const where = { followerId_targetId: key };
    if (action.data === 'unfollow') await prisma.profileFollow.deleteMany({ where: key });
    if (action.data === 'follow') await prisma.profileFollow.upsert({ where, create: key, update: {} });
    if (action.data === 'mute' || action.data === 'unmute') {
      await prisma.profileFollow.updateMany({ where: key, data: { muted: action.data === 'mute' } });
    }
    const saved = await prisma.profileFollow.findUnique({ where });
    res.json({ following: Boolean(saved), muted: Boolean(saved?.muted) });
  }));

  router.get('/posts', handle(async (req, res) => {
    const viewer = await getViewer(req);
    const where = req.query.author ? { author: { handle: String(req.query.author) } }
      : req.query.feed === 'following' ? { author: { followers: { some: { followerId: viewer?.userId ?? '', muted: false } } } }
      : viewer ? { author: { followers: { none: { followerId: viewer.userId, muted: true } } } } : {};
    const records = await prisma.communityPost.findMany({ where, orderBy: latest, select: postFields(viewer), take: 50 });
    res.json({ posts: records.map(showPost) });
  }));

  router.get('/posts/:id', handle(async (req, res) => {
    const post = await prisma.communityPost.findUnique({ where: { id: req.params.id }, select: postFields(await getViewer(req)) });
    if (!post) return res.status(404).json({ error: 'This post could not be found.' });
    res.json({ posts: [showPost(post)] });
  }));

  router.post('/posts', limit, signedIn, (req, res, next) => readUpload(req, res, (error) => {
    if (error) return res.status(error.status === 413 ? 413 : 400).json({ error: 'Choose a JPG, PNG, or WebP photo under 8 MB.' });
    next();
  }), handle(async (req, res) => {
    let fields = req.body;
    let bytes;
    if (req.is('multipart/form-data')) {
      try {
        const form = await new Response(req.body, { headers: { 'Content-Type': req.get('Content-Type') } }).formData();
        fields = { text: form.get('text'), song: form.get('song') ? JSON.parse(form.get('song')) : undefined };
        bytes = await readPhoto(form.get('photo'));
      } catch {
        return res.status(400).json({ error: 'Couldn’t read this photo or song.' });
      }
      if (!bytes) return res.status(400).json({ error: 'Choose a JPG, PNG, or WebP photo under 8 MB.' });
    }
    const input = postInput.safeParse(fields);
    if (!input.success || (!input.data.text && !input.data.song && !bytes)) {
      return res.status(400).json({ error: 'Share a song, a photo, or a caption up to 500 characters.' });
    }
    const post = await prisma.communityPost.create({
      data: { ...input.data, authorId: req.viewer.userId, ...(bytes && { photo: { create: { bytes } } }) },
      select: postFields(req.viewer),
    });
    res.status(201).json({ post: showPost(post) });
  }));

  router.get('/posts/:id/photo', handle(async (req, res) => {
    const photo = await prisma.communityPhoto.findUnique({ where: { postId: req.params.id } });
    if (!photo) return res.sendStatus(404);
    res.set('Content-Type', 'image/webp').send(Buffer.from(photo.bytes));
  }));

  router.put('/posts/:id/like', limit, signedIn, handle(async (req, res) => {
    if (typeof req.body?.liked !== 'boolean') return res.sendStatus(400);
    const data = { postId: req.params.id, userId: req.viewer.userId };
    if (req.body.liked) await prisma.communityLike.createMany({ data: [data], skipDuplicates: true });
    else await prisma.communityLike.deleteMany({ where: data });
    const post = await prisma.communityPost.findUnique({ where: { id: req.params.id }, select: postFields(req.viewer) });
    if (!post) return res.status(404).json({ error: 'This post could not be found.' });
    res.json({ post: showPost(post) });
  }));

  router.get('/posts/:id/comments', handle(async (req, res) => {
    const comments = await prisma.communityComment.findMany({
      where: { postId: req.params.id }, orderBy: latest, take: 50,
      select: { id: true, text: true, author: { select: publicFields } },
    });
    res.json({ comments });
  }));

  router.post('/posts/:id/comments', limit, signedIn, handle(async (req, res) => {
    const input = commentInput.safeParse(req.body?.text);
    if (!input.success) return res.status(400).json({ error: 'Enter a comment of 1 to 300 characters.' });
    const comment = await prisma.communityComment.create({
      data: { postId: req.params.id, authorId: req.viewer.userId, text: input.data },
      select: { id: true, text: true, author: { select: publicFields } },
    });
    res.status(201).json({ comment });
  }));

  router.delete('/posts/:id', limit, signedIn, handle(async (req, res) => {
    const { count } = await prisma.communityPost.deleteMany({ where: { id: req.params.id, authorId: req.viewer.userId } });
    if (!count) return res.status(404).json({ error: 'This post could not be deleted.' });
    res.sendStatus(204);
  }));

  return router;
}
