-- Tapping one notification marks only that entry read, not every older
-- one. Activity entries are synthesised (follow/like/comment/invite/
-- dedication/notice), so individually-read entries are stored as
-- "entryId@entryCreatedAt" keys on the profile; the activitySeenAt
-- watermark remains the mark-all-read mechanism.
ALTER TABLE "AccountProfile" ADD COLUMN "activityReadEntryKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
