# DM Media Storage & Retention Plan

Personal DM image and video attachments are currently stored in Postgres `BYTEA` (`CommunityMessageMedia`). To protect the Neon 1 GB free tier from filling up without deleting any existing user data, this repository enforces explicit caps and quotas.

## Current Limits (env-configurable on backend)

| Limit | Env var | Default | Purpose |
| --- | --- | --- | --- |
| Image file cap | `DM_MEDIA_IMAGE_MAX_BYTES` | `5 MB` | Prevent oversized photos |
| Video file cap | `DM_MEDIA_VIDEO_MAX_BYTES` | `10 MB` | Tighter than ephemeral room RAM (`15 MB`) |
| Per-user quota | `DM_MEDIA_USER_QUOTA_BYTES` | `25 MB` | One account cannot exhaust shared DB |
| Global DM media cap | `DM_MEDIA_GLOBAL_QUOTA_BYTES` | `500 MB` | Reserves ~500 MB for tables, indexes, and WAL on Neon 1 GB |

- **Room chat media** is strictly in-memory (`server/src/services/roomMedia.js`), wiped when the room closes, and never touches Postgres.
- **Over-quota responses:** `POST /api/community/inbox/:handle` returns HTTP `413` (`DM_MEDIA_USER_QUOTA`) when an account exceeds its 25 MB quota, or HTTP `507` (`DM_MEDIA_STORAGE_FULL`) when the global 500 MB ceiling is reached. Both include plain-language messages and preserve text-only messaging.
- **Usage check:** Authenticated `GET /api/community/inbox/media-quota` returns `{ usedBytes, userQuotaBytes, remainingBytes, imageMaxBytes, videoMaxBytes, globalFull }`.

## Non-Destructive Guarantee

- **No existing rows or user media are deleted automatically.**
- No scheduled destructive cleanup cron is enabled by default.

## Monitoring Queries (read-only)

```sql
-- Total DM media stored in Postgres
SELECT COUNT(*) AS files, pg_size_pretty(COALESCE(SUM(octet_length("bytes")), 0)) AS total_bytes
FROM "CommunityMessageMedia";

-- Top accounts by DM media usage
SELECT m."senderId", COUNT(*) AS files, pg_size_pretty(SUM(octet_length(m."bytes"))) AS used_bytes
FROM "CommunityMessageMedia" mm
JOIN "CommunityMessage" m ON m."id" = mm."messageId"
GROUP BY m."senderId"
ORDER BY SUM(octet_length(m."bytes")) DESC
LIMIT 20;
```

## Recommended Retention Policy (Manual Approval Required)

1. **Short-term (0–90 days):** Keep all DM media inside the 25 MB/user and 500 MB global guardrails.
2. **When usage exceeds 70% (350 MB):**
   - Prefer migrating binary payloads off Postgres `BYTEA` to object storage (**Cloudflare R2** — 10 GB free, zero egress — or **Supabase Storage**).
   - Add an optional `objectKey TEXT` column to `CommunityMessageMedia`, write new uploads to object storage, backfill existing rows safely, verify checksums, and only then null out/drop `bytes`.
3. **Optional manual retention (only with explicit owner approval + user notice):**
   - Review orphaned/expired media older than 90 or 180 days before running any archival export or deletion.
