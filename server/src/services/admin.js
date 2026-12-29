import { emailConfigured, notificationSender } from './offlineEmail.js';
import { notificationEmail } from './notificationEmail.js';
import { parseMailbox } from './gmailSender.js';
import { featureLabels } from './featureFlags.js';
import { z } from 'zod';
import express from 'express';
import rateLimit from 'express-rate-limit';

export function createAdmin({ db, accounts, store, io, flags, emailConfig = {}, emailFetch = fetch, ownerEmail, adminIds = '' }) {
  const router = express.Router();
  const allowed = new Set(adminIds.split(',').map(id => id.trim()).filter(Boolean));

  router.use(rateLimit({ windowMs: 60_000, max: 120, standardHeaders: true, legacyHeaders: false }));
  router.use(async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
      if (!token) return res.status(401).json({ error: 'Sign in with your admin account.' });
      const account = await accounts.authenticate(token);
      if (!account) return res.status(401).json({ error: 'Your session expired. Sign in again.' });
      const owner = allowed.has(account.id) || (ownerEmail && account.verified && account.email?.toLowerCase() === ownerEmail.toLowerCase());
      const grant = owner ? null : await db.adminRole.findUnique({ where: { userId: account.id } });
      req.role = owner ? 'Owner' : grant?.role;
      if (!['Owner', 'Admin', 'Moderator', 'Analyst'].includes(req.role)) return res.status(403).json({ error: 'This account does not have admin access.' });
      if (!account.secondFactor) return res.status(403).json({ mfa: true, error: 'Verify your authenticator to continue.' });
      req.adminId = account.id;
      req.verifiedEmail = account.verified ? account.email : null;
      next();
    } catch {
      res.status(503).json({ error: 'Account verification is currently unavailable.' });
    }
  });

  const latest = [{ createdAt: 'desc' }, { id: 'desc' }];
  const pages = {
    overview: async () => {
      const [profiles, posts, sessions, listening] = await Promise.all([
        db.accountProfile.count(), db.communityPost.count(), db.session.count(),
        db.play.aggregate({ _sum: { secondsListened: true } }),
      ]);
      return {
        metrics: { 'Listener profiles': profiles, 'Public rooms live': store.listLiveRooms().length,
          'Community posts': posts, 'Recorded sessions': sessions,
          'Playback hours': Math.round((listening._sum.secondsListened ?? 0) / 3600) },
        rows: store.listLiveRooms().slice(0, 50),
      };
    },
    users: async search => ({ rows: await db.accountProfile.findMany({
      where: { OR: ['name', 'handle', 'username'].map(field => ({ [field]: { contains: search.replace(/^@/, ''), mode: 'insensitive' } })) },
      orderBy: { handle: 'asc' }, take: 100,
      select: { handle: true, username: true, name: true, postingRestricted: true, _count: { select: { posts: true, followers: true } } },
    }) }),
    rooms: async search => ({ rows: store.listLiveRooms().filter(room =>
      [room.roomCode, room.roomName].some(value => value?.toLowerCase().includes(search.toLowerCase()))).slice(0, 100) }),
    community: async search => ({ rows: await db.communityPost.findMany({
      where: { OR: [{ id: search }, { text: { contains: search, mode: 'insensitive' } }, { author: { handle: { contains: search, mode: 'insensitive' } } },
        { author: { username: { contains: search.replace(/^@/, ''), mode: 'insensitive' } } }] },
      orderBy: latest, take: 100,
      select: { id: true, hidden: true, song: true, photo: { select: { contentType: true } }, text: true, createdAt: true, author: { select: { handle: true, username: true } }, _count: { select: { likes: true, comments: true } } },
    }) }),
    events: async search => ({ rows: await db.scheduledParty.findMany({
      where: { startsAt: { gte: new Date() }, title: { contains: search, mode: 'insensitive' } },
      orderBy: { startsAt: 'asc' }, take: 100, select: { title: true, startsAt: true },
    }) }),
    bugs: async (_, offset) => {
      const rows = await db.errorReport.findMany({
        orderBy: latest, skip: offset, take: 21,
        select: { id: true, description: true, version: true, platform: true, status: true, createdAt: true },
      });
      return { rows: rows.slice(0, 20), hasMore: rows.length > 20 };
    },
    reports: async () => ({ rows: await db.adminReport.findMany({ orderBy: [{ status: 'asc' }, ...latest], take: 100 }) }),
    announcements: async () => ({ rows: await db.adminNotice.findMany({ orderBy: latest, take: 100 }) }),
    features: async () => {
      const stored = await flags.read();
      return { rows: Object.entries(featureLabels).map(([key, label]) => ({ key, label, enabled: stored[key] !== false })) };
    },
    team: async () => ({ rows: await db.adminRole.findMany({ orderBy: { role: 'asc' } }) }),
    music: async () => ({ rows: await db.play.groupBy({
      by: ['title', 'artist'], _count: { id: true }, _sum: { secondsListened: true },
      orderBy: { _count: { id: 'desc' } }, take: 100,
    }) }),
    analytics: async () => ({ rows: await db.play.groupBy({
      by: ['source'], _count: { id: true }, _sum: { secondsListened: true },
      orderBy: { _count: { id: 'desc' } },
    }) }),
    emails: async () => {
      const [enabled, waiting, attempted] = await Promise.all([
        flags.enabled('offlineEmails'),
        db.offlineEmail.count({ where: { attempts: 0 } }),
        db.offlineEmail.count({ where: { attempts: { gt: 0 } } }),
      ]);
      return {
        enabled,
        metrics: {
          Provider: emailConfig.DUET_EMAIL_PROVIDER === 'gmail' ? 'Gmail' : 'Resend',
          Configuration: emailConfigured(emailConfig) ? 'Configured' : 'Incomplete',
          // Sender identity is not secret, and the owner needs to see it
          // here: for Gmail it must be the exact mailbox that authorized
          // the refresh token, or mail is rewritten/rejected as spoofed.
          From: parseMailbox(emailConfig.DUET_EMAIL_FROM)?.address ?? 'Not set',
          'Reply-To': (parseMailbox(emailConfig.DUET_EMAIL_REPLY_TO)
            ?? parseMailbox(emailConfig.DUET_EMAIL_FROM))?.address ?? 'Not set',
          'Awaiting first attempt': waiting, 'Sending or retrying': attempted,
        },
        previews: [false, true].map(approval => notificationEmail({
          origin: 'https://example.invalid', kind: 'invite', roomCode: 'TEST22',
          subject: 'Room invitation on Duet', approval,
        }).html),
      };
    },
    health: async () => {
      const started = Date.now();
      await db.$queryRaw`SELECT 1`;
      return { metrics: { API: 'Operational', PostgreSQL: 'Reachable', 'Database check': (Date.now() - started) + ' ms' } };
    },
    audit: async () => ({ rows: await db.adminAudit.findMany({ orderBy: latest, take: 100 }) }),
  };

  const permissions = {
    Analyst: ['overview', 'analytics', 'music', 'health'],
    Moderator: ['overview', 'rooms', 'users', 'community', 'reports'],
    Admin: Object.keys(pages).filter(page => !['team', 'features'].includes(page)),
    Owner: Object.keys(pages),
  };
  const actions = {
    hide: (tx, id) => tx.communityPost.update({ where: { id }, data: { hidden: true } }),
    restore: (tx, id) => tx.communityPost.update({ where: { id }, data: { hidden: false } }),
    restrict: (tx, handle) => tx.accountProfile.update({ where: { handle }, data: { postingRestricted: true } }),
    reinstate: (tx, handle) => tx.accountProfile.update({ where: { handle }, data: { postingRestricted: false } }),
    resolveBug: (tx, id) => tx.errorReport.update({ where: { id }, data: { status: 'Resolved' } }),
    reopenBug: (tx, id) => tx.errorReport.update({ where: { id }, data: { status: 'Open' } }),
    resolve: (tx, id) => tx.adminReport.update({ where: { id }, data: { status: 'Resolved' } }),
    reopen: (tx, id) => tx.adminReport.update({ where: { id }, data: { status: 'Open' } }),
    publish: (tx, text) => tx.adminNotice.create({ data: { text } }),
    withdraw: (tx, id) => tx.adminNotice.update({ where: { id }, data: { active: false } }),
    grant: (tx, userId, role) => tx.adminRole.upsert({ where: { userId }, create: { userId, role }, update: { role } }),
    revoke: (tx, userId) => tx.adminRole.delete({ where: { userId } }),
  };
  const testLimit = rateLimit({
    windowMs: 60_000, limit: 1, keyGenerator: req => req.adminId,
    standardHeaders: true, legacyHeaders: false,
    message: { error: 'Please wait a minute before sending another test.' },
  });
  router.post('/emails/test', (req, res, next) => {
    if (req.role !== 'Owner' || !z.string().email().safeParse(req.verifiedEmail).success) {
      return res.status(403).json({ error: 'A verified owner email is required.' });
    }
    if (Object.keys(req.query).length || (req.body != null && !z.object({}).strict().safeParse(req.body).success)) {
      return res.status(400).json({ error: 'The recipient and message are fixed.' });
    }
    next();
  }, testLimit, async (req, res) => {
    let audit;
    try {
      if (!emailConfigured(emailConfig)) return res.status(503).json({ error: 'Email configuration is incomplete.' });
      if (!await flags.enabled('offlineEmails')) return res.status(409).json({ error: 'Email delivery is paused.' });
      audit = await db.adminAudit.create({ data: {
        actorId: req.adminId, action: 'Requested test email', target: 'Own verified inbox',
      } });
    } catch {
      return res.status(503).json({ error: 'Could not start the delivery check.' });
    }
    let accepted = false;
    try {
      await notificationSender(emailConfig, emailFetch)(
        req.verifiedEmail, 'test', 'Duet test notification', 'test-' + audit.id
      );
      accepted = true;
    } catch { /* Never return provider errors or retry a possibly accepted request. */ }
    try {
      await db.adminAudit.update({ where: { id: audit.id },
        data: { action: accepted ? 'Test email accepted by provider' : 'Test email acceptance unconfirmed' } });
    } catch { console.warn('Could not update the test email audit entry.'); }
    if (!accepted) return res.status(502).json({ error: 'Provider acceptance is unconfirmed. Check your inbox before trying again.' });
    res.json({ accepted: true });
  });

  router.post('/actions', async (req, res) => {
    const input = z.object({
      action: z.enum([...Object.keys(actions), 'close']),
      target: z.string().trim().min(1).max(500),
      role: z.enum(['Analyst', 'Moderator', 'Admin']).optional(),
      reason: z.string().trim().min(3).max(250),
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Choose an action and provide a reason.' });
    const { action, target, role, reason } = input.data;
    const team = ['grant', 'revoke'].includes(action);
    if (req.role === 'Analyst' || (team && req.role !== 'Owner') ||
        (req.role === 'Moderator' && ['publish', 'withdraw', 'resolveBug', 'reopenBug'].includes(action))) return res.sendStatus(403);
    if (team && (!z.string().uuid().safeParse(target).success || target === req.adminId || (action === 'grant' && !role))) return res.sendStatus(400);
    const room = action === 'close' && store.getRoom(target);
    if (action === 'close' && (!room || !room.settings.isPublic || room.closed)) return res.sendStatus(404);
    try {
      await db.$transaction(async tx => {
        if (action !== 'close') await actions[action](tx, target, role);
        await tx.adminAudit.create({ data: { actorId: req.adminId, action: [action, action === 'grant' && role, reason].filter(Boolean).join(' - '), target } });
      });
      if (action === 'close' && store.getRoom(target) === room) {
        store.closeRoom(target);
        io.to(target).emit('room:closed', { reason: 'A moderator closed the room' });
      }
      res.sendStatus(204);
    } catch (error) {
      res.status(error.code === 'P2025' ? 404 : 503).json({ error: 'Refresh the page and try again.' });
    }
  });

  router.get('/users/:handle/email', async (req, res) => {
    if (req.role !== 'Owner') return res.sendStatus(403);
    try {
      const profile = await db.accountProfile.findUnique({
        where: { handle: req.params.handle }, select: { userId: true },
      });
      if (!profile) return res.sendStatus(404);
      const email = await accounts.lookupEmail(profile.userId);
      await db.adminAudit.create({ data: { actorId: req.adminId, action: 'Viewed account email', target: profile.userId } });
      res.json({ email });
    } catch {
      res.status(503).json({ error: 'Account email is temporarily unavailable.' });
    }
  });

  router.put('/features/:key', async (req, res) => {
    if (req.role !== 'Owner') return res.sendStatus(403);
    const key = req.params.key;
    const enabled = req.body?.enabled;
    if (!Object.hasOwn(featureLabels, key) || typeof enabled !== 'boolean') return res.sendStatus(400);
    try {
      await db.$transaction([
        db.siteFeature.upsert({ where: { key }, update: { enabled }, create: { key, enabled } }),
        db.adminAudit.create({ data: { actorId: req.adminId, action: enabled ? 'Enabled feature' : 'Disabled feature', target: key } }),
      ]);
      res.sendStatus(204);
    } catch {
      res.status(503).json({ error: 'Could not update the feature setting.' });
    }
  });

  router.get('/bugs/:id', async (req, res) => {
    if (!permissions[req.role].includes('bugs')) return res.sendStatus(403);
    try {
      const row = await db.errorReport.findUnique({ where: { id: req.params.id } });
      if (!row) return res.sendStatus(404);
      await db.adminAudit.create({ data: { actorId: req.adminId, action: 'Viewed bug details', target: row.id } });
      return res.json(row);
    } catch { return res.sendStatus(503); }
  });

  router.get('/:page', async (req, res) => {
    const page = req.params.page;
    if (!Object.hasOwn(pages, page)) return res.sendStatus(404);
    if (!permissions[req.role].includes(page)) return res.status(403).json({ error: 'This page requires a different role.' });
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    try {
      const offset = Number(req.query.offset ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647) return res.sendStatus(400);
      const result = await pages[page](search, offset);
      await db.adminAudit.create({ data: { actorId: req.adminId, action: 'Viewed page', target: page } });
      res.json({ ...result, role: req.role, pages: permissions[req.role] });
    } catch {
      res.status(503).json({ error: 'Admin data is temporarily unavailable.' });
    }
  });
  return router;
}

