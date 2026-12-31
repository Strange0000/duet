-- Additive migration: add reply-to threading and persistent image/video attachments to personal DMs.
ALTER TABLE "CommunityMessage"
  ADD COLUMN IF NOT EXISTS "replyToId" TEXT;

CREATE INDEX IF NOT EXISTS "CommunityMessage_replyToId_idx"
  ON "CommunityMessage"("replyToId");

DO $$ BEGIN
  ALTER TABLE "CommunityMessage"
    ADD CONSTRAINT "CommunityMessage_replyToId_fkey"
    FOREIGN KEY ("replyToId") REFERENCES "CommunityMessage"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "CommunityMessageMedia" (
  "id" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "bytes" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommunityMessageMedia_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CommunityMessageMedia_messageId_fkey"
    FOREIGN KEY ("messageId") REFERENCES "CommunityMessage"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "CommunityMessageMedia_messageId_key"
  ON "CommunityMessageMedia"("messageId");
