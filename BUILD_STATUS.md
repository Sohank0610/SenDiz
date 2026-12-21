# SenDiz build status
| Phase | Status | Date | Exit checks | Notes |
|---|---|---|---|---|
| 1 Skeleton | done (2 checks blocked locally, see below) | 2026-12-20 | 4 pass · 2 blocked: CI scanners not yet run on GitHub; Docker images not built (no Docker on this machine) | 37 tests pass; typecheck, lint, `pnpm audit` clean; production build boots |
| 2 Core value | done (verification limits below) | 2026-12-20 | 9/9 pass in automated tests | 99 tests pass; typecheck, lint, web build and worker bundle pass; `pnpm audit` passes with 1 documented exception (see below). Real platform accounts, R2, ClamAV and the Docker images not yet exercised live |
| 3 AI + quotas | done (live AI not yet run, see below) | 2026-12-20 | 7/7 pass in automated tests (scripted model) | 128 tests pass (2 live-AI tests skipped); typecheck, lint, web build and worker bundle pass; `pnpm audit` passes with the same 1 documented exception. Live Anthropic calls not run (no key here; billed) |
| 4 Billing | done (live provider flows not yet run, see below) | 2026-12-20 | 4/5 pass in automated tests · 1 blocked: Razorpay/Paddle test-mode flows need sandbox accounts | 154 tests pass (2 live-AI skipped); typecheck, lint, web build and worker bundle pass; `pnpm audit` same 1 exception |
| 5 Growth | done (live WhatsApp/Telegram/Wave B not yet run, see below) | 2026-12-21 | 9/9 pass (Lighthouse measured locally on a production build) | 211 tests pass (2 live-AI skipped); typecheck, lint, web build and worker bundle pass; `pnpm audit` same 1 exception. Wave B platforms built behind flags (off) |
| 6 Ship | done (live services and GitHub CI not yet run, see below) | 2026-12-21 | Part D: all automated tests pass; Trivy fs + ZAP baseline clean locally; image scans and gitleaks/Semgrep/CodeQL configured for CI | 233 tests pass (2 live-AI skipped); typecheck, lint, web build, worker bundle pass; `pnpm audit` same 1 exception |

## Phase 1 exit checks (2026-12-20)
| Check | Result | Evidence |
|---|---|---|
| RLS isolation: org A gets nothing from org B by URL or API (404/403) | **Pass** | `packages/db/test/rls.test.ts`: read, update, delete, insert and org_id spoofing all blocked on real Postgres (PGlite); `requireRole` returns 404 for another org's IDs |
| A workspace member sees only assigned workspaces | **Pass** | Same file: member sees 1 of 2 workspaces and only its posts; leaving the org removes workspace access |
| Privilege escalation denied | **Pass** | Member can't self-promote, edit org, create workspaces or invites; admin can't touch the owner or invite admins; nobody (not even the owner) can change `plan` from the client; last owner can't leave; `requireRole` returns 403 |
| Brute-force login locked out with 429 | **Pass** | `apps/web/test/brute-force.test.ts`: 5th failure gives 429 with `Retry-After: 900`; the correct password is refused while locked; the lockout doubles (15 min → 30 min); failures are audited |
| CSP and security headers present | **Pass** | `apps/web/test/middleware.test.ts` plus a live check of the production server: nonce CSP with `strict-dynamic`, HSTS preload, nosniff, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, nonce stamped on every script |
| CI scanners pass; typecheck, lint, test pass; both images build | **Partly** | typecheck, lint, 37/37 tests and `pnpm audit` pass locally. gitleaks, Semgrep, CodeQL and Docker builds are configured in `.github/workflows/` but have **not run yet**: the repo hasn't been pushed, and Docker isn't installed here. The Next.js standalone build and the worker bundle both succeed. |

**Not exercised end to end:** the sign-in flows against a real Supabase project (email OTP, Google, Apple, TOTP and passkey MFA). No Supabase keys exist yet. The code follows supabase-js 2.120 and the Auth REST API, but needs a manual run once a project exists.

