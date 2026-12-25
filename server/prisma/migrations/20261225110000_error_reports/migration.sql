CREATE TABLE "ErrorReport" (
  "id" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "version" TEXT NOT NULL DEFAULT '',
  "platform" TEXT NOT NULL DEFAULT '',
  "page" TEXT NOT NULL DEFAULT '',
  "errors" TEXT NOT NULL DEFAULT '[]',
  "screenshot" TEXT,
  "status" TEXT NOT NULL DEFAULT 'Open',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ErrorReport_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ErrorReport_createdAt_idx" ON "ErrorReport"("createdAt");
