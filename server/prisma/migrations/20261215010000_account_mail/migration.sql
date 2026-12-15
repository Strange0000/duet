BEGIN;
-- Only a first insert queues the welcome. Profile edits never re-send it.
CREATE FUNCTION duet_welcome_listener() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_at TIMESTAMP(3) := CURRENT_TIMESTAMP AT TIME ZONE 'UTC';
BEGIN
  INSERT INTO "OfflineEmail" ("recipientId", kind, "eventAt", "nextAttempt")
    VALUES (NEW."userId", 'welcome', event_at, event_at);
  RETURN NEW;
END $$;
CREATE TRIGGER duet_welcome AFTER INSERT ON "AccountProfile"
  FOR EACH ROW WHEN (NEW."emailAlerts") EXECUTE FUNCTION duet_welcome_listener();

CREATE OR REPLACE FUNCTION duet_queue_offline_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recipient TEXT; actor TEXT; event_at TIMESTAMP(3) ;
BEGIN
  event_at := COALESCE((to_jsonb(NEW)->>'createdAt')::timestamp, CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  IF TG_TABLE_NAME = 'AdminNotice' THEN
    IF NEW.active THEN
      INSERT INTO "OfflineEmail" ("recipientId",kind,"eventAt","nextAttempt","sourceId","actorId")
        SELECT "userId", 'announcement', event_at, event_at, NEW.id, NULL FROM "AccountProfile"
        WHERE "emailAlerts";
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
    INSERT INTO "OfflineEmail" ("recipientId",kind,"eventAt","nextAttempt","sourceId","actorId")
      SELECT "userId", TG_ARGV[0], event_at,
        CASE WHEN TG_ARGV[0] = 'message' THEN event_at + interval '90 seconds' ELSE event_at END,
        COALESCE(to_jsonb(NEW)->>'id', to_jsonb(NEW)->>'postId'), actor FROM "AccountProfile"
      WHERE "userId" = recipient AND "emailAlerts"
        AND (TG_ARGV[0] NOT IN ('like', 'follow') OR "lastActiveAt" IS NULL OR "lastActiveAt" < event_at - interval '90 seconds');
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION duet_queue_invite_email() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "OfflineEmail" ("recipientId",kind,"eventAt","nextAttempt","roomCode","actorId")
    SELECT "userId", 'invite', NEW."createdAt", NEW."createdAt", NEW."roomCode", NEW."senderId"
    FROM "AccountProfile"
    WHERE "userId" = NEW."recipientId" AND "userId" <> NEW."senderId" AND "emailAlerts";
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION duet_queue_party_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_at TIMESTAMP(3) := CURRENT_TIMESTAMP AT TIME ZONE 'UTC';
BEGIN
  INSERT INTO "OfflineEmail" ("recipientId",kind,"eventAt","nextAttempt","roomCode")
    SELECT DISTINCT p."userId", CASE WHEN NEW."reminderStartSent" THEN 'partyStart' ELSE 'partySoon' END,
      event_at, event_at, NEW."roomId"
    FROM "PartyReminder" r JOIN "AccountProfile" p ON p."userId" = r."accountId"
    WHERE r."roomId" = NEW."roomId" AND p."emailAlerts";
  RETURN NEW;
END $$;
COMMIT;