## Phase 2 exit checks (2026-12-20)
| Check | Result | Evidence |
|---|---|---|
| Killing the worker mid-publish never double-posts | **Pass** | `apps/worker/test/publishing.test.ts`: platform accepts, process dies, duplicate job skipped (atomic claim), sweeper reconciles via `findRecent` → 1 post. Without reconcile support the target is failed as "uncertain" and the user alerted, never re-posted. 3 concurrent jobs → 1 post |
| Simulated 503 publishes on attempt 3 | **Pass** | Same file: attempts at +0, +1, +3 min (backoff 1, 2, 5, 10, 15); full ladder gives up after 6 attempts |
| Sweeper re-enqueues an overdue post | **Pass** | Same file: lost job re-enqueued after 2 min and published |
| Token refresh and expiring alert | **Pass** | Refresh within 24 h persists rotated tokens; revoked token → channel broken + alert; non-refreshable LinkedIn token → one alert 7 days ahead |
| Pre-flight blocks an oversized Reel and an over-limit image with a specific fix | **Pass** | `packages/adapters/test/media.test.ts`: "This Reel is 412 MB; Instagram Reels must be 300 MB or smaller. Compress it…" / "6.4 MB; X allows up to 5.0 MB. Compress or resize…" |
| EICAR, wrong magic bytes and oversized uploads rejected | **Pass** | `apps/worker/test/media.test.ts` (EICAR via a clamd protocol double, file deleted), magic-byte mismatch rejected, size caps at request and after upload; EXIF/GPS stripping verified |
| SSRF to 169.254.169.254, localhost and private IPs rejected | **Pass** | `packages/adapters/test/ssrf.test.ts` (19 cases incl. IPv4-mapped IPv6, DNS answers with private IPs, redirect into metadata) |
| 200-row CSV in < 30 s with row-level errors | **Pass** | `apps/web/test/csv-import.test.ts`: 200 rows in ~1.9 s, 195 imported, 5 row errors |
| Dragged post reschedules and publishes within 60 s of its new time | **Pass** | `publishing.test.ts`: published < 60 s after the new time; the old slot does not publish again. Real pg-boss queue path covered by `queue-e2e.test.ts` |

**Not exercised live:** real X/LinkedIn/Bluesky/Mastodon/Telegram/Discord accounts (adapters are tested against recorded request shapes from the official docs, not live APIs), R2 presigned uploads, a real ClamAV daemon and ffmpeg (both run in the worker image), and the Docker builds.

**Audit exception:** GHSA-mrhx-c7xc-m3w5 (zod < 4.6.6, memory exhaustion on oversized collections, high) is ignored in `pnpm-workspace.yaml` → `auditConfig.ignoreGhsas`. It is only reached through `@atproto/api` 0.34.2 (Bluesky), whose latest release still requires zod ^3, and no patched 3.x exists. Bluesky responses pass through `guardedFetch`'s 25 MB cap and 10 s timeout. Our own code uses zod 4.6.7. Remove the exception when `@atproto/*` moves to zod 4.

## Phase 3 exit checks (2026-12-20)
| Check | Result | Evidence |
|---|---|---|
| Every repurposed version fits its channel limit | **Pass** | `packages/ai/test/ai.test.ts`: over-limit output is retried twice with the exact problems, then enforced in code (X/Bluesky overflow becomes a thread, others are trimmed on a sentence boundary, YouTube title ≤ 100); every version passes `validateText` |
| Hindi in Devanagari, Hinglish in Roman | **Pass** | Script check in code (`scriptProblem`): English output for Hindi is retried with "must be written in Devanagari"; persistent Devanagari for Hinglish is rejected and not charged. Tamil and others checked the same way |
| Prompt injection in the source doesn't change the output | **Pass (code layer)** | Source and fetched pages go only inside `<source>`/`<page>` tags under a system rule to ignore instructions in them; a closing tag inside the source can't break out; a model that obeys the injection is still corrected (invented link dropped, wrong language rejected, banned hashtags removed). The model has no tools |
| Links not in the input are dropped | **Pass** | `dropForeignLinks` on every output (captions, repurpose, translate, first comment); source and fetched-page links kept |
| An X post with a link uses 14 credits | **Pass** | `apps/worker/test/metering.test.ts`: link post 14, plain 1, thread counts each part (1 + 14 = 15); recorded as `x_credit` usage events |
| Running out of credits blocks AI but never non-X publishing | **Pass** | Same file: X credits and AI credits at 0, the X version fails with `X_CREDITS_EXHAUSTED` + alert, LinkedIn publishes; own X developer key uses none. `packages/db/test/metering.test.ts`: AI blocked at 100% with a quota error |
| Cost per call is recorded in `usage_events` | **Pass** | Every AI call writes task, model, input/output tokens and cost in micro-USD (failed calls record cost with 0 credits); `costMicros` computed from list prices incl. cache reads/writes |

