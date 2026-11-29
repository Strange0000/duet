-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "roomCode" TEXT NOT NULL,
    "roomName" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,
    "memberNames" TEXT[],
    "deviceKeys" TEXT[],

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Play" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "artist" TEXT NOT NULL,
    "playedAt" TIMESTAMP(3) NOT NULL,
    "secondsListened" INTEGER NOT NULL,
    "finished" BOOLEAN NOT NULL,
    "track" JSONB NOT NULL,
    "deviceKeys" TEXT[],

    CONSTRAINT "Play_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Session_startedAt_idx" ON "Session"("startedAt");

-- CreateIndex
CREATE INDEX "Play_sessionId_playedAt_idx" ON "Play"("sessionId", "playedAt");

-- AddForeignKey
ALTER TABLE "Play" ADD CONSTRAINT "Play_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
