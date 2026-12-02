ALTER TABLE "CommunityPhoto" ADD COLUMN "contentType" TEXT NOT NULL DEFAULT 'image/webp';
CREATE TABLE "CommunitySave" (
    "postId" TEXT NOT NULL REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "AccountProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("postId", "userId")
);
CREATE INDEX "CommunitySave_userId_createdAt_idx" ON "CommunitySave"("userId", "createdAt");
