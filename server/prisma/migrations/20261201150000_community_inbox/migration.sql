ALTER TABLE "AccountProfile" ADD COLUMN "activitySeenAt" TIMESTAMP(3);
ALTER TABLE "CommunityLike" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE "CommunityMessage" (
    "id" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),
    CONSTRAINT "CommunityMessage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommunityMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "AccountProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CommunityMessage_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "AccountProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CommunityMessage_senderId_createdAt_idx" ON "CommunityMessage"("senderId", "createdAt");
CREATE INDEX "CommunityMessage_recipientId_createdAt_idx" ON "CommunityMessage"("recipientId", "createdAt");
CREATE INDEX "CommunityMessage_senderId_recipientId_createdAt_idx" ON "CommunityMessage"("senderId", "recipientId", "createdAt");
