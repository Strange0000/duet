CREATE TABLE "SpotifyTrackMatch" (
    "spotifyId" TEXT NOT NULL,
    "metadataKey" TEXT NOT NULL,
    "track" JSONB NOT NULL,
    CONSTRAINT "SpotifyTrackMatch_pkey" PRIMARY KEY ("spotifyId")
);
CREATE INDEX "SpotifyTrackMatch_metadataKey_idx" ON "SpotifyTrackMatch"("metadataKey");
