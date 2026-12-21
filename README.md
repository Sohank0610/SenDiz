# SenDiz

SenDiz is a multi-tenant social media scheduler for agencies, freelancers and small marketing teams. An organization (the paying account) holds one workspace per brand or client. Teams write posts (with AI help in English, Hindi, Hinglish, Marathi, Tamil, Telugu, Bengali, Gujarati and Kannada), schedule them on a calendar, get client approval by a no-login link or WhatsApp buttons, and a background worker publishes them. Plans are priced per workspace with unlimited seats, in INR (Razorpay) or USD (Paddle).

Build history and test evidence: [`BUILD_STATUS.md`](BUILD_STATUS.md). Spec: [`prompts/SanDiz-Maker-Prompt.md`](prompts/SanDiz-Maker-Prompt.md). Security policy and incident runbook: [`SECURITY.md`](SECURITY.md).

**Platforms**
- **Wave A** (no app review needed, on by default): X, LinkedIn (personal), Bluesky, Mastodon, Telegram channels, Discord.
- **Wave B** (built, but off until each platform's app review passes): Facebook Pages, Instagram, Threads, LinkedIn Pages, YouTube, TikTok, Google Business Profile, Pinterest.

## Contents
1. [Repository layout](#1-repository-layout)
2. [Local setup](#2-local-setup)
3. [Tests and test modes](#3-tests-and-test-modes)
4. [Platform apps: creation, scopes and review](#4-platform-apps-creation-scopes-and-review)
5. [WhatsApp templates](#5-whatsapp-templates)
6. [Telegram alerts bot](#6-telegram-alerts-bot)
7. [Billing setup](#7-billing-setup)
8. [Deploy](#8-deploy)
9. [Backups](#9-backups)
10. [Go-live checklist](#10-go-live-checklist)
11. [Planning documents](#11-planning-documents)

## 1. Repository layout
pnpm workspace (`pnpm-workspace.yaml`), Node 22+, pnpm 10 (`packageManager` in `package.json`).

| Path | What it is |
|---|---|
| `apps/web` | Next.js 15 App Router app: marketing site, `/app` (product), `/approve/[token]`, `/portal/[slug]`, `/admin`, route handlers under `src/app/api` (auth, channel OAuth, webhooks, health). Middleware in `src/middleware.ts` sets the CSP and security headers |
| `apps/worker` | Long-lived Node process: pg-boss queues (one per platform), publisher with retries and idempotency, missed-post sweeper, token refresh, media scanning (ClamAV, sharp, ffmpeg), metrics pulls, monthly reports, approval timers. Health on `:8081/healthz` |
| `packages/db` | Drizzle schema (`src/schema.ts`), SQL migrations with RLS (`drizzle/`), domain logic (approvals, WhatsApp, alerts, billing, metering, portal, analytics, admin), AES-256-GCM token envelope (`src/crypto.ts`), PGlite test harness (`src/testing.ts`) |
| `packages/adapters` | Platform adapters (`src/platforms/*.ts`) with one interface (connect, refresh, validate, publish, fetchMetrics, delete), mock adapter, media pre-flight, SSRF guard (`src/ssrf.ts`), R2 storage, ClamAV client |
| `packages/ai` | Anthropic calls: brand voice, captions, repurpose, translate, hashtags, with Zod validation, retries, link dropping and character limits |
| `packages/billing` | Plans and packs, GST engine, Razorpay and Paddle clients and webhook verification, invoice and report PDFs with embedded Noto fonts |
| `packages/ui` | Shared UI components |
| `docs/` | `deploy-coolify.md` (Hetzner + Coolify), `security-checklist.md` (dashboard settings for Supabase, GitHub, Cloudflare) |
| `.github/workflows/` | CI: typecheck, lint, test, `pnpm audit`, gitleaks, Semgrep, image builds; CodeQL |
| `docker-compose.yml` | Local Postgres 16 and ClamAV (plus the worker under the `full` profile) |

## 2. Local setup
You need Node 22+, pnpm 10 (`corepack enable` picks the pinned version), Docker (for Postgres and ClamAV), and a Supabase project for Auth: either a free cloud project or a local stack with the [Supabase CLI](https://supabase.com/docs/guides/local-development) (`supabase start`; not a dependency of this repo).

1. Install dependencies: `pnpm install`
2. Environment: copy `.env.example` to `apps/web/.env.local` and fill in at least `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `APP_URL` and `TOKEN_ENCRYPTION_KEY`. The worker reads only its process environment (it does not load `.env` files), so export the same values in the shell that runs it.
3. Local services: `docker compose up -d` (Postgres on `127.0.0.1:5432`, ClamAV on `127.0.0.1:3310`; ClamAV needs about two minutes to load its signatures).
4. Migrations: `DATABASE_URL=<connection string> pnpm db:migrate` (runs `packages/db/src/migrate.ts`, which applies `packages/db/drizzle/*.sql` in journal order). Point `DATABASE_URL` at the same database your Supabase Auth uses: the cloud project's direct connection, or the Supabase CLI database (by default `postgres://postgres:postgres@127.0.0.1:54322/postgres`). The migrations create stand-ins for `auth.users` and `vault` only when those schemas are missing, so they also run on plain Postgres for testing, but sign-in needs real Supabase Auth.
5. Demo data (optional): `DATABASE_URL=<connection string> pnpm db:seed` (`packages/db/src/seed.ts`). It creates a demo agency (`demo-agency`) with 3 workspaces (a Pune café in Marathi + English, a D2C skincare brand in Hinglish, a SaaS startup in English), demo channels without real tokens, 30 posts across every status, 2 reviewers, approvals and comments, tied to the 2027 festivals. It is idempotent (re-running replaces the demo org). With `SUPABASE_SERVICE_ROLE_KEY` and `NEXT_PUBLIC_SUPABASE_URL` set it creates sign-in-capable demo users through the Supabase Auth admin API (password from `SEED_DEMO_PASSWORD`, otherwise sign in by email code); without them it writes users straight into `auth.users`, which works on local Postgres but those users can't sign in. It refuses to run with `NODE_ENV=production` unless `SEED_ALLOW_PRODUCTION=1`.
6. Run: `pnpm dev` starts web (http://localhost:3000) and the worker in parallel.
7. Checks: `pnpm typecheck && pnpm lint && pnpm test`

Other scripts in the root `package.json`: `pnpm build`, `pnpm format` / `pnpm format:check`, `pnpm db:generate` (drizzle-kit, after changing `schema.ts`).

**Development behaviour without keys**
- No Upstash: rate limits use an in-memory store (in production they fail closed and the API returns 503).
- No Turnstile keys: the check is skipped (required in production).
- No R2: uploads go to in-memory storage (required in production).
- `MOCK_ADAPTERS=1` makes the worker publish to in-memory mock adapters instead of real platforms. It is refused when `NODE_ENV=production`. It does not affect the web app's OAuth connect flows, which still need real platform apps.
- Wave B platforms stay hidden unless listed in `ENABLED_WAVE_B` or switched on in `/admin`.

## 3. Tests and test modes
- `pnpm test` runs Vitest across every package and app (`vitest.config.ts` lists `packages/*` and `apps/*`). Database tests use **PGlite** (Postgres compiled to WASM, in process) with every migration applied, so RLS policies run exactly as written; no Docker or Supabase needed.
- Platform adapters are tested against recorded request shapes from the official docs; the publishing tests use the mock adapter. No test calls a real social platform, payment provider or WhatsApp.
- **Live AI tests** are skipped by default because they are billed (about $0.05 per run): `SENDIZ_LIVE_AI=1 ANTHROPIC_API_KEY=... pnpm --filter @sendiz/ai test`. Without the flag, AI tests use a scripted model.
- `SENDIZ_WRITE_PDF=<path>` makes `packages/billing/test/report.test.ts` write the rendered report PDF so you can check Indic shaping by eye.
- One package only: `pnpm --filter @sendiz/db test` (each package has its own `vitest.config.ts`).

## 4. Platform apps: creation, scopes and review
Every OAuth platform uses the same redirect URI pattern: **`${APP_URL}/api/channels/callback/{platform}`**, where `{platform}` is `x`, `linkedin`, `mastodon`, `facebook`, `instagram`, `threads`, `linkedin_page`, `youtube`, `tiktok`, `gbp` or `pinterest`. Register the exact production URL (and `http://localhost:3000/...` for development where the platform allows it).

The scopes below are the ones the code requests (`packages/adapters/src/platforms/*.ts`). If you change a scope list in code, update the app settings and your review submission to match.

**Things every app review asks for:** a live privacy policy (`/privacy`), terms (`/terms`), a data-deletion route (Meta: see below), an app icon, a screencast showing sign-in, connecting the account and publishing a post from SenDiz, and a test account the reviewer can use. Business verification is needed for Meta and helps with Google.

### Wave A

| Platform | Env | Scopes | Notes |
|---|---|---|---|
| X | `X_CLIENT_ID`, `X_CLIENT_SECRET` | `tweet.read tweet.write users.read media.write offline.access` | OAuth 2.0 authorization code with PKCE, confidential client. Paid API: posts cost money (X credits meter this; set `X_CREDIT_COST_MICROS`). Orgs can add their own X developer key in the app, which bypasses SenDiz X credits |
| LinkedIn (personal) | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | `openid profile w_member_social` | Add the products "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn". Member tokens aren't refreshable: SenDiz alerts 7 days before expiry so the user reconnects |
| Mastodon | none | `read:accounts read:statuses write:statuses write:media` | No app to create: SenDiz registers an app on each instance at first connect (`/api/v1/apps`) and stores its secret encrypted. Instance lookups go through the SSRF guard |
| Bluesky | none | app password | The user creates an app password in Bluesky settings and enters it in SenDiz |
| Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` | bot posts messages | Create a bot with @BotFather. The user adds the bot as an admin of their channel with permission to post |
| Discord | none | channel webhook | The user creates a webhook in the Discord channel settings and pastes its URL |

Docs: [X OAuth 2.0](https://developer.x.com/en/docs/authentication/oauth-2-0/authorization-code), [X developer portal](https://developer.x.com/en/portal/dashboard) · [LinkedIn Share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin), [LinkedIn developer apps](https://www.linkedin.com/developers/apps) · [Mastodon apps API](https://docs.joinmastodon.org/methods/apps/) · [Bluesky docs](https://docs.bsky.app/) · [Telegram Bot API](https://core.telegram.org/bots/api) · [Discord webhooks](https://discord.com/developers/docs/resources/webhook)

### Wave B (behind feature flags)
Wave B adapters stay off until you switch them on, either with `ENABLED_WAVE_B=instagram,threads,...` or per platform in `/admin` (feature flag `platform.<id>`; web and worker pick changes up within 60 seconds). The connect route, the OAuth callback and pre-flight all check the flag. **Turn a platform on only after its app review has passed.**

| Platform | Env | Scopes (as requested in code) | Review |
|---|---|---|---|
| Facebook Pages | `META_APP_ID`, `META_APP_SECRET` | `pages_show_list pages_manage_posts pages_read_engagement read_insights` | Meta App Review for each permission (Advanced Access) + Business Verification. One channel per Page; Page tokens from a long-lived user token don't expire |
| Instagram (Business/Creator) | `META_APP_ID`, `META_APP_SECRET` | `pages_show_list pages_read_engagement instagram_basic instagram_content_publish instagram_manage_insights business_management` | Same Meta app and review. The Instagram account must be linked to a Facebook Page. Media is fetched by Meta from a 15-minute signed R2 URL. Limit: 100 API posts per 24 h per account |
| Threads | `THREADS_APP_ID`, `THREADS_APP_SECRET` | `threads_basic threads_content_publish threads_manage_insights` | Threads use case in the Meta app dashboard, which has its own app id and secret. Tokens last 60 days and are refreshed |
| LinkedIn Pages | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | `rw_organization_admin w_organization_social r_organization_social` | Community Management API access request. **A rejected app cannot reapply**, so prepare the submission carefully. The code currently uses the same LinkedIn app as personal profiles; check LinkedIn's current rule on whether the Community Management API must sit in its own app before applying (see "Known gaps" below) |
| YouTube | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly` | Google OAuth app verification (sensitive scopes) **and** the YouTube API audit. Until the audit passes, uploads from the API stay private. Default quota is limited; request more in the audit form |
| Google Business Profile | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `https://www.googleapis.com/auth/business.manage` | Request Business Profile API access from Google (the APIs have no usable quota until approved) and include `business.manage` in OAuth verification. One channel per location |
| TikTok | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | `user.info.basic video.publish video.list` | Login Kit + Content Posting API (Direct Post), with PKCE. Until TikTok's audit passes, posts can only be `SELF_ONLY` (private) |
| Pinterest | `PINTEREST_APP_ID`, `PINTEREST_APP_SECRET` | `boards:read pins:read pins:write user_accounts:read` | Trial access first; apply for Standard access with a demo video. One channel per board |

Docs: [Meta apps](https://developers.facebook.com/apps), [App Review](https://developers.facebook.com/docs/app-review), [Pages API](https://developers.facebook.com/docs/pages-api), [Instagram content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing), [Threads API](https://developers.facebook.com/docs/threads) · [LinkedIn Community Management API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview) · [YouTube uploads](https://developers.google.com/youtube/v3/guides/uploading_a_video), [YouTube API audit form](https://support.google.com/youtube/contact/yt_api_form), [Google OAuth app verification](https://support.google.com/cloud/answer/13463073), [Business Profile API prerequisites](https://developers.google.com/my-business/content/prereqs) · [TikTok Content Posting API](https://developers.tiktok.com/doc/content-posting-api-get-started) · [Pinterest app setup](https://developers.pinterest.com/docs/getting-started/set-up-app/)

**Meta data deletion:** Meta requires a data-deletion callback. Phase 6 adds `POST /api/meta/data-deletion` (it verifies Meta's `signed_request` with `META_APP_SECRET` and returns a confirmation code and status URL). Register `${APP_URL}/api/meta/data-deletion` under App settings → Basic → Data deletion once that route is deployed.

## 5. WhatsApp templates
SenDiz uses the WhatsApp Business Cloud API directly with Meta (your own WhatsApp Business Account and number). Messages go only to reviewers or users who gave WhatsApp consent, only as **utility** templates, and a `STOP` reply (also "unsubscribe", "cancel", "रोकें", "बंद" and similar) opts the number out at once; `START` opts back in.

**Setup**
1. In the Meta app, add the WhatsApp product, register the phone number, and create a permanent System User access token with `whatsapp_business_messaging` and `whatsapp_business_management`.
2. Env: `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET` (the Meta app secret; verifies `X-Hub-Signature-256`), `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (any random string you also type into Meta), `WHATSAPP_GRAPH_VERSION` (default `v21.0`).
3. Webhook: callback URL `${APP_URL}/api/webhooks/whatsapp`, verify token = `WHATSAPP_WEBHOOK_VERIFY_TOKEN`; subscribe to the `messages` field.
4. Create the three templates below in WhatsApp Manager, category **Utility**, in the language you set in `WHATSAPP_TEMPLATE_LANGUAGE` (default `en`; all templates use the same language code). Wait for approval before switching on WhatsApp approvals or alerts.

**Template 1a: `sendiz_approval_request`** (name configurable with `WHATSAPP_TEMPLATE_APPROVAL`) for text-only posts, and **Template 1b: `sendiz_approval_request_image`** (`WHATSAPP_TEMPLATE_APPROVAL_IMAGE`) for posts with an image. Sent by `packages/db/src/whatsapp.ts` (`sendWhatsAppApproval`), which picks 1b when the first post has an image and 1a otherwise, because Meta rejects a message whose components differ from the approved template. Both have the same body and buttons:
- Header: **none** on 1a; **image** on 1b (the first image of the post, sent as a 15-minute signed link).
- Body, 3 variables. Suggested text (matches the code comment): `{{1}} wants your approval for a post: {{2}} Review everything here: {{3}}`
  - `{{1}}` workspace (brand) name; reminders send `Reminder: <workspace name>`.
  - `{{2}}` preview: the first 300 characters of the post, flattened to one line (for a bulk request: the first 240 characters plus "(+N more posts)").
  - `{{3}}` the approval link `${APP_URL}/approve/<token>`.
- Buttons: two **quick reply** buttons, in this order: index 0 `Approve`, index 1 `Request changes`. The app sets their payloads at send time to `sdz:a:<token>` (approve) and `sdz:c:<token>` (request changes); you don't enter payloads in WhatsApp Manager.
- Sample values for the submission: `Pune Cafe`, `Monsoon menu is here! Try our new masala chai...`, `https://sendiz.app/approve/sample`.

**Template 2: `sendiz_alert`** (name configurable with `WHATSAPP_TEMPLATE_ALERT`). Sent by `packages/db/src/alerts.ts` for failure alerts on Pro and Agency.
- No header, no buttons.
- Body, 3 variables. Suggested text: `SenDiz alert: {{1}}. {{2}} Details: {{3}}`
  - `{{1}}` alert title, `{{2}}` details, `{{3}}` link to fix and retry.

**How replies are handled:** a button tap decides the approval immediately (only if it comes from the reviewer the request was sent to). A text reply within 24 hours of our message becomes a comment on the post, and after a "Request changes" tap it becomes the change request. Template parameters can't contain newlines or tabs; the code flattens them.

**Cost tracking:** set `WHATSAPP_UTILITY_RATE_MICROS` to Meta's utility rate for your market (micro-USD per message). It is used only for the admin cost-vs-revenue view.

Docs: [Cloud API get started](https://developers.facebook.com/docs/whatsapp/cloud-api/get-started), [message templates](https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates), [webhooks](https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks).

## 6. Telegram alerts bot
The same bot (`TELEGRAM_BOT_TOKEN`) posts to channels and sends alerts (Starter and above). Users link their Telegram account from `/app/settings/notifications`, which opens the bot with `/start <code>`. Register the webhook once:

```
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -d "url=${APP_URL}/api/webhooks/telegram" -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

The route rejects requests without the matching `X-Telegram-Bot-Api-Secret-Token` header and returns 503 if `TELEGRAM_WEBHOOK_SECRET` is unset.

## 7. Billing setup
India (INR) uses Razorpay; everyone else (USD) uses Paddle as merchant of record. Entitlements change only in the webhook handlers, which verify signatures and are idempotent on `webhook_events.event_id`.

**Razorpay**
- Keys: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` (Dashboard → Account & Settings → API keys; use test mode first).
- Webhook: `${APP_URL}/api/webhooks/razorpay`, secret = `RAZORPAY_WEBHOOK_SECRET` (verified against `X-Razorpay-Signature`, HMAC-SHA256). Events: `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `payment.captured`, `payment.failed`.

**Paddle**
- `PADDLE_API_KEY`, `PADDLE_ENV` (`sandbox` or `production`), `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN` (client-side token for Paddle.js), optional `PADDLE_PRODUCT_ID`.
- Notification destination: `${APP_URL}/api/webhooks/paddle`, secret = `PADDLE_WEBHOOK_SECRET` (verified against `Paddle-Signature`, timestamps older than 5 minutes rejected). Events: `subscription.created`, `subscription.updated`, `subscription.canceled`, `subscription.past_due`, `transaction.completed`, `transaction.payment_failed`.
- Approve your domain in Paddle before taking live payments.

**GST:** `SELLER_STATE_CODE=27` (Maharashtra). While `SELLER_GSTIN` is empty the seller is treated as unregistered and Indian invoices carry no GST. Setting `SELLER_GSTIN` (plus `SELLER_LEGAL_NAME`, `SELLER_ADDRESS`, and `LUT_ARN` for zero-rated exports) switches on CGST/SGST/IGST tax invoices. The CA still needs to confirm SAC 998314 and the LUT.

**Payout bank account:** enter it only in the Razorpay and Paddle dashboards. It must never go into the repo, env files, the database or invoices.

Docs: [Razorpay webhooks](https://razorpay.com/docs/webhooks/), [Paddle webhooks](https://developer.paddle.com/webhooks/overview).

## 8. Deploy
Two processes from one repo:
- **web** (`apps/web/Dockerfile`, port 3000, health `/api/health`) serves the site, the app, OAuth callbacks and all webhooks.
- **worker** (`apps/worker/Dockerfile`, health `:8081/healthz`, not public) publishes posts and runs every scheduled job. It must run on an always-on host: it can't run on Vercel or any serverless platform. Publishing happens only here.

Both use the same Supabase project. The web app uses the pooler in transaction mode (port 6543); the worker uses the session-mode or direct connection because pg-boss needs `LISTEN` and advisory locks.

### Option A: web on Vercel, worker on Coolify
The decision in `BUILD_STATUS.md` is to put the web app at `sendiz.vercel.app` until `sendiz.app` is registered, with the portal at `/portal/{slug}`.
1. Import the repo in Vercel with root directory `apps/web` (framework: Next.js). Add every web variable from `.env.example` as an environment variable; set `APP_URL=https://sendiz.vercel.app` and leave `SENDIZ_FONTS_DIR` empty (fonts are bundled into the build).
2. Run the worker on Coolify (below) or any Docker host with the same Supabase, R2, platform, WhatsApp and email variables.
3. Point every OAuth redirect URI and webhook at the Vercel URL.

### Option B: web and worker on Hetzner + Coolify
1. **Server:** Hetzner Cloud CX32 or larger (Ubuntu 24.04). SSH key only, password SSH off. Firewall: 22 from your IP, 80 and 443 only (later only from Cloudflare IP ranges). Install Coolify: `curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash`, open `http://SERVER_IP:8000`, create the admin account with MFA.
2. **Supabase:** create the project (Mumbai `ap-south-1` for India-first latency), run `DATABASE_URL=<direct connection> pnpm db:migrate` from your machine, apply the Auth settings in [`docs/security-checklist.md`](docs/security-checklist.md#supabase-auth-settings).
3. **Coolify apps** from the Git repository (GitHub App source):

   | App | Dockerfile | Port | Health check | Domain |
   |---|---|---|---|---|
   | sendiz-web | `apps/web/Dockerfile` | 3000 | `/api/health` | `sendiz.app` |
   | sendiz-worker | `apps/worker/Dockerfile` | 8081 (internal) | `/healthz` | none |

   - Build arguments (web): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_POSTHOG_KEY` (public values only).
   - Runtime environment: everything else from `.env.example`, as Coolify secrets. Never pass `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY` or any `*_SECRET` / `*_TOKEN` / `*_KEY` as a build argument.
   - The worker image sets `SENDIZ_FONTS_DIR=/app/fonts/` and includes ffmpeg; ClamAV runs as a separate container (`clamav/clamav:stable`), reached through `CLAMAV_HOST` / `CLAMAV_PORT`.
   - Turn on auto-deploy on push to `main` only once CI is green.
4. **Cloudflare:** DNS for `sendiz.app` and `portal.sendiz.app` proxied; SSL Full (strict); WAF managed rules + OWASP Core Rule Set; a rate-limit rule on `/api/auth/*`; Bot Fight Mode; Turnstile widget keys into `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`; origin locked to Cloudflare IPs.
5. **Portal subdomain:** set `PORTAL_HOST=portal.sendiz.app` (or its alias `PORTAL_BASE_DOMAIN`) once the domain exists. Agency custom domains CNAME to `PORTAL_CNAME_TARGET`.

Full notes: [`docs/deploy-coolify.md`](docs/deploy-coolify.md).

**Smoke test after each deploy**
- `curl -sI https://<host>/login` shows `content-security-policy`, `strict-transport-security` and `x-frame-options: DENY`.
- `https://<host>/api/health` returns `{"ok":true,...}`.
- `https://<host>/.well-known/security.txt` returns a `Contact:` line.
- The worker container reports healthy.

## 9. Backups
- **Supabase PITR:** turn on Point-in-Time Recovery in the Supabase dashboard (paid add-on) for the production project.
- **Daily encrypted off-site backup:** not automated in this repo. Run a daily job on the Coolify host (or another always-on machine) that takes `pg_dump` of the production database with a read-only role, encrypts it client-side (for example with `age` or GPG, key kept outside Cloudflare), and uploads it to `R2_BACKUP_BUCKET` using credentials that can only write to that bucket. Keep that bucket in a separate Cloudflare account from `R2_BUCKET`, with object lifecycle rules for retention.
- **Quarterly restore drill:** see [`SECURITY.md`](SECURITY.md#quarterly-restore-drill).

## 10. Go-live checklist
**Keys and config**
- [ ] Every production variable in `.env.example` set (web and worker); `NODE_ENV=production`. In production the web app's env check (`apps/web/src/lib/env.ts`) throws if Upstash, Turnstile, Resend, `EMAIL_FROM`, `IP_HASH_SALT`, `TOKEN_ENCRYPTION_KEY` or `R2_BUCKET` is missing; the worker refuses `MOCK_ADAPTERS=1` and missing R2.
- [ ] `TOKEN_ENCRYPTION_KEY`, `IP_HASH_SALT`, `PORTAL_SESSION_SECRET` generated fresh for production and stored in a password manager as well as the host.
- [ ] `GRIEVANCE_OFFICER_NAME`, `GRIEVANCE_OFFICER_EMAIL`, `SECURITY_CONTACT_EMAIL` set; `/grievance`, `/security` and `/.well-known/security.txt` show them.
- [ ] Sentry (`SENTRY_DSN`, `SENTRY_ENVIRONMENT`) and Better Stack configured: run `pnpm --filter @sendiz/db monitors:setup --apply` with `BETTERSTACK_API_TOKEN`, `APP_URL` and `WORKER_HEALTH_URL`, add both monitors to a status page, set `NEXT_PUBLIC_STATUS_PAGE_URL`. Daily backup secrets added (see `.github/workflows/backup.yml`).

**Database**
- [ ] `pnpm db:migrate` run against production (direct connection).
- [ ] Supabase Auth settings from `docs/security-checklist.md` applied (OTP, Google, Apple, TOTP + WebAuthn, JWT 900 s, refresh rotation, leaked-password protection).
- [ ] Supabase PITR on; daily encrypted backup to `R2_BACKUP_BUCKET` running; first restore drill done.
- [ ] First platform admin granted (the user must already have signed up and enrolled MFA; `/admin` needs an aal2 session):
  ```sql
  insert into platform_admins (user_id)
  select id from auth.users where email = 'you@example.com';
  ```
  (`platform_admins` has two columns: `user_id` uuid primary key and `created_at`.)

**Edge and infrastructure**
- [ ] Cloudflare WAF (OWASP CRS), Bot Fight Mode, `/api/auth/*` rate-limit rule, SSL Full (strict), origin locked to Cloudflare IPs.
- [ ] Turnstile widget for the production hostname.
- [ ] Upstash Redis database in a region near the web app.
- [ ] R2 bucket private (no public access), CORS allowing `PUT` from `APP_URL` only.
- [ ] ClamAV container healthy and reachable from the worker.

**Repository and CI**
- [ ] CI green on `main`: typecheck, lint, test, `pnpm audit`, gitleaks, Semgrep, CodeQL, image builds.
- [ ] Branch protection, secret scanning with push protection, Dependabot, Socket.dev app, signed commits (see `docs/security-checklist.md`).
- [ ] ZAP baseline and Trivy scans run against the deployed site and both images, findings fixed.

**Platforms and messaging**
- [ ] Wave A apps created; redirect URIs point at production.
- [ ] Wave B: each platform switched on only after its review passed (`ENABLED_WAVE_B` or `/admin`).
- [ ] Meta data-deletion callback URL registered.
- [ ] WhatsApp templates `sendiz_approval_request`, `sendiz_approval_request_image` and `sendiz_alert` approved; webhook verified; test approval round-trip done with a consenting number.
- [ ] Telegram webhook set with the secret token.
- [ ] Resend domain verified (SPF, DKIM, DMARC) for `EMAIL_FROM`.

**Billing**
- [ ] Razorpay and Paddle live keys and webhooks set; one full live purchase and refund tested.
- [ ] Payout bank details entered only in the provider dashboards.

**Legal**
- [ ] A lawyer has reviewed `/privacy`, `/terms`, `/dpa`, `/subprocessors`, `/grievance` and `/security`.
- [ ] A CA has confirmed SAC 998314 and the LUT (needed before `SELLER_GSTIN` / `LUT_ARN` are set).

### Known gaps (verify before launch)
- **WhatsApp approval header (fixed in Phase 6):** text-only posts use `sendiz_approval_request` and posts with an image use `sendiz_approval_request_image`. Test both with a consenting number after approval.
- **LinkedIn Pages app:** personal profiles and Pages share `LINKEDIN_CLIENT_ID`. If LinkedIn requires the Community Management API to be the only product on its app, Pages need a separate app and separate env variables in code.
- `R2_BACKUP_BUCKET` is used by `.github/workflows/backup.yml` (as the `R2_BACKUP_BUCKET` repository secret), and `BETTERSTACK_API_TOKEN` by `pnpm --filter @sendiz/db monitors:setup`; the running app reads neither. `NEXT_PUBLIC_SENTRY_DSN` is reserved for browser error reporting, which is not wired yet (server errors go to `SENTRY_DSN`).

## 11. Planning documents

| File | What it is |
|---|---|
| `prompts/SanDiz-Maker-Prompt.md` | The build spec (6 phases). Run it with `/sandiz-maker` |
| `plan/PLAN.md` | Positioning, MVP, pricing, architecture, KPIs |
| `research/01_market_competitors.md` | Competitors and market |
| `research/02_technical_platforms.md` | Platform APIs and reviews, stack, AI costs, billing, GST, DPDP |
| `research/03_launch_pricing.md` | Launch playbook, pricing benchmarks, SEO |
| `prompts/SENDIZ_BUILD_PROMPT.md`, `plan/security_build_prompt.md` | Older prompt sources, superseded by the maker prompt |
