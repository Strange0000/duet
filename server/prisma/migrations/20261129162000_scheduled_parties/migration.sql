CREATE TABLE "ScheduledParty" (
  "roomId" TEXT PRIMARY KEY REFERENCES "Room"("code") ON DELETE CASCADE,
  "title" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "createdBy" TEXT NOT NULL,
  "invitees" TEXT[] NOT NULL,
  "reminder15Sent" BOOLEAN NOT NULL DEFAULT false,
  "reminderStartSent" BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX "ScheduledParty_startsAt_idx" ON "ScheduledParty"("startsAt");
CREATE TABLE "PartyReminder" (
  "roomId" TEXT NOT NULL REFERENCES "ScheduledParty"("roomId") ON DELETE CASCADE,
  "deviceKey" TEXT NOT NULL,
  "subscription" JSONB,
  PRIMARY KEY ("roomId", "deviceKey")
);
