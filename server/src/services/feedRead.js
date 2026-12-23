import { Prisma } from '@prisma/client';

// For paged feeds and text search. Resolve eligibility before LIMIT and
// restrict counts and viewer-specific lookups to this page in one snapshot.
export function feedStatement(viewerId, following, cursor, size, search = null) {
  const viewer = viewerId ?? null;
  const eligibility = following ? Prisma.sql`
    AND EXISTS (SELECT 1 FROM "ProfileFollow" f WHERE f."targetId"=p."authorId"
      AND f."followerId"=${viewer} AND NOT f.muted)` : viewer ? Prisma.sql`
    AND NOT EXISTS (SELECT 1 FROM "ProfileFollow" f WHERE f."targetId"=p."authorId"
      AND f."followerId"=${viewer} AND f.muted)` : Prisma.empty;
  const textFilter = search === null ? Prisma.empty : Prisma.sql`AND p.text ILIKE ${'%' + search + '%'}`;
  const older = cursor ? Prisma.sql`
    AND (p."createdAt",p.id) < (${cursor.createdAt}::timestamp,${cursor.id})` : Prisma.empty;
  return Prisma.sql`
    WITH page AS MATERIALIZED (
      SELECT p.id, p."createdAt", p.text, p.song, p."authorId"
      FROM "CommunityPost" p
      WHERE p.hidden=false ${eligibility} ${older} ${textFilter}
      ORDER BY p."createdAt" DESC, p.id DESC LIMIT ${search === null ? size + 1 : size}
    )
    SELECT p.id,p."createdAt",p.text,p.song,
      a.handle,a.username,a.name,a.avatar,a.bio,COALESCE(a.genres,ARRAY[]::text[]) AS genres,
      f.muted, media."contentType",
      (SELECT count(*)::integer FROM "CommunityLike" l WHERE l."postId"=p.id) AS "likeCount",
      (SELECT count(*)::integer FROM "CommunityComment" c WHERE c."postId"=p.id) AS "commentCount",
      EXISTS (SELECT 1 FROM "CommunityLike" l WHERE l."postId"=p.id AND l."userId"=${viewer}) AS liked,
      EXISTS (SELECT 1 FROM "CommunitySave" s WHERE s."postId"=p.id AND s."userId"=${viewer}) AS saved
    FROM page p
    JOIN "AccountProfile" a ON a."userId"=p."authorId"
    LEFT JOIN "CommunityPhoto" media ON media."postId"=p.id
    LEFT JOIN "ProfileFollow" f ON f."targetId"=p."authorId" AND f."followerId"=${viewer}
    ORDER BY p."createdAt" DESC,p.id DESC
  `;
}

export async function readFeed(prisma, viewerId, following, cursor, size, search = null) {
  if (!viewerId && following) return [];
  const rows = await prisma.$queryRaw(feedStatement(viewerId, following, cursor, size, search));
  return rows.map(({id,createdAt,text,song,muted,contentType,likeCount,commentCount,liked,saved,
    handle,username,name,avatar,bio,genres}) => ({
    id, createdAt, text, song,
    author: {handle,username,name,avatar,bio,genres,followers: muted == null ? [] : [{muted}]},
    photo: contentType ? {contentType} : null,
    _count: { likes:likeCount, comments:commentCount },
    likes: liked ? [true] : [], saves: saved ? [true] : [],
  }));
}
