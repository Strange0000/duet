# Duet release readiness · 2 December 2026

Reviewed PR #46 against the supplied 56-point checklist. Local results below cover the PR build. The public homepage returned HTTP 200 during this review. Production sign-off remains open.

## Security and data protection

| # | Check | Evidence or remaining work |
|---|---|---|
| 1 | Secrets in code | A pattern scan of 738 reachable text blobs found no matching private key blocks or common AWS, GitHub, Stripe or Google keys. Other credential formats remain possible. |
| 2 | Environment | Environment files are ignored except the examples. The build-output check found no environment files. Check deployed client variables before release. |
| 3 | Authorization | API tests exercise private saved posts, conversations, room ownership and guest history. |
| 4 | Authentication | Account tests cover session changes, OAuth cancellation and sign-out. Browser navigation URLs are excluded from runtime storage. Verify real Google and email returns on the release host. |
| 5 | Database policies | Prisma accesses PostgreSQL from the API. Direct database grants, exposed schemas and storage policies require provider-side verification. |
| 6 | Passwords | Supabase handles password authentication. Duet’s profile and room schemas do not store passwords. |
| 7 | Inputs and files | Profile and community tests cover invalid uploads, retries and private media actions. A comprehensive field-by-field review remains open. |
| 8 | Injection | Source review found a constant player DOM clear. The review did not establish the safety of every URL or third-party renderer. |
| 9 | Abuse controls | Express and community routes include rate limiting. Verify provider quotas, proxy configuration and coverage under production traffic. |
| 10 | CORS | HTTP and Socket.IO share an explicit origin list. Production requires an exact HTTPS origin. Configure each additional preview origin explicitly. |
| 11 | Headers and HTTPS | Static header rules cover HSTS, framing, MIME sniffing, referrer and permissions policies, and baseline CSP. Deployment verification, provider-compatible script restrictions and HTTP redirects remain open. |
| 12 | Logs and errors | Server startup logs configuration presence. Production log redaction and error delivery still need verification. |
| 13 | Dependencies | Frontend npm audit reported zero findings. Server audit reported five high findings across zod, prisma, @prisma/config, deepmerge-ts and effect. npm recommends major-version upgrades. Package usage review remains open. |
| 14 | Exposed files | Inspected the generated distribution for environment files, source maps, SQL, PEM and backup files. None matched. |
| 15 | Query and storage bounds | Saved posts use keyset pagination with 24 entries per page. Inbox unread lookup is restricted to the selected senders. Tests cover page boundaries and ownership. Confirm bucket limits in the live project. |
| 16 | Git history | Common secret patterns checked as described in item 1. Historical environment/key filenames found only the two environment examples. |
| 17 | External keys | Confirm Google, Supabase and music-provider restrictions against the actual production and approved preview origins. |

## Privacy, policies and consent

| # | Check | Evidence or remaining work |
|---|---|---|
| 18 | Privacy | Public privacy page describes observed storage and providers. The room links to the same page. Operator review of retention and the complete processor inventory is outstanding. |
| 19 | Terms | Owner-approved terms for community content and acceptable use are outstanding. |
| 20 | Billing | Public billing page explains free Duet accounts and rooms, and directs external subscription inquiries to the billing provider. |
| 21 | Browser storage and consent | Device storage is described. Verify storage used by embedded players and decide when consent is required. |
| 22 | Form consent | Approved terms, consent wording and any required records remain open. |
| 23 | Minimization | Guests can listen without an account. Confirm retention and necessity of social, messaging and history data. |
| 24 | Third-party SDKs | Media and auth providers are identified. A production traffic and storage inventory remains open. |
| 25 | User choice | Guest entry is available. Account and room actions have cancel paths. No exhaustive interaction review was performed. |
| 26 | Claims | Removed assurances that all room and account data disappears at session end. Remaining marketing claims require owner review. |
| 27 | Operator contact | Existing contact number is linked. Verify the support channel, operator details and appropriate privacy contact. |
| 28 | Age policy | Audience, applicable age rules and handling of minors require an operator decision. |
| 29 | Email preferences | Verify the provider’s transactional templates and any separate promotional mailing system. |
| 30 | Licenses | New artwork renditions use existing Duet assets. Original source rights for the full asset collection remain unverified. |
| 31 | Account deletion | Self-service deletion across auth, storage and social data, plus a public deletion page, are outstanding. |

