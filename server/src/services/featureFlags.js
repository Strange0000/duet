import { timed } from './readTiming.js';
export const featureLabels = Object.freeze({
  community: 'Community feed and saved posts',
  friends: 'Friends and friend requests',
  dedications: 'Song dedications',
  posting: 'Community posts and comments',
  video: 'Video uploads',
  messages: 'Direct messages',
  offlineEmails: 'Email notifications',
  invites: 'In-app room invitations',
  scheduling: 'Scheduling new rooms',
  live: 'Public live room directory',
  tracks: 'Trending tracks page',
  history: 'Listening history page',
  recap: 'Monthly recap',
  voice: 'Joining room voice chat',
});

export function featureFlags(db) {
  async function read() {
    if (!db) return {};
    const rows = await db.siteFeature.findMany({ select: { key: true, enabled: true } });
    return Object.fromEntries(rows.filter(row => Object.hasOwn(featureLabels, row.key))
      .map(row => [row.key, row.enabled]));
  }

  async function enabled(key) {
    if (!db) return true;
    return (await db.siteFeature.findUnique({ where: { key }, select: { enabled: true } }))?.enabled !== false;
  }

  function guard(key, method) {
    return async (req, res, next) => {
      if (method && req.method !== method) return next();
      try {
        if (await timed(req, 'guard', () => enabled(key))) return next();
        return res.status(403).json({ error: featureLabels[key] + ' is currently unavailable.' });
      } catch {
        return res.status(503).json({ error: 'Feature settings are temporarily unavailable.' });
      }
    };
  }
  return { read, enabled, guard };
}