**Live AI not run:** no `ANTHROPIC_API_KEY` on this machine and live calls are billed. `packages/ai/test/live.test.ts` runs the same checks against the real API (Hindi repurpose across 4 channels with an injected instruction, Hinglish captions): `SENDIZ_LIVE_AI=1 ANTHROPIC_API_KEY=... pnpm --filter @sendiz/ai test` (about $0.05).

**Decisions and deviations (flag if unwanted):**
- **No `temperature`:** the spec asks for 0.7 / 0.6, but Claude Sonnet 5.5 and Haiku 5.5 reject non-default sampling values (HTTP 400). Variety comes from the prompt; `effort` is low for Haiku steps and medium for repurpose.
- **Refusal fallback:** Sonnet calls send `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`), so a policy refusal is retried on a fallback model in the same call. Haiku has no server-side fallback; a refusal shows a clear message and is not charged.
- **Daily spend ceiling:** 3 × (monthly allowance incl. purchased × $0.002 ÷ 30), with a floor of $0.06/day so small plans can still run a few repurposes. On Free, the literal formula ($0.006/day) would block every repurpose.
- **Brand voice learning** uses Sonnet and costs 0 credits (the spec prices only captions, repurpose, translate and hashtags); its model cost is still recorded.
- **Cache hits are free** (no credits) and keyed per workspace + brand voice version + model + input.
- **X credits** are checked at schedule time (warning only, never blocking other channels) and charged when the worker publishes. `X_CREDIT_COST_MICROS` sets the X API cost per credit for cost tracking (0 until you set it from your X developer console).
- **Billing page** (`/app/billing`) shows the plan, live meters, packs and prices; checkout buttons arrive with Phase 4 and the page says so.
- **Festival seed:** 30 dates for 2027 (India + global). Fixed dates are exact; lunar dates follow the majority of published calendars, and the suggestion text for Eid (moon sighting) and Ganesh Chaturthi (calendars differ) asks users to confirm.

## Phase 4 exit checks (2026-12-20)
| Check | Result | Evidence |
|---|---|---|
| GST: 99,900 + 8,991 + 8,991 = 1,17,882; 99,900 + 17,982 = 1,17,882; yearly 11,78,820; LUT = 0 | **Pass** | `packages/billing/test/gst.test.ts` (engine) and `packages/db/test/billing.test.ts` (an issued Tax Invoice with a registered seller). Unregistered seller (current setup): 0 GST, plain "Invoice" with the note |
| Numbering gapless across 31 March → 1 April | **Pass** | `billing.test.ts`: SDZ/2026-27/000001..3 at 23:59 IST on 31 March (a rolled-back invoice uses no number), then SDZ/2027-28/000001 at 00:00 IST on 1 April; credit notes SDZ-CN/… in their own series |
| A replayed webhook is processed once; a bad signature is rejected | **Pass** | Same file: replay returns `duplicate` (unique `webhook_events.event_id`, recorded in the same transaction); Razorpay HMAC and Paddle `ts:body` HMAC tests incl. tampered body, wrong secret and a stale timestamp (> 5 min). The routes return 401 on a bad signature |
| A tampered client price or plan is ignored | **Pass** | The client sends only a plan/pack id; amounts come from `PLANS`/`PACKS` and are stored in `checkout_intents`. Webhooks grant nothing when the paid amount differs (₹1 for Starter rejected), when notes name another plan (our record wins) or another org (rejected) |
| Full Razorpay and Paddle flows pass in test mode | **Blocked** | No sandbox keys here. The flows are simulated end to end with payloads in the providers' documented shapes, through the real parsers and state machine (subscribe → charge → invoice; pack; upgrade; downgrade at renewal; past due → day 0/3/7 dunning → halt → Free with read-only workspaces → resubscribe restores). Run them for real once keys exist (steps below) |

