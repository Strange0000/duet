CREATE TABLE "AdminAudit" (
  "id" TEXT PRIMARY KEY,
  "actorId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "target" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AdminAudit_createdAt_idx" ON "AdminAudit" ("createdAt");

ALTER TABLE "AccountProfile" ADD COLUMN "postingRestricted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CommunityPost" ADD COLUMN "hidden" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "AdminRole" ("userId" TEXT PRIMARY KEY, "role" TEXT NOT NULL);
CREATE TABLE "AdminReport" (
  "id" TEXT PRIMARY KEY, "postId" TEXT NOT NULL, "reporterId" TEXT NOT NULL,
  "reason" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'Open',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "AdminReport_postId_reporterId_key" ON "AdminReport" ("postId", "reporterId");
CREATE TABLE "AdminNotice" (
  "id" TEXT PRIMARY KEY, "text" TEXT NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
