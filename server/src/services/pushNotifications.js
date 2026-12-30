import express from 'express';
import rateLimit from 'express-rate-limit';
import { createSign } from 'node:crypto';
import { z } from 'zod';

// Firebase Cloud Messaging push (Android 1.0.5).
//
// Why FID, not the classic registration token: Google deprecated FCM
// registration tokens (getToken/onNewToken) in favour of the Firebase
// Installation ID (FID) — new apps cannot onboard the token APIs after
// 2027-01-01 and they stop working 2027-09-29. The Android app therefore
// registers with firebase_messaging_installation_id_enabled=true and sends
// us its FID; we store it in PushDevice.token and target it with the
// HTTP v1 `fid` field. Same storage/API shape, future-proof identifier.
//
// Credentials: FIREBASE_SERVICE_ACCOUNT_JSON on Render only (the whole
// service-account JSON). The project id is derived from that JSON. When
// the env var is missing or invalid the sender no-ops with one log line
// and never breaks the request/socket flow that triggered it — killed-app
// push simply stays off until Sumit finishes the Firebase setup.
//
// Payloads are data-only so the native side (DuetMessagingService) builds
// the notification through the existing DuetNotifications channels/design,
// applies the per-type toggles synced to native prefs, and keeps
// lock-screen privacy (VISIBILITY_PRIVATE + public version).
//
// Dedupe: notificationKey uses the exact same key scheme as the JS
// builders in src/services/androidNotifications.js (dm:<handle>:<id>,
// social:<entryId>, event:<id>, join:<requestId>). Native hashes it with
// the same algorithm as notificationId(), so a socket/polling notification
// and its FCM twin replace each other in the shade instead of doubling.

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const MAX_DEVICES_PER_USER = 10;

export const pushDeviceInput = z.object({
  // FID today; the pattern also accepts a classic FCM token (contains ':')
  // so the endpoint does not need to change if Google's identifier does.
  token: z.string().trim().min(10).max(512).regex(/^[A-Za-z0-9_\-:.]+$/),
  platform: z.enum(['android']).default('android'),
});

/** Parse + validate the service-account JSON. Null when unusable. */
export function parseServiceAccount(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    const projectId = typeof parsed?.project_id === 'string' ? parsed.project_id.trim() : '';
    const clientEmail = typeof parsed?.client_email === 'string' ? parsed.client_email.trim() : '';
    const privateKey = typeof parsed?.private_key === 'string'
      ? parsed.private_key.replace(/\\n/g, '\n') : '';
    if (!projectId || !clientEmail || !privateKey.includes('PRIVATE KEY')) return null;
    const tokenUri = typeof parsed?.token_uri === 'string' && parsed.token_uri.startsWith('https://')
      ? parsed.token_uri : DEFAULT_TOKEN_URI;
    return { projectId, clientEmail, privateKey, tokenUri };
  } catch {
    return null;
  }
}

const base64url = (value) => Buffer.from(value).toString('base64url');

