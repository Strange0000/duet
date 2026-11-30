ALTER TABLE "RoomMember" ADD COLUMN "avatar" TEXT;

CREATE TABLE "AccountProfile" (
  "userId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "color" TEXT NOT NULL,
  "avatar" TEXT,
  CONSTRAINT "AccountProfile_pkey" PRIMARY KEY ("userId")
);
