ALTER TABLE "AccountProfile" ADD COLUMN "emailAlerts" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "lastActiveAt" TIMESTAMP(3);
CREATE TABLE "OfflineEmail" (
  id BIGSERIAL PRIMARY KEY,
  "recipientId" TEXT NOT NULL REFERENCES "AccountProfile"("userId") ON DELETE CASCADE,
  kind TEXT NOT NULL,
  "eventAt" TIMESTAMP(3) NOT NULL,
  "nextAttempt" TIMESTAMP(3) NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX "OfflineEmail_nextAttempt_idx" ON "OfflineEmail"("nextAttempt");
ALTER TABLE "OfflineEmail" ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION duet_queue_offline_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recipient TEXT; actor TEXT; event_at TIMESTAMP(3) ;
BEGIN
  event_at := COALESCE((to_jsonb(NEW)->>'createdAt')::timestamp, CURRENT_TIMESTAMP);
  IF TG_TABLE_NAME = 'AdminNotice' THEN
    IF NEW.active THEN
      INSERT INTO "OfflineEmail" ("recipientId",kind,"eventAt","nextAttempt")
        SELECT "userId", 'announcement', event_at, event_at FROM "AccountProfile"
        WHERE "emailAlerts" AND ("lastActiveAt" IS NULL OR "lastActiveAt" < event_at - interval '90 seconds');
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'ProfileFollow' THEN
    recipient := NEW."targetId"; actor := NEW."followerId";
  ELSIF TG_TABLE_NAME IN ('CommunityLike','CommunityComment') THEN
    SELECT "authorId" INTO recipient FROM "CommunityPost" WHERE id = NEW."postId" AND NOT hidden;
    actor := COALESCE(to_jsonb(NEW)->>'userId', to_jsonb(NEW)->>'authorId');
  ELSE
    recipient := NEW."recipientId"; actor := NEW."senderId";
    IF TG_TABLE_NAME = 'SongDedication' THEN event_at := NEW."deliverAt"; END IF;
  END IF;
  IF recipient IS DISTINCT FROM actor THEN
    INSERT INTO "OfflineEmail" ("recipientId",kind,"eventAt","nextAttempt")
      SELECT "userId", TG_ARGV[0], event_at, event_at FROM "AccountProfile"
      WHERE "userId" = recipient AND "emailAlerts"
        AND ("lastActiveAt" IS NULL OR "lastActiveAt" < event_at - interval '90 seconds');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER duet_email AFTER INSERT ON "ProfileFollow" FOR EACH ROW EXECUTE FUNCTION duet_queue_offline_email('follow');
CREATE TRIGGER duet_email AFTER INSERT ON "CommunityLike" FOR EACH ROW EXECUTE FUNCTION duet_queue_offline_email('like');
CREATE TRIGGER duet_email AFTER INSERT ON "CommunityComment" FOR EACH ROW EXECUTE FUNCTION duet_queue_offline_email('comment');
CREATE TRIGGER duet_email AFTER INSERT ON "CommunityMessage" FOR EACH ROW EXECUTE FUNCTION duet_queue_offline_email('message');
CREATE TRIGGER duet_email AFTER INSERT ON "RoomInvite" FOR EACH ROW EXECUTE FUNCTION duet_queue_offline_email('invite');
CREATE TRIGGER duet_email AFTER INSERT ON "SongDedication" FOR EACH ROW EXECUTE FUNCTION duet_queue_offline_email('dedication');
CREATE TRIGGER duet_email AFTER INSERT ON "AdminNotice" FOR EACH ROW EXECUTE FUNCTION duet_queue_offline_email('announcement');

ALTER TABLE "PartyReminder" ADD COLUMN "accountId" TEXT;
CREATE FUNCTION duet_queue_party_email() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "OfflineEmail" ("recipientId",kind,"eventAt","nextAttempt")
    SELECT DISTINCT p."userId", CASE WHEN NEW."reminderStartSent" THEN 'partyStart' ELSE 'partySoon' END,
      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM "PartyReminder" r JOIN "AccountProfile" p ON p."userId" = r."accountId"
    WHERE r."roomId" = NEW."roomId" AND p."emailAlerts"
      AND (p."lastActiveAt" IS NULL OR p."lastActiveAt" < CURRENT_TIMESTAMP - interval '90 seconds');
  RETURN NEW;
END $$;
CREATE TRIGGER duet_party_email AFTER UPDATE ON "ScheduledParty" FOR EACH ROW
  WHEN ((NEW."reminder15Sent" AND NOT OLD."reminder15Sent") OR (NEW."reminderStartSent" AND NOT OLD."reminderStartSent"))
  EXECUTE FUNCTION duet_queue_party_email();
