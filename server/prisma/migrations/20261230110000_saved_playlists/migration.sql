-- Saved queue playlists: a signed-in listener can save a room queue
-- under a name and add it to a later room in one tap.
CREATE TABLE "SavedPlaylist" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "tracks" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SavedPlaylist_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SavedPlaylist_userId_createdAt_idx" ON "SavedPlaylist"("userId", "createdAt");
ALTER TABLE "SavedPlaylist" ADD CONSTRAINT "SavedPlaylist_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "AccountProfile"("userId")
  ON DELETE CASCADE ON UPDATE CASCADE;