/** Signed service-account JWT for the OAuth2 token exchange. */
export function serviceAccountJwt(account, nowMs = Date.now()) {
  const iat = Math.floor(nowMs / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({
    iss: account.clientEmail,
    scope: FCM_SCOPE,
    aud: account.tokenUri,
    iat,
    exp: iat + 3600,
  }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const signature = signer.sign(account.privateKey).toString('base64url');
  return `${header}.${claims}.${signature}`;
}

/**
 * Data payload for one event kind. Mirrors buildNotificationPayload() in
 * src/services/androidNotifications.js — same titles, channels, routes and
 * notificationKey scheme — but flat strings for FCM `data`.
 */
export function pushEventData(kind, data = {}) {
  const actor = data.actorName || data.name || 'Someone';
  const createdAt = data.createdAt
    ? new Date(data.createdAt).toISOString() : new Date().toISOString();
  const base = { type: kind, createdAt };
  switch (kind) {
    case 'message':
      return {
        ...base, toggle: 'messages', channel: 'duet_messages_v2',
        notificationKey: `dm:${data.handle}:${data.messageId ?? ''}`,
        title: data.name || 'New message',
        body: String(data.text || 'Sent you a message').slice(0, 500),
        subText: data.handle ? `@${data.handle}` : 'Duet message',
        route: data.handle ? `/messages?to=${encodeURIComponent(data.handle)}` : '/messages',
        handle: data.handle || '', messageId: data.messageId || '',
        avatar: httpAvatar(data.avatar),
      };
    case 'follow':
      return {
        ...base, toggle: 'followers', channel: 'duet_social_v2',
        notificationKey: `social:follow-${data.handle}`,
        entryId: `follow-${data.handle}`,
        title: `${actor} started following you`,
        body: 'Tap to view', subText: 'Duet',
        route: data.handle ? `/profile/${encodeURIComponent(data.handle)}` : '/notifications',
        handle: data.handle || '', avatar: httpAvatar(data.avatar),
      };
    case 'like':
      return {
        ...base, toggle: 'likes', channel: 'duet_social_v2',
        notificationKey: `social:like-${data.postId}-${data.handle}`,
        entryId: `like-${data.postId}-${data.handle}`,
        title: `${actor} liked your post`,
        body: 'Tap to view', subText: 'Duet',
        route: data.postId ? `/community?post=${encodeURIComponent(data.postId)}` : '/notifications',
        handle: data.handle || '', postId: data.postId || '',
        avatar: httpAvatar(data.avatar),
      };
    case 'comment':
      return {
        ...base, toggle: 'comments', channel: 'duet_social_v2',
        notificationKey: `social:${data.entryId}`,
        entryId: data.entryId || '',
        title: `${actor} commented on your post`,
        body: String(data.text || 'Tap to view').slice(0, 500),
        subText: 'Duet',
        route: data.postId ? `/community?post=${encodeURIComponent(data.postId)}` : '/notifications',
        handle: data.handle || '', postId: data.postId || '',
        avatar: httpAvatar(data.avatar),
      };
    case 'roomInvite':
      return {
        ...base, toggle: 'invites', channel: 'duet_events_v2',
        notificationKey: `event:invite-${data.roomCode}-${data.handle}`,
        entryId: `invite-${data.roomCode}-${data.handle}`,
        title: `${actor} invited you to a room`,
        body: data.roomCode ? `Room ${data.roomCode} · tap to join` : 'Tap to join',
        subText: 'Duet event',
        route: data.roomCode ? `/room/${data.roomCode}` : '/notifications',
        handle: data.handle || '', roomCode: data.roomCode || '',
        avatar: httpAvatar(data.avatar),
      };
    case 'event':
      return {
        ...base, toggle: 'events', channel: 'duet_events_v2',
        notificationKey: `event:${data.eventId}`,
        title: data.title || 'Scheduled party',
        body: String(data.body || 'Your listening party is coming up.').slice(0, 500),
        subText: 'Duet event',
        route: data.route || (data.eventId ? `/party/${data.eventId}` : '/scheduled'),
        roomCode: data.eventId || '', avatar: '',
      };
    case 'join':
      return {
        ...base, toggle: 'join', channel: 'duet_join_requests_v2',
        notificationKey: `join:${data.requestId}`,
        title: `${actor} wants to join`,
        body: data.roomCode
          ? `Your room ${data.roomCode}${data.listening ? ` · ${data.listening} listening now` : ''}`
          : 'Tap to approve',
        subText: 'Duet join request',
        route: data.roomCode ? `/room/${data.roomCode}` : '/studio',
        requestId: data.requestId || '', roomCode: data.roomCode || '',
        avatar: httpAvatar(data.avatar),
      };
    default:
      return null;
  }
}

// Profile avatars are preset ids / upload refs, not URLs; only a real
// https URL can be shown as the notification large icon.
function httpAvatar(avatar) {
  return typeof avatar === 'string' && avatar.startsWith('https://') ? avatar : '';
}

/**
 * FCM HTTP v1 sender. No firebase-admin dependency: service-account OAuth2
 * is a signed JWT + one form POST, done with Node crypto.
 * sendToDevice never throws; it reports { ok } / { invalid } / { skipped }.
 */
export function createFcmSender({ config = {}, fetcher = fetch, now = Date.now, logger = console } = {}) {
  const account = parseServiceAccount(config.FIREBASE_SERVICE_ACCOUNT_JSON);
  let accessToken = null;
  let accessTokenExpiresAt = 0;
  let inFlightToken = null;
  let loggedUnconfigured = false;

  async function getAccessToken() {
    if (accessToken && now() < accessTokenExpiresAt - 60_000) return accessToken;
    if (inFlightToken) return inFlightToken;
    inFlightToken = (async () => {
      const response = await fetcher(account.tokenUri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: serviceAccountJwt(account, now()),
        }).toString(),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`FCM token exchange failed (${response.status})`);
      const body = await response.json();
      if (!body?.access_token) throw new Error('FCM token exchange returned no token');
      accessToken = body.access_token;
      accessTokenExpiresAt = now() + (Number(body.expires_in) || 3600) * 1000;
      return accessToken;
    })().finally(() => {
      inFlightToken = null;
    });
    return inFlightToken;
  }

  return {
    configured: Boolean(account),
    async sendToDevice(token, data) {
      if (!account) {
        if (!loggedUnconfigured) {
          loggedUnconfigured = true;
          logger.warn('FCM push is not configured (FIREBASE_SERVICE_ACCOUNT_JSON missing/invalid); killed-app notifications are off.');
        }
        return { ok: false, skipped: true };
      }
      try {
        const bearer = await getAccessToken();
        const response = await fetcher(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: {
                fid: token,
                data,
                android: { priority: 'HIGH', ttl: '86400s' },
              },
            }),
            signal: AbortSignal.timeout(8000),
          },
        );
        if (response.ok) return { ok: true };
        let errorCode = '';
        try {
          const body = await response.json();
          errorCode = body?.error?.details?.find((d) => d?.errorCode)?.errorCode
            || body?.error?.status || '';
        } catch { /* non-JSON error body */ }
        // The device is gone (uninstall / data clear / FID rotated):
        // caller prunes the stored identifier so we stop targeting it.
        const invalid = response.status === 404 || errorCode === 'UNREGISTERED';
        if (!invalid) {
          logger.warn('FCM send failed', { status: response.status, errorCode: errorCode || undefined });
        }
        return { ok: false, invalid };
      } catch (error) {
        logger.warn('FCM send did not complete', { type: error?.name });
        return { ok: false, invalid: false };
      }
    },
  };
}

