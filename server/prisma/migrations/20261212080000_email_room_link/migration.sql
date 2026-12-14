ALTER TABLE "OfflineEmail" ADD COLUMN "roomCode" TEXT;

-- Snapshot the code at insert time. One listener can receive multiple invites at once.
CREATE FUNCTION duet_queue_invite_email() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "OfflineEmail" ("recipientId", kind, "eventAt", "nextAttempt", "roomCode")
    SELECT "userId", 'invite', NEW."createdAt", NEW."createdAt", NEW."roomCode"
    FROM "AccountProfile"
    WHERE "userId" = NEW."recipientId" AND "userId" <> NEW."senderId" AND "emailAlerts"
      AND ("lastActiveAt" IS NULL OR "lastActiveAt" < NEW."createdAt" - interval '90 seconds');
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER duet_email AFTER INSERT ON "RoomInvite"
  FOR EACH ROW EXECUTE FUNCTION duet_queue_invite_email();
