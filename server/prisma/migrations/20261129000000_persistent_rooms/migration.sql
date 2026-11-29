-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Room" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hostId" TEXT,
    "currentDjId" TEXT,
    "settings" JSONB NOT NULL,
    "playback" JSONB NOT NULL,
    "currentQueueItemId" TEXT,
    "roomVersion" INTEGER NOT NULL,
    "processedCommands" JSONB NOT NULL,
    "chat" JSONB NOT NULL,
    "stats" JSONB NOT NULL,
    "lastPlayedTrackVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "emptySince" TIMESTAMP(3),

    CONSTRAINT "Room_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "RoomMember" (
    "roomId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sessionHash" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RoomMember_pkey" PRIMARY KEY ("roomId","id")
);

-- CreateTable
CREATE TABLE "QueueItem" (
    "roomId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "artist" TEXT NOT NULL,
    "durationSec" DOUBLE PRECISION,
    "thumbnail" TEXT,
    "addedBy" TEXT NOT NULL,
    "addedByName" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL,
    "trackDetails" JSONB NOT NULL,

    CONSTRAINT "QueueItem_pkey" PRIMARY KEY ("roomId","id")
);

-- CreateIndex
CREATE INDEX "Room_emptySince_idx" ON "Room"("emptySince");

-- CreateIndex
CREATE UNIQUE INDEX "QueueItem_roomId_position_key" ON "QueueItem"("roomId", "position");

-- AddForeignKey
ALTER TABLE "RoomMember" ADD CONSTRAINT "RoomMember_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QueueItem" ADD CONSTRAINT "QueueItem_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("code") ON DELETE CASCADE ON UPDATE CASCADE;
