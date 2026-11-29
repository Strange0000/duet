CREATE TABLE "SimilarTrackCache" (
  "trackKey" TEXT NOT NULL,
  "similar" JSONB NOT NULL,
  "matches" JSONB,
  "tracks" JSONB,
  CONSTRAINT "SimilarTrackCache_pkey" PRIMARY KEY ("trackKey")
);
