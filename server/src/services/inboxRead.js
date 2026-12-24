import { Prisma } from '@prisma/client';

// Preserve the two per-direction peer windows of the Prisma reader (50 by
// default; larger when the caller pages deeper, M8). The final cross-
// direction tie break uses Node localeCompare, just like the original.
export function inboxStatement(viewerId, window = 50) {
  // For each direction the newest 512 messages often cover 50 peers.
  // A short, complete sample needs no second scan. If skew hides peers,
  // compute the full result in the same statement snapshot.
  function direction(owner, other) {
    return Prisma.sql`
      WITH sample AS MATERIALIZED (
        SELECT id, "createdAt", ${other} AS peer
        FROM "CommunityMessage" WHERE ${owner} = ${viewerId}
        ORDER BY "createdAt" DESC, id DESC LIMIT 512
      ), winners AS MATERIALIZED (
        SELECT DISTINCT ON (peer) * FROM sample
        ORDER BY peer, "createdAt" DESC, id DESC
      ), enough AS (
        SELECT (SELECT count(*) FROM sample) < 512 OR
               (SELECT count(*) FROM winners) >= ${window} AS ok
      )
      SELECT * FROM winners WHERE (SELECT ok FROM enough)
      UNION ALL
      (SELECT DISTINCT ON (${other}) id, "createdAt", ${other} AS peer
         FROM "CommunityMessage"
        WHERE ${owner} = ${viewerId} AND NOT (SELECT ok FROM enough)
        ORDER BY ${other}, "createdAt" DESC, id DESC)
    `;
  }
  const sender = Prisma.sql`"senderId"`;
  const recipient = Prisma.sql`"recipientId"`;
  return Prisma.sql`
    WITH outbound AS (
      ${direction(sender, recipient)}
    ), inbound AS (
      ${direction(recipient, sender)}
    ), recent AS (
      (SELECT * FROM outbound ORDER BY "createdAt" DESC, id DESC LIMIT ${window})
      UNION ALL
      (SELECT * FROM inbound ORDER BY "createdAt" DESC, id DESC LIMIT ${window})
    )
    SELECT m.id, m.text, m."createdAt", m."readAt", m."senderId" = ${viewerId} AS mine,
           p.handle, p.username, p.name, p.avatar, p.bio, COALESCE(p.genres, ARRAY[]::text[]) AS genres,
           EXISTS (SELECT 1 FROM "CommunityMessage" u
             WHERE u."senderId" = r.peer AND u."recipientId" = ${viewerId}
             AND u."readAt" IS NULL) AS unread
    FROM recent r
    JOIN "CommunityMessage" m ON r.id = m.id
    JOIN "AccountProfile" p ON r.peer = p."userId"
  `;
}

export async function readInbox(prisma, viewerId, window = 50) {
  const rows = await prisma.$queryRaw(inboxStatement(viewerId, window));
  rows.sort((a,b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  const threads = new Map();
  for (const {id, text, createdAt, readAt, mine, unread, ...peer} of rows) {
    if (!threads.has(peer.handle)) {
      threads.set(peer.handle, {peer, last:{id, text, createdAt, readAt, mine}, unread});
      if (threads.size === window) break;
    }
  }
  return [...threads.values()];
}
