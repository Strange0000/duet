# Duet | Instant Studio navigation

Base [f6db50ee06163ed08f3b88938c94609d172cdab6](https://github.com/Strange0000/duet/commit/f6db50ee06163ed08f3b88938c94609d172cdab6). Standalone frontend patch. Requires the existing HTTP and /inbox socket contracts. No migration, hosting change or new dependency. Apply once from the repository root with a clean working tree.

    git apply --check Duet-Instant-Navigation.patch
    git apply Duet-Instant-Navigation.patch
    npm run build
    npm test -- src/InstantNavigation.test.jsx
    node --test scripts/check-duet-performance.mjs server/scripts/verify-karaoke-reconnect.mjs

Use Node 24 with project and server dependencies installed. To undo before committing, first run git apply -R --check Duet-Instant-Navigation.patch and then git apply -R Duet-Instant-Navigation.patch if clean. After committing, revert only the integration commit.

## Behavior

A session owner survives transitions between the lobby and social pages. The Studio lobby begins speculative work after 250 ms for authenticated users. Feed and Messages wait for committed rows or a two-second fallback before preparing other routes. The scheduler prepares one data request at a time, starting with the inbox when applicable. It also warms route code and handles focus or pointer intent. No speculative thread reads or read receipts. Private data stays in memory. The inbox can show a previous result for up to 60 seconds on navigation while validating it again. Other cached pages keep the existing 20-second window. Authorization failure evicts the affected entry.

An existing inbox socket now also listens on the lobby, feed and own profile on eligible connections. A change can refresh the summary before a tap. This adds connection and API work. A prepared visit can issue one speculative GET and one validation GET. A tap during an unfinished prefetch adopts it. The scheduler skips hidden tabs, data saver, reported 2G, guest sessions and room routes. A cold, expired or incomplete first visit may still show a placeholder. Full thread history, offline storage, SQL readers, replay guarantees and player code are unchanged.

## Local checks on 23 December 2026

The frontend was reconstructed from source, with the changed originals retrieved at the pinned revision. Static artwork was incomplete. Vite build passed with asset and chunk-size warnings. Twelve jsdom checks and ten existing Node checks passed. A separate two-client loopback Socket.IO test passed for guest membership, permissions, song changes and guest reconnect after a missed switch. It does not test process restart, audio alignment or physical devices.

Local Chromium 133, same synthetic session and mocked API across variants. Fresh browser context per visit, service worker blocked, no production requests, unthrottled CPU. Open /studio, allow 2.6 seconds after page load, then click the visible Messages link. Delay delivery of the mocked inbox response by 800 ms. Observe the first DOM mutation containing the fixture row relative to capture of the click. The second animation frame is a paint proxy. These are individual final samples, not percentiles.

| Viewport | Original DOM | Patched DOM | Original second frame | Patched second frame |
|---|---:|---:|---:|---:|
| 1366 × 850 | 978.2 ms | 42.9 ms | 1047.2 ms | 75.9 ms |
| 390 × 850 | 849.3 ms | 42.9 ms | 873.5 ms | 83.4 ms |

The original showed Loading on both visits. Neither patched visit showed the cold inbox placeholder. Real auth, server latency and initial page performance remain unmeasured. A narrow browser window is not a physical phone.

## Before release

Compare authenticated staging sessions with immediate taps, a 2.6 s dwell, a long idle, tab resume, offline recovery and cold deep links. Measure duet:navigation to duet:inbox-committed plus a filmstrip. Aim for warm tap-to-visible p95 below 100 ms across at least 100 warm visits per device class. Report cold misses and prefetch hit rate separately. Compare total requests, idle sockets, first usable lobby time and mobile data usage against the original. Check sign-out, account switching, disabled features, mute and permission changes, failed refresh, draft isolation and live send/read races. Reject private-data leaks or lost messages. Test two phones for host start, song changes, reconnect, autoplay and drift before release. Roll back on correctness regressions or if extra work hurts foreground latency.
