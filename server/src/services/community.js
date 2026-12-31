import { registerVocalCoach } from './vocalCoach.js';
import { CHAT_MEDIA_LIMITS, formatMediaMB, readDmMediaLimits, validateChatMedia } from './chatMediaValidation.js';
import { readInbox } from './inboxRead.js';
import { readFeed } from './feedRead.js';
import { timed } from './readTiming.js';
import { registerMusicFriends } from './musicFriends.js';
import { pageResult, parsePage } from './pagination.js';
import { activityReadKey, activityReadMap, appendActivityReadKey, isActivityEntryRead } from './activityRead.js';
import { featureFlags } from './featureFlags.js';
import express from 'express';
import rateLimit from 'express-rate-limit';
import sharp from 'sharp';
import { z } from 'zod';
import { trackSchema } from '../validators/events.js';

const photoLimit = 8 * 1024 * 1024;
const videoLimit = 16 * 1024 * 1024;
const imageTypes = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
const publicFields = { handle: true, username: true, name: true, avatar: true, bio: true, genres: true };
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
// Browsers serialize textarea line breaks as CRLF in multipart requests.
const caption = z.string().transform(value => value.replace(/\r\n?/g, '\n').trim()).pipe(z.string().max(500));
const postInput = z.object({ text: caption, song: songInput.optional() });
const commentInput = z.string().trim().min(1).max(300);
// Batch D (D3): one client-generated key per user intent, reused on
// retry. Optional so older clients keep working (they just get the
// old at-least-once behaviour).
const clientKeyInput = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/).optional();
const parseClientKey = (value) => {
  const parsed = clientKeyInput.safeParse(value ?? undefined);
  return parsed.success ? parsed.data : null; // null = invalid, undefined = absent
};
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
    photo: { select: { contentType: true } },
    _count: { select: { likes: true, comments: true } },
    ...(viewer && { saves: { where: { userId: viewer.userId }, select: { postId: true } }, likes: { where: { userId: viewer.userId }, select: { userId: true }, take: 1 } }),
  };
}

function showPost(post) {
  return {
    id: post.id, text: post.text, song: post.song, createdAt: post.createdAt,
    author: authorSummary(post.author), hasPhoto: post.photo?.contentType === 'image/webp', hasVideo: post.photo?.contentType === 'video/mp4', saved: Boolean(post.saves?.length),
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

async function readVideo(file) {
  if (file?.type !== 'video/mp4' || file.size < 24 || file.size > videoLimit) return null;
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.toString('ascii', 4, 8) !== 'ftyp') return null;
  const boxes = new Set();
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    const size = bytes.readUInt32BE(offset) || bytes.length - offset;
    if (size < 8 || size > bytes.length - offset) return null;
    boxes.add(bytes.toString('ascii', offset + 4, offset + 8));
    offset += size;
  }
  return offset === bytes.length && boxes.has('moov') && boxes.has('mdat') ? bytes : null;
}

