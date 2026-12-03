CREATE TABLE "RoomInvite" (
  "senderId" TEXT NOT NULL REFERENCES "AccountProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  "recipientId" TEXT NOT NULL REFERENCES "AccountProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  "roomCode" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("senderId", "recipientId", "roomCode")
);
CREATE INDEX "RoomInvite_recipientId_createdAt_idx" ON "RoomInvite" ("recipientId", "createdAt");