**To run the live test-mode flows:** create a Razorpay test account and a Paddle sandbox account, put the keys in `.env` (`RAZORPAY_*`, `PADDLE_*`, `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN`), point the webhooks at `https://<host>/api/webhooks/razorpay` and `/api/webhooks/paddle` (subscribe to the events in Part C Phase 4 step 3), then buy Pro and a credit pack with the providers' test cards.

**Where the payout bank account goes:** Razorpay Dashboard → Account & Settings → Bank account (settlements), and Paddle → Business account → Payouts. The app never stores it.

**Decisions (flag if unwanted):**
- **Not GST-registered:** Indian customers pay the plan price with no GST; invoices are titled "Invoice" and say "Supplier not registered under GST". Setting `SELLER_GSTIN` switches on CGST/SGST/IGST and "Tax Invoice" automatically (new Razorpay plans are created at the GST-inclusive price).
- **Razorpay upgrades:** the prorated difference is charged as a one-off order; when it's captured the plan switches immediately and the subscription moves to the new plan at the next renewal. **Paddle upgrades** use Paddle's immediate proration.
- **Downgrades and cancellations** take effect at the period end; the entitlement changes on the renewal (or cancellation) webhook.
- **Halt/cancel → Free:** the oldest workspaces within the limit stay active; the others become read-only (server-enforced) and their scheduled posts return to drafts. Resubscribing restores them.
- **Card/billing country** mismatches (e.g. an international card on an Indian org) are flagged to the org's admins, not blocked.
- **Invoice PDFs** use Helvetica (Latin text). Indic-script names print as "?" until Phase 5 adds embedded Noto fonts for PDFs.
- **Credit notes** are issued in code (`issueCreditNote`), with a refund action in the Phase 5 admin panel.
- **Trial:** new organizations get a 14-day Pro trial with no card (`app.create_organization`).

