ALTER TABLE "QueueItem"
    ADD COLUMN "votes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "addedOrder" INTEGER;

WITH ranked AS (
    SELECT "roomId", "id",
           (ROW_NUMBER() OVER (PARTITION BY "roomId" ORDER BY "addedAt", "position") - 1)::INTEGER AS "addedOrder"
    FROM "QueueItem"
)
UPDATE "QueueItem"
SET "addedOrder" = ranked."addedOrder"
FROM ranked
WHERE "QueueItem"."roomId" = ranked."roomId" AND "QueueItem"."id" = ranked."id";

ALTER TABLE "QueueItem" ALTER COLUMN "addedOrder" SET NOT NULL;
