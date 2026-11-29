CREATE TABLE "LyricsCache" (
    "trackKey" TEXT NOT NULL,
    "lrc" TEXT,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LyricsCache_pkey" PRIMARY KEY ("trackKey")
);
