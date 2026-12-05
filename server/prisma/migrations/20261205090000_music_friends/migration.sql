CREATE TABLE "SongDedication" (
  "id" TEXT PRIMARY KEY,
  "senderId" TEXT NOT NULL REFERENCES "AccountProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  "recipientId" TEXT NOT NULL REFERENCES "AccountProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  "song" JSONB NOT NULL,
  "note" TEXT NOT NULL,
  "startSec" INTEGER NOT NULL,
  "deliverAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "saved" BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX "SongDedication_recipientId_deliverAt_idx" ON "SongDedication"("recipientId","deliverAt");
CREATE INDEX "SongDedication_senderId_deliverAt_idx" ON "SongDedication"("senderId","deliverAt");
