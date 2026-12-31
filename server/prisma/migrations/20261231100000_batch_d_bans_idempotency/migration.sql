-- Batch D (1.0.28 backend):
-- 1) Room bans + per-creator room cap survive restarts. bannedKeys holds
--    only hashed keys (ip:/acct:/tok: digests); creatorKey is likewise a
--    hashed ip:/acct:/party: key. No raw account ids or IPs are stored.
ALTER TABLE "Room" ADD COLUMN "bannedKeys" JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE "Room" ADD COLUMN "creatorKey" TEXT;

-- 2) Client idempotency keys for DM / post / comment / saved playlist.
--    Nullable: old clients send none (Postgres treats NULLs as distinct,
--    so legacy rows never collide). New clients send one key per user
--    intent and reuse it on retry, so a timeout + retry returns the
--    first row instead of creating a duplicate.
ALTER TABLE "CommunityMessage" ADD COLUMN "clientKey" TEXT;
CREATE UNIQUE INDEX "CommunityMessage_senderId_clientKey_key"
  ON "CommunityMessage"("senderId", "clientKey");
ALTER TABLE "CommunityPost" ADD COLUMN "clientKey" TEXT;
CREATE UNIQUE INDEX "CommunityPost_authorId_clientKey_key"
  ON "CommunityPost"("authorId", "clientKey");
ALTER TABLE "CommunityComment" ADD COLUMN "clientKey" TEXT;
CREATE UNIQUE INDEX "CommunityComment_authorId_clientKey_key"
  ON "CommunityComment"("authorId", "clientKey");
ALTER TABLE "SavedPlaylist" ADD COLUMN "clientKey" TEXT;
CREATE UNIQUE INDEX "SavedPlaylist_userId_clientKey_key"
  ON "SavedPlaylist"("userId", "clientKey");
ALTER TABLE "RoomMember" ADD COLUMN "banKeys" JSONB NOT NULL DEFAULT '[]'::jsonb;