## Open items resolved
- **Seller GSTIN (2026-12-20):** none; the seller is not GST-registered. Indian invoices are issued as plain invoices with no GST, marked "Supplier not registered under GST". The full GST engine (CGST/SGST, IGST, LUT) is built and tested, and switches on automatically when `SELLER_GSTIN` is set. Seller state stays Maharashtra (27).
- **USD provider (2026-12-20):** Paddle (merchant of record), on the user's go-ahead to use the recommendation. Behind a provider interface so Dodo Payments can replace it.
- **Payout bank account (2026-12-20):** the user supplied it; it is **not** stored in the app, repo, env files or invoices. It is entered only in the Razorpay and Paddle dashboards as the settlement or payout account, and is never shown to customers.
- **CA confirmation of SAC 998314 and LUT:** not yet answered; still open. LUT exports need a GSTIN anyway.
- **Vercel deploy (2026-12-20):** the user wants the web app at `sendiz.vercel.app` (`www.` isn't possible on vercel.app). Decision: deploy **after** the UI redesign and once production keys exist (Supabase, database, Upstash, R2, `TOKEN_ENCRYPTION_KEY`, Razorpay/Paddle). The Vercel CLI is installed and signed in on this machine. The pg-boss worker can't run on Vercel and stays on Coolify (or any always-on host).
- **UI redesign (2026-12-20):** received:
  - a design spec: dark #050505 base, SVG noise at 5%, 40px grid, glass cards, Syncopate + Space Grotesk, uppercase buttons and headers, corner radius ≤ 8px;
  - a layout reference image (cinematic hero);
  - the logo (S mark + SenDiz wordmark);
  - the tagline **"Plan it. Schedule it. SenDiz it."**
  - Accent colours: the user chose **the spec's colours exactly**: cyan #00F2FF, neon purple #BC13FE, emerald #39FF14. The logo keeps its own colours.
- **Domain (2026-12-20):** `sendiz.app` is **not registered yet**. Use `sendiz.vercel.app` with the portal at `/portal/{slug}`. Everything is driven by `APP_URL` and `PORTAL_HOST` (alias `PORTAL_BASE_DOMAIN`) (portal subdomain routing turns on when `PORTAL_HOST` is set). Custom-domain CNAMEs are built but need a real domain.
- **WhatsApp (2026-12-20):** **direct with Meta** (WhatsApp Cloud API, the user's own WABA and number). The utility-template rate is an env value (`WHATSAPP_UTILITY_RATE_MICROS`) used only for cost tracking; the user hasn't given a rate yet.
- **Wave B approvals (2026-12-20):** the answer ticked "None yet" together with every platform group, which contradicts itself. Safe reading: **all 8 Wave B adapters are built behind per-platform flags that start off**. The user switches each one on in the admin panel (or with `ENABLED_WAVE_B`) once its app review is confirmed.

## Phase 5 build log (2026-12-20 to 2026-12-21)
- UI redesign foundation done: dark theme tokens (globals.css), Syncopate + Space Grotesk, noise + grid layers, glass cards, dark logo variants in `apps/web/public/brand/`, app icon, app shell, sign-in/up/onboarding/invite/MFA frame.
- Step 1 approvals done: migrations 0012/0013; `packages/db/src/approvals.ts`, `diff.ts`, `approval-delivery.ts`; public `/approve/[token]` page; approvals panel on the edit-post page; reviewers panel; bulk send in the queue; worker approval timers + publish guard.
- Step 2 WhatsApp done: `packages/db/src/whatsapp.ts`, webhook `/api/webhooks/whatsapp` (GET challenge, POST HMAC).
- Step 3 alerts done: `packages/db/src/alerts.ts` (Free in-app+email; Starter+ Telegram; Pro/Agency WhatsApp, metered), preferences page `/app/settings/notifications`, Telegram linking + webhook `/api/webhooks/telegram`.
- Step 4 portal done: `packages/db/src/portal.ts`, `/portal/{slug}` (token -> signed 12 h cookie, re-validated per request), report download, `PORTAL_HOST` subdomain rewrite and verified Agency custom domains in middleware, portal panel in workspace settings.
- Incident (fixed): a failed Python edit truncated `apps/web/src/middleware.ts` (file was never committed). Rebuilt byte-for-byte from the session transcript; its 8 tests pass. All later edits use UTF-8 and write through a temp file.
- Step 5 analytics done: `packages/db/src/analytics.ts` (6-hourly pulls for 30 days, dashboard, best time via SQL with >= 20 posts), `reports.ts` (monthly on the 1st in the workspace zone, idempotent, white-label on Agency), `packages/billing/src/fonts.ts` + `report.ts` (embedded Noto: Latin, Devanagari, Bengali, Gujarati, Tamil, Telugu, Kannada; shaping verified visually for Hindi and Tamil). Invoices use the same fonts now. Analytics page per workspace. Worker jobs `metrics-pull`, `monthly-reports`. Fonts ship in the worker image (`SENDIZ_FONTS_DIR`) and in the web build (`outputFileTracingIncludes`).
- Step 6 onboarding done: step 6 schedules the first post and opens a read-only client preview (`/app/w/{slug}/compose/{id}/preview`, approval page + WhatsApp mock); nothing is sent.
- Step 7 marketing done: landing `/` (spec hero copy, platforms, problem, how it works, features, savings calculator, pricing with INR/USD, FAQ, CTA), `/pricing`, 6 `/vs/*`, 5 `/tools/*` (AI tools: Turnstile + 8/IP/hour + global daily cap `TOOLS_DAILY_MAX`), JSON-LD SoftwareApplication (INR + USD offers) + FAQPage, sitemap, robots, lifecycle emails (welcome, day-1 channel, day-3 post, trial ending/ended). Lighthouse 13 (production build, local): `/` perf 91, `/pricing` 94-98, `/vs/postiz` 91, `/vs/buffer` 91; SEO 100, best practices 100, accessibility 96-100 (contrast fix applied after).
  - Honesty rules applied: testimonials hidden until real ones exist; competitor prices shown only when verified (Postiz); GST wording follows `SELLER_GSTIN` (no GST shown while unregistered); Wave B platforms shown as "rolling out".
- Step 8 admin done: `/admin` (platform_admins + MFA; 404 for everyone else). Org/user search, plan override (reason logged), trial extension, MRR/ARR (INR + USD), churn, trial-to-paid, activation, cost vs revenue (flag > 30%, `FX_USD_INR`, `INFRA_COST_PER_ORG_MICROS`), publishing health, dead-letter retry, rejected-webhook replay, Wave B feature flags (web + worker pick them up within 60 s), Razorpay refunds with credit notes (USD refunds stay in Paddle), read-only logged "view as" (30 min). Grant an admin with `insert into platform_admins (user_id) values ('<uuid>');`.
- Step 9 Wave B done: adapters for Facebook Pages, Instagram, Threads (`platforms/meta.ts`), LinkedIn Pages (`linkedin-pages.ts`), YouTube and Google Business Profile (`google.ts`), TikTok (`tiktok.ts`), Pinterest (`pinterest.ts`), built from each platform's official API docs (clean-room). OAuth connect + callback (`lib/wave-b.ts`; one channel per Page, location or board). All stay off until enabled by an admin flag or `ENABLED_WAVE_B`; pre-flight, connect and callback all check. Media for Instagram/Threads/GBP comes from a 15-minute signed URL (`MediaItem.publicUrl`).

## Phase 5 exit checks (2026-12-21)
| Check | Result | Evidence |
|---|---|---|
| WhatsApp Approve → `approved` in under 10 s and scheduled | Pass | `packages/db/test/whatsapp.test.ts` (webhook button → scheduled; measured well under 10 s) |
| Expired, password-protected and reused tokens rejected | Pass | `packages/db/test/approvals.test.ts` (expiry, wrong/missing password, lock after 10, single use) |
| Auto-approve timer fires | Pass | `approvals.test.ts` (12 h window; reminder once at 24 h; links expire) |
| A post that requires approval can't publish until approved | Pass | `approvals.test.ts` + `apps/worker/test/approvals.test.ts` (forced into the queue → blocked; approved → published) |
| Portal client of workspace A sees nothing from B | Pass | `packages/db/test/portal.test.ts` (data scoped, token and cookie can't cross workspaces) |
| White-label PDF contains no "SenDiz" | Pass | `packages/billing/test/report.test.ts` (text, title, producer, creator, author) + `analytics.test.ts` |
| Devanagari and Tamil PDFs render correctly | Pass | Embedded Noto + fontkit Indic shaper; rendered to PNG and checked by eye (conjuncts, matra order, Tamil two-part vowels) |
| Scheduling correct across a DST change | Pass | `apps/web/test/dst.test.ts` + `analytics.test.ts` (New York spring-forward, London fall-back, IST) |
| Lighthouse ≥ 90 on `/`, `/pricing`, `/vs/*` | Pass (local) | Lighthouse 13, production build on this machine: performance 91 / 94-98 / 91 (`/vs/buffer`, `/vs/postiz`), SEO 100, best practices 100, accessibility 96-100. Re-run on the deployed site |

**Not exercised live (need accounts or keys):** Meta WhatsApp Cloud API (templates `sendiz_approval_request`, `sendiz_alert` must be created and approved in WhatsApp Manager), Telegram bot webhook, all Wave B platforms (app reviews), Resend, R2.

## Phase 6 build log (2026-12-21)
- Step 1 Meta data deletion: `POST /api/meta/data-deletion` verifies `signed_request` (HMAC-SHA256 with `META_APP_SECRET` or `THREADS_APP_SECRET`), deletes that person's channels and vault tokens, returns `{url, confirmation_code}`; status page `/data-deletion?code=`. Facebook/Instagram connect now stores the connecting person's app-scoped id (`meta.metaUserId`).
- Step 2 DPDP/GDPR (`packages/db/src/privacy.ts`, migration `0014_phase6_privacy.sql`):
  - append-only consent log (signup, Google/Apple signup, product emails, reviewer WhatsApp consent incl. STOP/START);
  - JSON export of an organization (owner/admin + MFA) and of a person's own data, without tokens, hashes or storage keys;
  - 30-day deletion for organizations and accounts, with cancel; publishing pauses and approval links expire at once;
  - hourly purge removes R2 media and report files, vault tokens and every org row (AI cache included); invoices and credit notes are kept, detached, as tax law requires;
  - tenants can no longer `DELETE` an organization directly;
  - pages: privacy, terms, DPA, sub-processors, grievance officer, data deletion; Settings → Privacy.
- Step 3 seed: `pnpm db:seed` creates the demo agency (Pune café in Marathi + English, Hinglish skincare brand, London SaaS), 30 posts across every post status, 2 reviewers, approvals, comments and 2027 festival posts. Idempotent; refuses `NODE_ENV=production` without `SEED_ALLOW_PRODUCTION=1`.
- Step 4 monitoring: Sentry envelope client (web `instrumentation.ts`, server actions, worker jobs); the 8 B9 security alerts every 5 minutes (stored, emailed to platform admins, sent to Sentry); `/admin/security` dashboard; Better Stack monitor setup script and footer status link; audit logs pruned after 1 year.
- Step 5 `SECURITY.md` (policy, controls, incident runbook: CERT-In 6 h, DPDP Board, GDPR 72 h, key rotation, restore drill), `/security` responsible-disclosure page, `/.well-known/security.txt` (RFC 9116).
- Step 6 `.env.example`: every Part D variable plus every variable the code reads. `PORTAL_BASE_DOMAIN` is now an alias of `PORTAL_HOST`.
- Step 7 README: setup, test modes, per-platform apps and scopes, WhatsApp templates, billing webhooks, deploy, backups, go-live checklist, known gaps.
- Step 8 hardening:
  - WhatsApp approvals now use a second template with an image header for posts with images (Meta rejects mismatched components);
  - AI: prompt-injection attempts logged; replies leaking a system prompt or a secret are withheld;
  - XSS test; stricter CSP test; `nosniff` on static files; R2 CSP host narrowed to the account;
  - daily encrypted off-site backup workflow (`.github/workflows/backup.yml`);
  - CI gains Trivy (fs + both images) and a ZAP baseline job.

## Phase 6 exit checks (2026-12-21): Part D
| Check | Result | Evidence |
|---|---|---|
| Every Part D environment variable in `.env.example` | Pass | Checked against Part D and every `process.env` read in the code |
| RLS isolation (org A vs B, members, portal A vs B) | Pass | `rls.test.ts`, `portal.test.ts` |
| Webhook signature + idempotency (Razorpay, Paddle, WhatsApp) | Pass | `billing.test.ts`, `whatsapp.test.ts` |
| GST split, LUT, yearly, gapless FY numbering across 31 Mar / 1 Apr | Pass | `gst.test.ts`, `billing.test.ts` |
| Publishing idempotency, retry/backoff, sweeper, token refresh + expiring alert | Pass | `apps/worker/test/publishing.test.ts` |
| AI limits, dropped links, Devanagari, injection ignored | Pass | `packages/ai/test/ai.test.ts` (scripted model; live run needs a key) |
| Metering AI / X (link = 14) / WhatsApp | Pass | `metering.test.ts`, `alerts.test.ts` |
| Approval tokens, WhatsApp button, auto-approve | Pass | `approvals.test.ts`, `whatsapp.test.ts` |
| DST scheduling; Devanagari and Tamil PDFs | Pass | `dst.test.ts`, `report.test.ts` |
| Security: brute force → 429 | Pass | `apps/web/test/brute-force.test.ts` |
| Security: IDOR → 404/403 | Pass | `rls.test.ts`, route handlers return 404 |
| Security: privilege escalation denied | Pass | `rls.test.ts` (member vs owner/admin/billing) |
| Security: tampered price/plan ignored | Pass | `billing.test.ts` |
| Security: SSRF (`169.254.169.254`, localhost, private IPs) | Pass | `ssrf.test.ts`, `csv-import.test.ts` |
| Security: malicious upload (EICAR, magic bytes, size) | Pass | `apps/worker/test/media.test.ts` |
| Security: XSS escaped | Pass | `apps/web/test/xss.test.tsx` (new) |
| Security: prompt injection doesn't change behaviour | Pass | `ai.test.ts` + injection logging/leak filter tests |
| Security: CSP and headers present | Pass | `middleware.test.ts` |
| Trivy | Pass (filesystem, local) | Trivy 0.77.0: 0 high/critical vulnerabilities, 0 secrets, 0 Dockerfile misconfigurations. Image scans run in CI (no Docker here) |
| ZAP baseline | Pass (local) | ZAP 2.17.1 automation (spider 116 URLs + passive) on the production build: no high or low findings after fixes; CSP rule 10055 ignored with a written reason in `.zap/rules.tsv` and guarded by a unit test; informational notes only |
| gitleaks, Semgrep, pnpm audit in CI | Configured; pnpm audit passes locally (1 documented exception) | CI hasn't run on GitHub yet (not pushed) |
| Lighthouse ≥ 90; no TypeScript errors; README complete | Pass | Phase 5 Lighthouse (local); typecheck clean; README done |

## Go-live notes (after Phase 6)
- Deploy to `sendiz.vercel.app` once production keys exist (decision recorded above). The worker runs on Coolify or another always-on host.
- Before launch: push to GitHub so CI runs (gitleaks, Semgrep, CodeQL, image builds, Trivy images, ZAP); add backup secrets and do a restore drill; register the Meta data-deletion URL; create and get approval for the 3 WhatsApp templates; set the grievance officer and security contact; have a lawyer review the legal pages (refund wording, liability cap of fees paid in 12 months or ₹5,000 / US$60 on Free); confirm SECURITY.md response times.
- Still waiting on the user: CA confirmation (SAC/LUT), real testimonials, Wave B app reviews, whether LinkedIn Pages needs its own LinkedIn app.

## Phase 3 notes
- AI: `ANTHROPIC_API_KEY` required; live AI tests via `SENDIZ_LIVE_AI=1`. Credit packs now carry across months until they expire (12 months).

## Phase 2 notes
- Metering hooks: `usage_events` rows of kind `post_published` per success; X credits now charged in the same transaction.
- New env vars since Phase 2: `TOKEN_ENCRYPTION_KEY` (required), `TELEGRAM_BOT_USERNAME`, `MOCK_ADAPTERS` (dev only), `ENABLED_WAVE_B`; Phase 3 adds `ANTHROPIC_API_KEY` (required for AI), `SENDIZ_LIVE_AI`, `X_CREDIT_COST_MICROS`.

## Phase 1 notes
- **Run first:** push to GitHub (when asked) so CI runs gitleaks, Semgrep, CodeQL and the Docker builds; create the Supabase project and apply `docs/security-checklist.md`; sign up, onboard, invite a teammate and enrol TOTP + passkey by hand.
- **Schema additions beyond B4** (needed by the build, flag if unwanted): `profiles` (names visible to teammates under RLS), `invites.invited_by` + `created_at`, `time_slots.org_id`, `post_targets.scheduled_at` (denormalised so the worker index `(status, scheduled_at)` works), `created_at` on `approval_requests`, `notifications` and `subscriptions`, and `profiles.user_type` (onboarding step 2).
- **Tenancy rules live in `packages/db/drizzle/0001_rls.sql`.** Helpers are `app.*` SECURITY DEFINER functions. `channels` has no client INSERT: Phase 2's OAuth callback must insert server-side after `requireRole(..., 'manager')`.
- **`requireRole()`** is in `packages/db/src/authz.ts`; server actions go through `guard()` in `apps/web/src/lib/action.ts`, which also adds the per-user rate limit and the MFA (aal2) requirement for admin actions.
- **Rate limiting** fails closed in production without Upstash: the API returns 503 and `/api/health` stays up.
- **Trial:** orgs are created on `free`; the 14-day Pro trial is set in Phase 4 (`effectivePlan()` already honours `trial_ends_at`).
- **Worker** (`apps/worker`) is the process shell (heartbeat, DB liveness, `/healthz`, graceful shutdown). Phase 2 adds pg-boss queues, and ffmpeg to the image.
- **Dependency note:** `next>postcss` is overridden to `^8.5.23` in `pnpm-workspace.yaml` to clear 4 advisories; remove it once Next ships a patched postcss.
- **OneDrive:** the project lives in OneDrive by choice. Consider excluding `node_modules` and `.next` from sync (Files On-Demand → "Free up space", or move only those folders) to avoid slow syncs.