export function createCommunity(prisma, accounts, liveRooms = () => [], isRoomMember = () => false, flags = featureFlags(), store, notifyInbox = () => {}, push = null) {
  // FCM push fan-out (Android killed-app notifications). Fire-and-forget:
  // a push failure must never fail the DM/follow/like that triggered it.
  const pushNotify = (userId, kind, data) => {
    try { void push?.notifyEvent?.(userId, kind, data)?.catch?.(() => {}); } catch { /* push is best-effort */ }
  };
  const actorOf = (viewer) => ({ actorName: viewer.name, handle: viewer.handle, avatar: viewer.avatar });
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
  // Keep the existing ORM paths for rollback and clients without raw SQL.
  async function optimized(key, run) {
    if (process.env[key] === '0' || typeof prisma.$queryRaw !== 'function') return null;
    try { return await run(); }
    catch (error) {
      console.warn('Community read fallback', key, error.code || 'unknown');
      return null;
    }
  }
  const getViewer = async (req) => {
    const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    const account = token && await timed(req, 'auth', () => accounts?.authenticate(token));
    return account ? timed(req, 'profile', () => prisma.accountProfile.findUnique({ where: { userId: account.id }, select: { userId: true, postingRestricted: true, ...publicFields } })) : null;
  };
  const signedIn = handle(async (req, res, next) => {
    req.viewer = await getViewer(req);
    if (!req.viewer) return res.status(401).json({ error: 'Sign in and save your listener profile to take part.' });
    next();
  });
  const byHandle = (handle, select) => prisma.accountProfile.findUnique({ where: { handle }, select });
  const readUpload = express.raw({ type: 'multipart/form-data', limit: videoLimit + 16384, inflate: false });

  router.use(['/posts', '/saved'], flags.guard('community'));
  router.use('/inbox', flags.guard('messages'));
  router.use(['/friends', '/presence', '/taste', '/dedications'], flags.guard('friends'));
  router.use('/dedications', flags.guard('dedications'));
  registerVocalCoach({ router, signedIn, handle, limit });
  registerMusicFriends({ router, prisma, store, liveRooms, signedIn, flags, limit, handle, songInput });

  router.get('/me', handle(async (req, res) => {
    const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    const account = token && await accounts?.authenticate(token);
    const result = account && await prisma.accountProfile.findUnique({
      where: { userId: account.id },
      select: { ...publicFields, color: true, _count: { select: { posts: true, followers: true, following: true } } },
    });
    if (!result) return res.json({ profile: null });
    const { _count, ...profile } = result;
    res.json({ profile: { ...profile, counts: _count } });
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
      const page = parsePage(req.query, 50);
      if (!page) return res.sendStatus(400);
      const owned = viewer?.userId === target.userId;
      const publicRooms = new Map((await flags.enabled('live') ? liveRooms() : []).map((room) => [room.roomCode, room]));
      const found = await prisma.communityHostedRoom.findMany({
        where: { hostId: target.userId, ...(!owned && { code: { in: [...publicRooms.keys()] } }) },
        orderBy: [{ createdAt: 'desc' }, { code: 'desc' }], skip: page.offset, take: page.limit + 1,
      });
      const { rows: rooms, hasMore } = pageResult(found, page);
      return res.json({ rooms: rooms.map(({ code, name, createdAt }) => ({
        name: publicRooms.get(code)?.roomName ?? name, createdAt, code: publicRooms.has(code) ? code : null,
      })), hasMore, offset: page.offset, limit: page.limit });
    }
    if (kind !== 'followers' && kind !== 'following') return res.sendStatus(404);
    const page = parsePage(req.query, 100);
    if (!page) return res.sendStatus(400);
    const isFollowers = kind === 'followers';
    const person = isFollowers ? 'follower' : 'target';
    const found = await prisma.profileFollow.findMany({
      where: { [isFollowers ? 'targetId' : 'followerId']: target.userId },
      select: { [person]: { select: authorFields(viewer) } },
      orderBy: [{ createdAt: 'desc' }, { followerId: 'desc' }, { targetId: 'desc' }],
      skip: page.offset, take: page.limit + 1,
    });
    const { rows: follows, hasMore } = pageResult(found, page);
    res.json({ profiles: follows.map((entry) => authorSummary(entry[person])),
      hasMore, offset: page.offset, limit: page.limit });
  }));

  router.put('/profiles/:handle/follow', limit, signedIn, flags.guard('friends'), handle(async (req, res) => {
    const action = followInput.safeParse(req.body?.action);
    const target = await byHandle(req.params.handle, { userId: true });
    if (!target) return res.status(404).json({ error: 'This profile could not be found.' });
    if (!action.success || target.userId === req.viewer.userId) return res.status(400).json({ error: 'Choose an action for another listener.' });
    const key = { followerId: req.viewer.userId, targetId: target.userId };
    const where = { followerId_targetId: key };
    const alreadyFollowing = action.data === 'follow'
      ? await prisma.profileFollow.findUnique({ where, select: { followerId: true } }) : null;
    if (action.data === 'unfollow') await prisma.profileFollow.deleteMany({ where: key });
    if (action.data === 'follow') await prisma.profileFollow.upsert({ where, create: key, update: {} });
    if (action.data === 'follow' && !alreadyFollowing) {
      pushNotify(target.userId, 'follow', actorOf(req.viewer));
    }
    if (action.data === 'mute' || action.data === 'unmute') {
      await prisma.profileFollow.updateMany({ where: key, data: { muted: action.data === 'mute' } });
    }
    const saved = await prisma.profileFollow.findUnique({ where });
    res.json({ following: Boolean(saved), muted: Boolean(saved?.muted) });
  }));

  const messageFields = {
    id: true,
    senderId: true,
    text: true,
    createdAt: true,
    readAt: true,
    replyToId: true,
    replyTo: {
      select: {
        id: true,
        senderId: true,
        text: true,
        sender: { select: { name: true, handle: true } },
        media: { select: { kind: true } },
      },
    },
    media: { select: { id: true, kind: true, contentType: true } },
  };
  const messageSummary = ({ senderId, recipientId, replyTo, ...message }, viewerId) => ({
    ...message,
    mine: senderId === viewerId,
    ...(replyTo && {
      replyTo: {
        id: replyTo.id,
        senderName: replyTo.sender?.name || 'Listener',
        text: (replyTo.text || '').slice(0, 140),
        mediaKind: replyTo.media?.kind || null,
        mine: replyTo.senderId === viewerId,
      },
    }),
  });
  const messagePair = (first, second) => ({
    OR: [{ senderId: first, recipientId: second }, { senderId: second, recipientId: first }],
  });
  const messagePeer = (handle) => byHandle(handle, { userId: true, ...publicFields });

  const dmMediaLimits = readDmMediaLimits();
  const readDmMediaUsage = async (userId) => {
    if (typeof prisma.$queryRaw !== 'function') {
      return { userUsedBytes: 0, globalUsedBytes: 0 };
    }
    const [userRows, globalRows] = await Promise.all([
      prisma.$queryRaw`
        SELECT COALESCE(SUM(octet_length(mm."bytes")), 0)::bigint AS total
        FROM "CommunityMessageMedia" mm
        JOIN "CommunityMessage" m ON m."id" = mm."messageId"
        WHERE m."senderId" = ${userId}
      `,
      prisma.$queryRaw`
        SELECT COALESCE(SUM(octet_length("bytes")), 0)::bigint AS total
        FROM "CommunityMessageMedia"
      `,
    ]);
    return {
      userUsedBytes: Number(userRows?.[0]?.total ?? 0),
      globalUsedBytes: Number(globalRows?.[0]?.total ?? 0),
    };
  };

  router.get('/inbox/media-quota', signedIn, handle(async (req, res) => {
    const { userUsedBytes, globalUsedBytes } = await readDmMediaUsage(req.viewer.userId);
    res.json({
      usedBytes: userUsedBytes,
      userQuotaBytes: dmMediaLimits.userQuotaBytes,
      remainingBytes: Math.max(0, dmMediaLimits.userQuotaBytes - userUsedBytes),
      imageMaxBytes: dmMediaLimits.imageMaxBytes,
      videoMaxBytes: dmMediaLimits.videoMaxBytes,
      globalFull: globalUsedBytes >= dmMediaLimits.globalQuotaBytes,
    });
  }));

  router.get('/inbox/media/:id', signedIn, handle(async (req, res) => {
    const viewerId = req.viewer.userId;
    const item = await prisma.communityMessageMedia.findUnique({
      where: { id: req.params.id },
      select: {
        contentType: true,
        bytes: true,
        message: { select: { senderId: true, recipientId: true } },
      },
    });
    if (!item || (item.message.senderId !== viewerId && item.message.recipientId !== viewerId)) {
      return res.sendStatus(404);
    }
    const buf = Buffer.isBuffer(item.bytes) ? item.bytes : Buffer.from(item.bytes);
    const total = buf.length;
    res.set({
      'Cache-Control': 'private, max-age=3600',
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
      }).send(buf.subarray(start, end + 1));
    }
    return res.set('Content-Length', String(total)).send(buf);
  }));

  router.get('/inbox', signedIn, handle(async (req, res) => {
    const page = parsePage(req.query, 50);
    if (!page) return res.sendStatus(400);
    const viewerId = req.viewer.userId;
    // One extra thread beyond the page proves hasMore without a count query.
    const window = page.offset + page.limit + 1;
    const fast = await optimized('DUET_SQL_INBOX', () => timed(req, 'inbox', () => readInbox(prisma, viewerId, window)));
    if (fast) return res.json({ threads: fast.slice(page.offset, page.offset + page.limit),
      hasMore: fast.length > page.offset + page.limit, offset: page.offset, limit: page.limit });
    const [sent, received, unread] = await timed(req, 'inbox', () => Promise.all([
      prisma.communityMessage.findMany({
        where: { senderId: viewerId }, distinct: ['recipientId'], orderBy: latest, take: window,
        select: { ...messageFields, recipientId: true, recipient: { select: publicFields } },
      }),
      prisma.communityMessage.findMany({
        where: { recipientId: viewerId }, distinct: ['senderId'], orderBy: latest, take: window,
        select: { ...messageFields, sender: { select: publicFields } },
      }),
      prisma.communityMessage.groupBy({
        by: ['senderId'], where: { recipientId: viewerId, readAt: null },
      }),
    ]));
    const unreadFrom = new Set(unread.map(({ senderId }) => senderId));
    const threads = new Map();
    const recent = [...sent, ...received].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
    for (const { recipient, sender, recipientId, ...message } of recent) {
      const peer = recipient || sender;
      if (!threads.has(peer.handle)) threads.set(peer.handle, {
        peer, last: messageSummary(message, viewerId), unread: unreadFrom.has(sender ? message.senderId : recipientId),
      });
    }
    const all = [...threads.values()];
    res.json({ threads: all.slice(page.offset, page.offset + page.limit),
      hasMore: all.length > page.offset + page.limit, offset: page.offset, limit: page.limit });
  }));

  router.get('/inbox/:handle', signedIn, handle(async (req, res) => {
    const target = await messagePeer(req.params.handle);
    const viewerId = req.viewer.userId;
    if (!target || target.userId === viewerId) return res.status(404).json({ error: 'This listener could not be found.' });
    const page = parsePage(req.query, 50);
    if (!page) return res.sendStatus(400);
    const { userId, ...peer } = target;
    const found = await timed(req, 'messages', () => prisma.communityMessage.findMany({
      where: messagePair(viewerId, userId), select: messageFields, orderBy: latest,
      skip: page.offset, take: page.limit + 1,
    }));
    const { rows: messages, hasMore } = pageResult(found, page);
    const following = messages.length || page.offset > 0 || await prisma.profileFollow.findUnique({
      where: { followerId_targetId: { followerId: viewerId, targetId: userId } }, select: { followerId: true },
    });
    res.json({ peer, messages: messages.reverse().map((message) => messageSummary(message, viewerId)),
      canSend: Boolean(following), hasMore, offset: page.offset, limit: page.limit });
  }));

  router.post('/inbox/:handle', limit, signedIn, (req, res, next) => (
    req.is('multipart/form-data')
      ? readUpload(req, res, (error) => {
          if (error) {
            return res.status(error.status === 413 ? 413 : 400).json({
              error: `Choose an image up to ${formatMediaMB(dmMediaLimits.imageMaxBytes)} or a video up to ${formatMediaMB(dmMediaLimits.videoMaxBytes)}.`,
            });
          }
          next();
        })
      : next()
  ), handle(async (req, res) => {
    let rawText = req.body?.text ?? '';
    let rawReplyToId = req.body?.replyToId;
    let rawClientKey = req.body?.clientKey ?? req.get('Idempotency-Key');
    let mediaRecord = null;

    if (req.is('multipart/form-data')) {
      try {
        const form = await new Response(req.body, { headers: { 'Content-Type': req.get('Content-Type') } }).formData();
        rawText = String(form.get('text') ?? '');
        rawReplyToId = form.get('replyToId') ? String(form.get('replyToId')) : undefined;
        rawClientKey = form.get('clientKey') ? String(form.get('clientKey')) : rawClientKey;
        const file = form.get('media');
        if (file && typeof file.arrayBuffer === 'function') {
          const buf = Buffer.from(await file.arrayBuffer());
          const checked = validateChatMedia(buf, dmMediaLimits);
          if (!checked.ok) {
            return res.status(checked.code === 'MEDIA_TOO_LARGE' ? 413 : 400).json({
              error: checked.error,
              ...(checked.code && { code: checked.code }),
            });
          }
          mediaRecord = { kind: checked.kind, contentType: checked.contentType, bytes: buf };
        }
      } catch {
        return res.status(400).json({ error: 'Could not read attachment. Choose the image or video again.' });
      }
    }

    const input = z.string().trim().max(1000).safeParse(rawText);
    if (!input.success || (!input.data && !mediaRecord)) {
      return res.status(400).json({ error: 'Enter a message (up to 1,000 characters) or attach an image or video.' });
    }
    const clientKey = parseClientKey(rawClientKey);
    if (clientKey === null) return res.status(400).json({ error: 'Invalid message key. Try again.' });
    const target = await messagePeer(req.params.handle);
    const senderId = req.viewer.userId;
    if (!target || target.userId === senderId) return res.status(404).json({ error: 'This listener could not be found.' });
    const recipientId = target.userId;
    const [following, existing] = await Promise.all([
      prisma.profileFollow.findUnique({
        where: { followerId_targetId: { followerId: senderId, targetId: recipientId } }, select: { followerId: true },
      }),
      prisma.communityMessage.findFirst({ where: messagePair(senderId, recipientId), select: { id: true } }),
    ]);
    if (!following && !existing) return res.status(403).json({ error: 'Follow this listener to start a conversation.' });

    if (mediaRecord) {
      const { userUsedBytes, globalUsedBytes } = await readDmMediaUsage(senderId);
      if (userUsedBytes + mediaRecord.bytes.length > dmMediaLimits.userQuotaBytes) {
        const remainingBytes = Math.max(0, dmMediaLimits.userQuotaBytes - userUsedBytes);
        return res.status(413).json({
          code: 'DM_MEDIA_USER_QUOTA',
          error: `DM media quota reached: ${formatMediaMB(userUsedBytes)} of ${formatMediaMB(dmMediaLimits.userQuotaBytes)} used (${formatMediaMB(remainingBytes)} left). Send a text message instead.`,
          usedBytes: userUsedBytes,
          quotaBytes: dmMediaLimits.userQuotaBytes,
          remainingBytes,
        });
      }
      if (globalUsedBytes + mediaRecord.bytes.length > dmMediaLimits.globalQuotaBytes) {
        return res.status(507).json({
          code: 'DM_MEDIA_STORAGE_FULL',
          error: 'DM media storage is temporarily full to protect database space. Please send a text message or try again later.',
        });
      }
    }

    let validReplyToId = null;
    if (typeof rawReplyToId === 'string' && rawReplyToId.trim()) {
      const targetReply = await prisma.communityMessage.findFirst({
        where: { id: rawReplyToId.trim(), ...messagePair(senderId, recipientId) },
        select: { id: true },
      });
      if (!targetReply) return res.status(400).json({ error: 'Original message could not be found in this conversation.' });
      validReplyToId = targetReply.id;
    }

    let message;
    try {
      message = await prisma.communityMessage.create({
        data: {
          senderId,
          recipientId,
          text: input.data,
          ...(validReplyToId && { replyToId: validReplyToId }),
          ...(clientKey && { clientKey }),
          ...(mediaRecord && { media: { create: mediaRecord } }),
        },
        select: { ...messageFields, recipientId: true },
      });
    } catch (error) {
      if (!clientKey || error?.code !== 'P2002') throw error;
      message = await prisma.communityMessage.findUnique({
        where: { senderId_clientKey: { senderId, clientKey } },
        select: { ...messageFields, recipientId: true },
      });
      if (!message) throw error;
      if (message.recipientId !== recipientId) {
        return res.status(409).json({ error: 'That message key was already used. Try again.' });
      }
      // Retry of an already-delivered DM: same message, no new push.
      return res.status(200).json({ message: messageSummary(message, senderId), deduplicated: true });
    }
    res.status(201).json({ message: messageSummary(message, senderId) });
    notifyInbox(recipientId);
    const pushPreview = input.data || (mediaRecord?.kind === 'video' ? 'Sent a video' : 'Sent an image');
    pushNotify(recipientId, 'message', {
      name: req.viewer.name, handle: req.viewer.handle, avatar: req.viewer.avatar,
      text: pushPreview, messageId: message.id, createdAt: message.createdAt,
    });
  }));

  router.put('/inbox/:handle/read', signedIn, handle(async (req, res) => {
    const target = await messagePeer(req.params.handle);
    const recipientId = req.viewer.userId;
    if (!target || typeof req.body?.through !== 'string') return res.status(400).json({ error: 'Choose a received message.' });
    const senderId = target.userId;
    const boundary = await prisma.communityMessage.findFirst({
      where: { id: req.body.through, senderId, recipientId }, select: { createdAt: true, id: true },
    });
    if (!boundary) return res.status(404).json({ error: 'This message could not be found.' });
    await prisma.communityMessage.updateMany({
      where: {
        senderId, recipientId, readAt: null,
        OR: [{ createdAt: { lt: boundary.createdAt } }, { createdAt: boundary.createdAt, id: { lte: boundary.id } }],
      },
      data: { readAt: new Date() },
    });
    res.sendStatus(204);
  }));

  router.post('/room-invites', limit, signedIn, flags.guard('invites'), handle(async (req, res) => {
    const input = z.object({
      roomCode: z.string().regex(/^[A-Z2-9]{6}$/), sessionToken: z.string().min(32).max(256),
      recipient: z.string().min(1).max(100),
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Choose a room and listener.' });
    const { roomCode, sessionToken, recipient } = input.data;
    if (!isRoomMember(roomCode, sessionToken)) return res.status(403).json({ error: 'Reconnect to the room before inviting friends.' });
    const friend = await byHandle(recipient, { userId: true });
    const senderId = req.viewer.userId;
    if (!friend || !await prisma.profileFollow.findUnique({
      where: { followerId_targetId: { followerId: senderId, targetId: friend.userId } },
    })) return res.status(403).json({ error: 'Choose someone you follow.' });
    // Collapse rapid double taps. Allow a fresh invitation immediately after clearing.
    const written = await prisma.$executeRaw`
      INSERT INTO "RoomInvite" ("senderId", "recipientId", "roomCode", "createdAt")
      VALUES (${senderId}, ${friend.userId}, ${roomCode}, clock_timestamp() AT TIME ZONE 'UTC')
      ON CONFLICT ("senderId", "recipientId", "roomCode") DO UPDATE
        SET "createdAt" = GREATEST(EXCLUDED."createdAt", "RoomInvite"."createdAt" + interval '1 millisecond')
        WHERE "RoomInvite"."createdAt" <= EXCLUDED."createdAt" - interval '30 seconds'
           OR "RoomInvite"."createdAt" <= (SELECT "activityClearedAt" FROM "AccountProfile" WHERE "userId" = ${friend.userId})
    `;
    // written=0 means the 30s double-tap collapse swallowed it: no push.
    if (written > 0) {
      pushNotify(friend.userId, 'roomInvite', { ...actorOf(req.viewer), roomCode });
    }
    if (req.query.receipt === '1') return res.json({ sent: written > 0 });
    res.sendStatus(204);
  }));

  router.get('/activity', signedIn, handle(async (req, res) => {
    const page = parsePage(req.query, 50);
    if (!page) return res.sendStatus(400);
    // Merged from six sources: each must supply enough rows to fill the
    // requested window. Bounded at 1001 rows/source; deeper offsets return
    // an empty page rather than scanning unbounded history.
    const window = Math.min(page.offset + page.limit + 1, 1001);
    const userId = req.viewer.userId;
    const switches = await flags.read();
    const [profile, follows, likes, comments, invites, dedications] = await Promise.all([
      prisma.accountProfile.findUnique({ where: { userId }, select: { activitySeenAt: true, activityClearedAt: true, activityReadEntryKeys: true } }),
      switches.friends === false ? [] : prisma.profileFollow.findMany({
        where: { targetId: userId }, orderBy: { createdAt: 'desc' }, take: window,
        select: { createdAt: true, follower: { select: publicFields } },
      }),
      switches.community === false ? [] : prisma.communityLike.findMany({
        where: { post: { authorId: userId, hidden: false }, userId: { not: userId } }, orderBy: { createdAt: 'desc' }, take: window,
        select: { createdAt: true, postId: true, userId: true },
      }),
      switches.community === false ? [] : prisma.communityComment.findMany({
        where: { post: { authorId: userId, hidden: false }, authorId: { not: userId } }, orderBy: latest, take: window,
        select: { id: true, text: true, createdAt: true, postId: true, author: { select: publicFields } },
      }),
      switches.invites === false ? [] : prisma.roomInvite.findMany({
        where: { recipientId: userId }, orderBy: { createdAt: 'desc' }, take: window,
        select: { roomCode: true, createdAt: true, sender: { select: publicFields } },
      }),
      switches.friends === false || switches.dedications === false ? [] : prisma.songDedication.findMany({
        where: { recipientId: userId, deliverAt: { lte: new Date() } }, orderBy: { deliverAt: 'desc' }, take: window,
        select: { id: true, deliverAt: true, sender: { select: publicFields } },
      }),
    ]);
    const actors = new Map((await prisma.accountProfile.findMany({
      where: { userId: { in: [...new Set(likes.map((like) => like.userId))] } },
      select: { userId: true, ...publicFields },
    })).map(({ userId: actorId, ...actor }) => [actorId, actor]));
    const notices = await prisma.adminNotice.findMany({ where: { active: true }, orderBy: latest, take: 10 });
    const entries = [
      ...dedications.map(({ id, sender, deliverAt }) => ({ id, actor: sender, createdAt: deliverAt, type: 'dedication' })),
      ...notices.map(({ id, text, createdAt }) => ({ id, text, createdAt, type: 'announcement', actor: { name: 'Duet' } })),
      ...invites.map(({ roomCode, createdAt, sender }) => ({
        id: 'invite-' + roomCode + '-' + sender.handle, actor: sender, roomCode, createdAt, type: 'roomInvite',
      })),
      ...follows.map(({ follower, createdAt }) => ({ id: 'follow-' + follower.handle, type: 'follow', actor: follower, createdAt })),
      ...likes.filter((like) => actors.has(like.userId)).map(({ userId: actorId, ...like }) => ({
        ...like, id: 'like-' + like.postId + '-' + actors.get(actorId).handle, type: 'like', actor: actors.get(actorId),
      })),
      ...comments.map(({ author, ...comment }) => ({ ...comment, type: 'comment', actor: author })),
    ].filter(entry => !profile?.activityClearedAt || entry.createdAt > profile.activityClearedAt)
      .sort((a, b) => b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)));
    const slice = entries.slice(page.offset, page.offset + page.limit);
    const readMap = activityReadMap(profile?.activityReadEntryKeys);
    res.json({ entries: slice.map((entry) => ({ ...entry,
      unread: (!profile?.activitySeenAt || entry.createdAt > profile.activitySeenAt)
        && !isActivityEntryRead(entry, readMap) })),
      hasMore: entries.length > page.offset + page.limit, offset: page.offset, limit: page.limit });
  }));

  router.delete('/activity', signedIn, handle(async (req, res) => {
    const input = z.string().datetime().safeParse(req.body?.through);
    if (!input.success) return res.sendStatus(400);
    const through = new Date(Math.min(Date.now(), Date.parse(input.data)));
    await prisma.accountProfile.updateMany({
      where: { userId: req.viewer.userId, OR: [{ activityClearedAt: null }, { activityClearedAt: { lt: through } }] },
      data: { activityClearedAt: through, activityReadEntryKeys: [] },
    });
    res.sendStatus(204);
  }));

  router.put('/activity/read', signedIn, handle(async (req, res) => {
    // Single tapped entry: { entryId, createdAt } marks only that
    // entry read. { through } remains mark-all-read (watermark).
    if (req.body?.entryId !== undefined || req.body?.createdAt !== undefined) {
      const created = z.string().datetime().safeParse(req.body?.createdAt);
      const key = created.success
        ? activityReadKey(req.body?.entryId,
            new Date(Math.min(Date.now(), Date.parse(created.data))))
        : null;
      if (!key) return res.status(400).json({ error: 'Choose a valid activity entry.' });
      const profile = await prisma.accountProfile.findUnique({
        where: { userId: req.viewer.userId },
        select: { activityReadEntryKeys: true },
      });
      await prisma.accountProfile.updateMany({
        where: { userId: req.viewer.userId },
        data: { activityReadEntryKeys: appendActivityReadKey(profile?.activityReadEntryKeys, key) },
      });
      return res.sendStatus(204);
    }
    const input = z.string().datetime().safeParse(req.body?.through);
    if (!input.success) return res.status(400).json({ error: 'Choose a valid activity timestamp.' });
    const through = new Date(Math.min(Date.now(), Date.parse(input.data)));
    await prisma.accountProfile.updateMany({
      where: { userId: req.viewer.userId, OR: [{ activitySeenAt: null }, { activitySeenAt: { lt: through } }] },
      // The watermark covers every stored key, so the list resets.
      data: { activitySeenAt: through, activityReadEntryKeys: [] },
    });
    res.sendStatus(204);
  }));

  router.get('/search', handle(async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    if (!query || query === '@') return res.json({ people: [], posts: [] });
    const username = query.replace(/^@/, '').toLowerCase();
    const exact = /^[a-z0-9][a-z0-9_]{2,23}$/.test(username)
      ? prisma.accountProfile.findUnique({ where: { username }, select: publicFields }) : null;
    if (query.startsWith('@')) {
      const person = await exact;
      return res.json({ people: person ? [person] : [], posts: [] });
    }
    const contains = value => ({ contains: value.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' });
    const [person, people, posts] = await Promise.all([
      exact,
      prisma.accountProfile.findMany({
        where: { OR: [{ name: contains(query) }, { username: contains(username) }] },
        select: publicFields, orderBy: [{ name: 'asc' }, { handle: 'asc' }], take: 20,
      }),
      Promise.all([getViewer(req), flags.enabled('community')]).then(async ([viewer, enabled]) => {
        if (!enabled) return [];
        const results = await optimized('DUET_SQL_FEED', () =>
          readFeed(prisma, viewer?.userId, false, null, 20, contains(query).contains));
        if (results) return results;
        return prisma.communityPost.findMany({
          where: { hidden: false, text: contains(query),
            ...(viewer && { author: { followers: { none: { followerId: viewer.userId, muted: true } } } }) },
          select: postFields(viewer), orderBy: latest, take: 20,
        });
      }),
    ]);
    const ranked = person ? [person, ...people.filter(row => row.handle !== person.handle)] : people;
    res.json({ people: ranked.slice(0, 20), posts: posts.map(showPost) });
  }));

  router.get('/posts', handle(async (req, res) => {
    const viewer = await getViewer(req);
    const where = req.query.author ? { author: { handle: String(req.query.author) } }
      : req.query.feed === 'following' ? { author: { followers: { some: { followerId: viewer?.userId ?? '', muted: false } } } }
      : viewer ? { author: { followers: { none: { followerId: viewer.userId, muted: true } } } } : {};
    where.hidden = false;
    if (req.query.preview === 'lobby') {
      const posts = await prisma.communityPost.findMany({ where, orderBy: latest, take: 3,
        select: { id: true, text: true, song: true, author: { select: { name: true } }, photo: { select: { contentType: true } } },
      });
      return res.json({ posts: posts.map(({ photo, ...post }) => ({ ...post,
        hasPhoto: photo?.contentType === 'image/webp', hasVideo: photo?.contentType === 'video/mp4' })) });
    }
    // Leave older clients and author pages on their existing 50-item contract.
    if (req.query.pageSize !== undefined) {
      const size = Number(req.query.pageSize);
      if (!Number.isInteger(size) || size < 1 || size > 50) return res.sendStatus(400);
      let cursor;
      if (req.query.before || req.query.beforeId) {
        const before = new Date(String(req.query.before));
        const id = req.query.beforeId;
        if (!Number.isFinite(+before) || typeof id !== 'string' || !id || id.length > 100) return res.sendStatus(400);
        cursor = { createdAt: before, id };
        // The date/id pair remains valid when a previous page's last post is removed.
        where.OR = [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: id } }];
      }
      const eligible = !req.query.author && ['for-you', 'following'].includes(req.query.feed);
      const rows = await timed(req, 'posts', async () => {
        if (eligible) {
          const page = await optimized('DUET_SQL_FEED', () =>
            readFeed(prisma, viewer?.userId, req.query.feed === 'following', cursor, size));
          if (page) return page;
        }
        return prisma.communityPost.findMany({ where, orderBy: latest, select: postFields(viewer), take: size + 1 });
      });
      const result = { posts: rows.slice(0, size).map(showPost), hasMore: rows.length > size };
      if (req.query.includeViewer === '1' && !req.query.before && req.query.feed) {
        result.viewer = viewer ? { handle: viewer.handle, name: viewer.name, avatar: viewer.avatar } : null;
      }
      res.json(result);
      return;
    }
    const page = parsePage(req.query, 50);
    if (!page) return res.sendStatus(400);
    const found = await prisma.communityPost.findMany({ where, orderBy: latest, select: postFields(viewer),
      skip: page.offset, take: page.limit + 1 });
    const { rows: records, hasMore } = pageResult(found, page);
    res.json({ posts: records.map(showPost), hasMore, offset: page.offset, limit: page.limit });
  }));

  router.use('/posts/:id', handle(async (req, res, next) => {
    if (req.method === 'DELETE') return next();
    const post = await prisma.communityPost.findUnique({ where: { id: req.params.id }, select: { hidden: true } });
    if (!post || post.hidden) return res.sendStatus(404);
    next();
  }));
  router.post('/posts/:id/report', limit, signedIn, handle(async (req, res) => {
    const reason = z.string().trim().min(1).max(500).safeParse(req.body?.reason);
    if (!reason.success) return res.status(400).json({ error: 'Enter a reason for your report.' });
    const key = { postId: req.params.id, reporterId: req.viewer.userId };
    await prisma.adminReport.upsert({ where: { postId_reporterId: key }, create: { ...key, reason: reason.data }, update: {} });
    res.sendStatus(204);
  }));
  router.get('/posts/:id', handle(async (req, res) => {
    const post = await prisma.communityPost.findUnique({ where: { id: req.params.id }, select: postFields(await getViewer(req)) });
    if (!post) return res.status(404).json({ error: 'This post could not be found.' });
    res.json({ posts: [showPost(post)] });
  }));

  const canPublish = (req, res, next) => {
    if (req.viewer.postingRestricted) return res.status(403).json({ error: 'Posting and commenting are restricted for this account.' });
    next();
  };
  router.post('/posts', limit, signedIn, flags.guard('posting'), canPublish, (req, res, next) => readUpload(req, res, (error) => {
    if (error) return res.status(error.status === 413 ? 413 : 400).json({ error: 'Choose a photo up to 8 MB or an MP4 video up to 16 MB.' });
    next();
  }), handle(async (req, res) => {
    let fields = req.body;
    let bytes;
    let contentType = 'image/webp';
    if (req.is('multipart/form-data')) {
      try {
        const form = await new Response(req.body, { headers: { 'Content-Type': req.get('Content-Type') } }).formData();
        fields = { text: form.get('text') ?? '', song: form.get('song') ? JSON.parse(form.get('song')) : undefined,
          clientKey: form.get('clientKey') ?? undefined };
        if (form.has('video')) {
          if (!await flags.enabled('video')) return res.status(403).json({ error: 'Video uploads are currently disabled.' });
          contentType = 'video/mp4';
          bytes = await readVideo(form.get('video'));
          if (!bytes) return res.status(400).json({ error: 'Choose an MP4 video up to 16 MB.' });
        } else {
          bytes = await readPhoto(form.get('photo'));
        }
      } catch {
        return res.status(400).json({ error: 'Couldn’t read the attachment. Choose the photo or video again.' });
      }
      if (!bytes) return res.status(400).json({ error: 'Choose a JPG, PNG, or WebP photo under 8 MB.' });
    }
    const input = postInput.safeParse(fields);
    if (!input.success || (!input.data.text && !input.data.song && !bytes)) {
      return res.status(400).json({ error: 'Add a photo, video, song or caption. Captions can be up to 500 characters.' });
    }
    const clientKey = parseClientKey(fields?.clientKey ?? req.get('Idempotency-Key'));
    if (clientKey === null) return res.status(400).json({ error: 'Invalid post key. Try again.' });
    let post;
    try {
      post = await prisma.communityPost.create({
        data: { ...input.data, authorId: req.viewer.userId, ...(clientKey && { clientKey }),
          ...(bytes && { photo: { create: { bytes, contentType } } }) },
        select: postFields(req.viewer),
      });
    } catch (error) {
      if (!clientKey || error?.code !== 'P2002') throw error;
      post = await prisma.communityPost.findUnique({
        where: { authorId_clientKey: { authorId: req.viewer.userId, clientKey } },
        select: postFields(req.viewer),
      });
      if (!post) throw error;
      return res.status(200).json({ post: showPost(post), deduplicated: true });
    }
    res.status(201).json({ post: showPost(post) });
  }));

  router.get('/posts/:id/photo', handle(async (req, res) => {
    const photo = await prisma.communityPhoto.findUnique({ where: { postId: req.params.id } });
    if (!photo) return res.sendStatus(404);
    const bytes = Buffer.from(photo.bytes);
    res.set({ 'Content-Type': photo.contentType, 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes' });
    if (req.headers.range && photo.contentType === 'video/mp4') {
      const ranges = req.range(bytes.length);
      if (ranges === -1) return res.status(416).set('Content-Range', 'bytes */' + bytes.length).end();
      if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
        const { start, end } = ranges[0];
        return res.status(206).set('Content-Range', `bytes ${start}-${end}/${bytes.length}`).send(bytes.subarray(start, end + 1));
      }
    }
    res.send(bytes);
  }));

  router.get('/saved', signedIn, handle(async (req, res) => {
    const { before, postId } = req.query;
    const where = { userId: req.viewer.userId, post: { hidden: false } };
    if (before !== undefined || postId !== undefined) {
      if (typeof before !== 'string' || before.length > 32 || !Number.isFinite(Date.parse(before))
          || typeof postId !== 'string' || !postId.length || postId.length > 128) return res.sendStatus(400);
      const createdAt = new Date(before);
      where.OR = [{ createdAt: { lt: createdAt } }, { createdAt, postId: { lt: postId } }];
    }
    const pageSize = 24;
    const rows = await prisma.communitySave.findMany({ where, take: pageSize + 1,
      orderBy: [{ createdAt: 'desc' }, { postId: 'desc' }],
      select: { createdAt: true, postId: true, post: { select: postFields(req.viewer) } } });
    const last = rows[pageSize - 1];
    res.json({ posts: rows.slice(0, pageSize).map(({ post }) => showPost(post)),
      next: rows.length > pageSize ? { before: last.createdAt, postId: last.postId } : null });
  }));

  router.put('/posts/:id/save', limit, signedIn, handle(async (req, res) => {
    if (typeof req.body?.saved !== 'boolean') return res.sendStatus(400);
    const key = { userId: req.viewer.userId, postId: req.params.id };
    if (req.body.saved) await prisma.communitySave.createMany({ data: [key], skipDuplicates: true });
    else await prisma.communitySave.deleteMany({ where: key });
    res.json({ saved: req.body.saved });
  }));

  router.put('/posts/:id/like', limit, signedIn, handle(async (req, res) => {
    if (typeof req.body?.liked !== 'boolean') return res.sendStatus(400);
    const data = { postId: req.params.id, userId: req.viewer.userId };
    let created = 0;
    if (req.body.liked) {
      created = (await prisma.communityLike.createMany({ data: [data], skipDuplicates: true })).count;
    } else await prisma.communityLike.deleteMany({ where: data });
    const post = await prisma.communityPost.findUnique({
      where: { id: req.params.id }, select: { ...postFields(req.viewer), authorId: true },
    });
    // Only a genuinely new like pushes (re-like after unlike counts again,
    // matching the activity feed); never notify your own post.
    if (created > 0 && post && post.authorId !== req.viewer.userId) {
      pushNotify(post.authorId, 'like', { ...actorOf(req.viewer), postId: req.params.id });
    }
    if (!post) return res.status(404).json({ error: 'This post could not be found.' });
    res.json({ post: showPost(post) });
  }));

  router.get('/posts/:id/comments', handle(async (req, res) => {
    const page = parsePage(req.query, 50);
    if (!page) return res.sendStatus(400);
    const found = await prisma.communityComment.findMany({
      where: { postId: req.params.id }, orderBy: latest, skip: page.offset, take: page.limit + 1,
      select: { id: true, text: true, createdAt: true, author: { select: publicFields } },
    });
    const { rows: comments, hasMore } = pageResult(found, page);
    res.json({ comments, hasMore, offset: page.offset, limit: page.limit });
  }));

  router.post('/posts/:id/comments', limit, signedIn, flags.guard('posting'), canPublish, handle(async (req, res) => {
    const input = commentInput.safeParse(req.body?.text);
    if (!input.success) return res.status(400).json({ error: 'Enter a comment of 1 to 300 characters.' });
    const clientKey = parseClientKey(req.body?.clientKey ?? req.get('Idempotency-Key'));
    if (clientKey === null) return res.status(400).json({ error: 'Invalid comment key. Try again.' });
    const commentSelect = { id: true, postId: true, text: true, createdAt: true, author: { select: publicFields } };
    let comment;
    try {
      comment = await prisma.communityComment.create({
        data: { postId: req.params.id, authorId: req.viewer.userId, text: input.data, ...(clientKey && { clientKey }) },
        select: commentSelect,
      });
    } catch (error) {
      if (!clientKey || error?.code !== 'P2002') throw error;
      comment = await prisma.communityComment.findUnique({
        where: { authorId_clientKey: { authorId: req.viewer.userId, clientKey } },
        select: commentSelect,
      });
      if (!comment) throw error;
      if (comment.postId !== req.params.id) {
        return res.status(409).json({ error: 'That comment key was already used. Try again.' });
      }
      const { postId, ...shown } = comment;
      return res.status(200).json({ comment: shown, deduplicated: true });
    }
    const { postId: _postId, ...shownComment } = comment;
    res.status(201).json({ comment: shownComment });
    const post = await prisma.communityPost.findUnique({
      where: { id: req.params.id }, select: { authorId: true },
    }).catch(() => null);
    if (post && post.authorId !== req.viewer.userId) {
      pushNotify(post.authorId, 'comment', {
        ...actorOf(req.viewer), postId: req.params.id, text: input.data,
        entryId: comment.id, createdAt: comment.createdAt,
      });
    }
  }));

  router.delete('/posts/:id', limit, signedIn, handle(async (req, res) => {
    const { count } = await prisma.communityPost.deleteMany({ where: { id: req.params.id, authorId: req.viewer.userId } });
    if (!count) return res.status(404).json({ error: 'This post could not be deleted.' });
    res.sendStatus(204);
  }));

  return router;
}
