# Duet project report

**21 December 2026** · [Strange0000/duet](https://github.com/Strange0000/duet) · [Review changes against main](https://github.com/Strange0000/duet/compare/main...fix/duet-shared-karaoke-fc91ea7)

## Release status

The Twilight frontend and admin email test are live. GitHub main and the latest live Render backend deployment both point to [fc91ea7](https://github.com/Strange0000/duet/commit/fc91ea7691de29a1b1fc17e22cb0b2d8f628e285). The shared Karaoke, privacy, playback and speed changes are committed on `fix/duet-shared-karaoke-fc91ea7` and await release. The 43 implementation and test files changed on this branch matched the local working copy at review time.

**Final local checks** · 365 tests passed across 53 files, 20 database tests skipped, production build passed.

## What changed

### Twilight, local preview and email

- Updated the frontend, room interface and Karaoke stage. Corrected local preview settings so the client can reach its API and socket server.
- Added email preference feedback for missing profiles, unverified addresses and unavailable delivery. The admin test targets the admin’s own verified address and records the provider result.
- The live test reached Gmail’s Spam folder. SPF, DKIM and DMARC passed on that message. Inbox placement remains unresolved.

### Shared Karaoke

- Starting Karaoke opens the stage for current listeners and late joiners. Listeners can minimize and return without leaving the room. A new session opens the stage again.
- The host controls play, pause, seek, previous, next, song selection and ending the session. DJ control resumes afterward. Singer order is shared, and a returning singer rejoins at the end of the queue.
- The server schedules song changes against one clock with a 300 ms preparation window. Slow audio loads recalculate the playback position before starting. Devices may still differ because of buffering, network delay or browser audio restrictions.
- Backing tracks now enter playback in one server operation. Selecting an existing recording reuses its queue entry. Commands tied to a previous stage cannot switch songs in a new session.
- Each listener controls their own microphone. Browsers that require a gesture show an Enable sound control. The stage displays playback errors and offers recovery controls.

### Audit follow-up

The table maps all 14 original findings to changes on the branch. Production verification is still required.

| Finding | Change |
| --- | --- |
| 1–2. Microphone cleanup | Stop tracks when permission arrives after closing the stage or audio initialization fails. Prevent overlapping permission requests. |
| 3. Rate limits behind a proxy | Use a bounded proxy hop count for HTTP and socket traffic. Separate listener budgets passed a single-proxy test. Verify the deployed proxy chain. |
| 4. Track metadata privacy | Skip lyrics and backing-track searches for room uploads and local fixtures. Use Duet’s lyrics service and request backing versions only when opened. |
| 5. Previous song’s lyrics | Reset custom lyrics, timing adjustments and singer assignments when the recording changes. |
| 6–7. Unavailable songs and invalid durations | Filter restricted Audius entries and represent unknown chart durations as null. |
| 8. Wrong playback source | Preserve resolved audio recordings when creating a listening room. |
| 9. MP3 seeking | Correct suffix byte ranges and reject malformed or empty ranges. |
| 10. Singer order | Distribute the active singer queue in room state. |
| 11. API error details | Remove raw upstream exception text from music search and YouTube lookup responses. |
| 12. Preview audio | Stop previews on region changes and ignore events from an older preview. |
| 13. Browser script policy | Restrict script sources and move the inline preload script to a local file. Verify YouTube and Spotify after release. |
| 14. Scheduled host credentials | Store new host tokens in session storage and migrate legacy tokens when used. Keep the scheduling tab open to retain host access. |

### Feed, messages and startup

- Studio links switch between supported pages without reloading the document. Pages can begin loading on hover or keyboard focus. Hashed assets can be reused on repeat visits.
- The feed loads 10 posts first, then fetches more near the bottom. A manual button remains available. Video downloads wait for playback.
- Messages appear immediately as pending. A failed send restores the draft. A private socket signals the recipient to refresh through the authenticated API without including message content. Visible-tab polling remains available as a fallback.
- Recent results stay in memory for up to 20 seconds of reuse while fresh data loads. The cache holds up to 10 entries and resets when the account or session changes. Concurrent requests with the same token share one pending authentication check.

## Measurements

| Local comparison | Before | After | Change |
| --- | ---: | ---: | ---: |
| First feed response, 50-post fixture | 12,261 bytes | 2,476 bytes | 79.8% smaller |
| Extra compressed JavaScript for Messages after startup | 10,184 bytes | 4,036 bytes | 60.4% smaller |
| Shared compressed startup JavaScript | 118,319 bytes | 119,610 bytes | 1,291 bytes larger |
| Concurrent checks for four requests using the same credential | 4 | 1 | 3 fewer |

These measurements cover response size, build output and request counts. They do not measure production load time. The feed comparison measures the first batch only.

## Verification and release checklist

The automated tests covered three connected clients, late joins, host permissions, singer reconnects, stale commands, microphone cleanup, message delivery signals, failed sends, account isolation, navigation and feed pagination.

- [ ] Run the 20 PostgreSQL tests against an isolated database. Docker Desktop did not start within the test window.
- [ ] Run frontend and server dependency audits when the npm registry resolves. Neither audit completed.
- [ ] Deploy compatible backend and frontend revisions together. Verify the Render proxy configuration, API health, script policy and live message updates.
- [ ] Test on phones and desktop over separate networks. Measure time to first visible post, conversation load time, delivery delay and audio drift after repeated song changes.
- [ ] Recheck email placement separately. Provider acceptance alone cannot establish inbox delivery.

## Commit history

| Commit | Scope |
| --- | --- |
| [fc91ea7](https://github.com/Strange0000/duet/commit/fc91ea7691de29a1b1fc17e22cb0b2d8f628e285) | Twilight frontend, room UI, email status and preview fixes |
| [be11c59](https://github.com/Strange0000/duet/commit/be11c5954bc3da65f9c28fa9d03b97a85fe59a68) | Shared Karaoke, playback fixes, privacy and API handling |
| [d7d4e1d](https://github.com/Strange0000/duet/commit/d7d4e1d004d19c5fadc1f644c6884a6dafaf95b6) | Backing tracks, reconnect behavior, host controls and recovery |
| [71277fc](https://github.com/Strange0000/duet/commit/71277fc1239f2a731175282d17855727131d736e) | Faster Studio navigation, feed pagination and message delivery |