/**
 * Device registry + event fan-out. `notifyEvent` is fire-and-forget safe:
 * it catches everything and never rejects into the caller's flow.
 */
export function createPushNotifications({ prisma, accounts, config = {}, fetcher = fetch, sender } = {}) {
  const fcm = sender ?? createFcmSender({ config, fetcher });
  const router = express.Router();
  const limit = rateLimit({
    windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many requests. Try again in a minute.' },
  });
  const authorized = (handler) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
      const user = token && accounts ? await accounts.authenticate(token) : null;
      if (!user) return res.status(401).json({ error: 'Sign in to continue.' });
      req.accountUser = user;
      return await handler(req, res);
    } catch {
      return res.status(503).json({ error: 'Push registration is unavailable right now.' });
    }
  };

  router.post('/register', limit, authorized(async (req, res) => {
    const input = pushDeviceInput.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'A valid push identifier is required.' });
    const userId = req.accountUser.id;
    const profile = await prisma.accountProfile.findUnique({
      where: { userId }, select: { userId: true },
    });
    if (!profile) return res.status(409).json({ error: 'Finish setting up your profile first.' });
    const { token, platform } = input.data;
    await prisma.pushDevice.upsert({
      where: { token },
      create: { userId, token, platform },
      update: { userId, platform, lastSeenAt: new Date() },
    });
    // Bound devices per account: a shared/rotated phone history must not
    // fan one event out to dozens of stale installs.
    const stale = await prisma.pushDevice.findMany({
      where: { userId }, orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
      skip: MAX_DEVICES_PER_USER, select: { id: true },
    });
    if (stale.length) {
      await prisma.pushDevice.deleteMany({ where: { id: { in: stale.map((d) => d.id) } } });
    }
    return res.json({ ok: true, pushConfigured: fcm.configured });
  }));

  router.delete('/register', limit, authorized(async (req, res) => {
    const input = pushDeviceInput.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'A valid push identifier is required.' });
    // Only the owning account can unregister its device.
    await prisma.pushDevice.deleteMany({
      where: { token: input.data.token, userId: req.accountUser.id },
    });
    return res.status(204).end();
  }));

  async function notifyEvent(userId, kind, data = {}) {
    try {
      if (!userId) return { sent: 0 };
      const payload = pushEventData(kind, data);
      if (!payload) return { sent: 0 };
      // Still call the sender once when unconfigured so the log line
      // explains why killed-app push is off; skip the DB read.
      if (!fcm.configured) {
        await fcm.sendToDevice('', payload);
        return { sent: 0, skipped: true };
      }
      const devices = await prisma.pushDevice.findMany({
        where: { userId, platform: 'android' },
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
        take: MAX_DEVICES_PER_USER,
        select: { id: true, token: true },
      });
      let sent = 0;
      await Promise.all(devices.map(async (device) => {
        const result = await fcm.sendToDevice(device.token, payload);
        if (result.ok) sent += 1;
        if (result.invalid) {
          await prisma.pushDevice.deleteMany({ where: { id: device.id } }).catch(() => {});
        }
      }));
      return { sent };
    } catch (error) {
      console.warn('Push notification fan-out failed', { type: error?.name });
      return { sent: 0 };
    }
  }

  return {
    router,
    configured: fcm.configured,
    notifyEvent,
    // Join requests: the host is whoever created the room signed in
    // (CommunityHostedRoom). A guest host has no account/devices, so
    // there is nobody to push — the in-room socket flow still applies.
    async notifyJoinRequest({ roomCode, request, listening } = {}) {
      try {
        if (!roomCode || !request?.id) return { sent: 0 };
        const hosted = await prisma.communityHostedRoom.findUnique({
          where: { code: roomCode }, select: { hostId: true },
        });
        if (!hosted?.hostId) return { sent: 0 };
        return await notifyEvent(hosted.hostId, 'join', {
          name: request.name, avatar: request.avatar,
          requestId: request.id, roomCode, listening,
        });
      } catch (error) {
        console.warn('Join-request push failed', { type: error?.name });
        return { sent: 0 };
      }
    },
  };
}
