ALTER TABLE "AccountProfile" ADD COLUMN "username" TEXT;
CREATE UNIQUE INDEX "AccountProfile_username_key" ON "AccountProfile" ("username");
ALTER TABLE "AccountProfile" ADD CONSTRAINT "AccountProfile_username_format" CHECK ("username" ~ '^[a-z0-9][a-z0-9_]{2,23}$');
