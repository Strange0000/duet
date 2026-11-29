CREATE TABLE "SongNote" (
  "id" TEXT PRIMARY KEY,
  "roomId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "trackKey" TEXT NOT NULL,
  "second" INTEGER NOT NULL,
  "text" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "authorName" TEXT NOT NULL,
  "authorColor" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "SongNote_roomId_trackKey_idx" ON "SongNote"("roomId", "trackKey");
CREATE INDEX "SongNote_sessionId_idx" ON "SongNote"("sessionId");