## Public pages and search

| # | Check | Evidence or remaining work |
|---|---|---|
| 32 | Static HTML | Four marketing routes have build-time HTML introductions. Privacy and billing are standalone HTML. Interactive feeds still require JavaScript. |
| 33 | Discovery | Six canonical URLs are included in the sitemap. Robots rules cover private routes. The service worker bypasses both discovery files. |
| 34 | Metadata | Verified canonicals on all six entries. Marketing routes have individual titles and descriptions. Exact lengths and other public routes remain to be reviewed. |
| 35 | Headings | Each of the six entries and the missing-page view had one rendered primary heading at both tested widths. |
| 36 | Sharing | Marketing routes reference an absolute 1200 × 630 preview. Check external preview caches after release. |
| 37 | Structured data | Marketing pages include WebSite JSON-LD. External validator review remains open. |
| 38 | Internal links | Public navigation, footer and policy links exist. Nested breadcrumb markup remains open. |
| 39 | Redirects | Existing legacy landing fragments are handled in React. A provider-side permanent-redirect inventory remains open. |

## Performance and accessibility

| # | Check | Evidence or remaining work |
|---|---|---|
| 40 | Images | Three lazy-loaded track covers now declare dimensions and total 160,362 bytes in WebP. Other large legacy assets remain. |
| 41 | Bundles | Account, room and community views load separately. Vite still reports a 617 kB minified asynchronous LiveKit chunk. |
| 42 | Labels | The room privacy link announces its new tab. Full screen reader and image-description review remains open. |
| 43 | Contrast | Both themes and media overlays require measured contrast checks. |
| 44 | Keyboard | Keyboard-only walkthrough of dialogs, room controls and onboarding remains open. |
| 45 | Mobile | Headless Edge found no horizontal document overflow on seven routes at widths of 390 and 1440 pixels. Physical-device touch, zoom and keyboard behavior remain open. |

## Pre-launch experience

| # | Check | Evidence or remaining work |
|---|---|---|
| 46 | Install assets | Manifest references 192 and 512 pixel PNGs. Added an Apple touch icon and favicon. Verify the actual install prompt on a phone. |
| 47 | Unknown URLs | Verified the branded recovery page links to home and lobby. SPA hosting may still return HTTP 200 for unknown URLs. |
| 48 | Links | Validated sitemap documents, canonical paths, entry scripts and icon files. An exhaustive external and authenticated link crawl remains open. |
| 49 | Feedback | An existing telephone link is available. A validated and monitored feedback destination remains outstanding. |
| 50 | Primary action | Landing keeps account entry and a guest path. Test conversion hierarchy with users. |
| 51 | Analytics | No first-party analytics implementation was identified. Decide whether to collect analytics and what consent it requires. |

## Post-launch checks

| # | Check | Evidence or remaining work |
|---|---|---|
| 52 | Google Search Console | Domain owner must verify ownership and sitemap submission. |
| 53 | Bing Webmaster Tools | Domain ownership and sitemap submission are unverified. |
| 54 | Physical phone | Test cellular signup, Google return, permissions, room playback and installation on the release build. |
| 55 | Web Vitals | Collect mobile production measurements after release. Local build and viewport results do not measure field performance. |
| 56 | Listings | Store, directory and review-profile publication depend on the owner's release channels. |

## Verification on the PR branch

- Full repository suite with PostgreSQL enabled: 254 passed across 39 suites, zero skipped.
- Standalone server suite with PostgreSQL enabled: 95 passed across 17 suites, zero skipped. These overlap the repository total.
- Production build passed. Checked the six sitemap pages and the unknown-page fallback in headless Edge at 390 and 1440 pixels.
- Requested the extensionless public URLs from the production preview and confirmed each returned its own HTML title before JavaScript executed.
