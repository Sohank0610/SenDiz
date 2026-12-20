# SenDiz: technical, platform API, billing & compliance research (2026-12-19)

[UV] means not confirmed against a primary source, or sources conflict. Verify before relying on it.

## 1. How Postiz is built (for ideas only: clean-room)
- **Layout:** pnpm monorepo with a NestJS backend, a frontend (README says Next.js; docs mention Vite [UV]), a Temporal orchestrator and a browser extension.
- **Data:** Prisma on Postgres; Redis for sessions and cache.
- **Workers:** Temporal replaced cron and the old workers. Each platform gets its own task queue. Temporal also refreshes tokens, catches missed posts and sends digest emails.
- **Integrations:** one provider class per platform (auth URL, authenticate, refresh, post).
- **Licence: AGPL-3.0.** You may study features, UX and architecture. Never copy code, schema, UI text, icons, prompts or brand.
  - Copying any code makes SenDiz a derivative work. AGPL section 13 would then force you to publish SenDiz's full source.
  - **Rule:** never put Postiz source into the SenDiz repo or into Claude Code's context. Build each integration from the platform's own docs.

## 2. Platform publishing APIs

| Platform | Post via API | Review | Limits and costs |
|---|---|---|---|
| X | Yes | Developer account, pay-per-use | **$0.015 per post, $0.20 per post containing a URL**; biggest variable cost |
| Facebook Pages | Yes (feed, photo, video, Reels) | App Review `pages_manage_posts`; Business Verification for Advanced Access | Free |
| Instagram | Business/Creator accounts only (feed, carousel, Reels, Stories) | App Review `instagram_business_content_publish` + screencast | 100 API posts per 24h per account |
| Threads | Yes | Meta App Review `threads_content_publish` | 250 posts per 24h |
| LinkedIn | Personal `w_member_social` (self-serve [UV]); Pages via Community Management API | CM API needs a legal entity, privacy policy, demo video and business email. **A rejected app cannot reapply** | Dev tier: 500 calls per day |
| YouTube | `videos.insert` (Shorts: vertical, ≤3 min [UV]) | **Uploads stay private until the compliance audit passes** | 10k units/day; about 100 units per upload [UV] |
| TikTok | Content Posting API | App review for `video.publish` + **separate audit before posts can be public** | Unaudited: private only, max 5 users per 24h |
| Pinterest | v5 Pins | Trial = sandbox only; Standard access needs a demo video (slow approvals) | about 1k requests/day trial [UV] |
| Reddit | Yes | Responsible Builder Policy approval; commercial use needs a written agreement | **Leave out of v1** |
| Bluesky | AT Protocol | None | 5k points/hour per account; reuse sessions |
| Mastodon | Register the app per instance | None | about 300 requests per 5 min [UV] |
| Telegram | Bot API, posts to channels where the bot is admin | None | Free |
| Discord | Webhooks or bot | None | Free |
| Google Business Profile | `localPosts` v4 | Basic API Access form (about 14 days) | Free |
| WhatsApp | **No posting API for Channels.** The Cloud API sends template messages to opted-in users only | Meta setup or a BSP | India marketing messages about ₹0.86–1.09 + GST [UV]; utility templates are cheaper |

**Sequencing:** launch first on the platforms that need no review (Bluesky, Mastodon, Telegram, Discord, LinkedIn personal, X). **Submit the Meta, TikTok, YouTube, LinkedIn CM and GBP reviews in week 1.**

## 3. Recommended stack for a solo founder
- **Web and API:** a single Next.js (App Router) TypeScript app on Postgres. Skip NestJS microservices.
- **Scheduler:** pg-boss (Postgres only, no Redis) or BullMQ plus Redis, running in a **long-lived worker process**.
  - Never publish from serverless functions: video uploads run for minutes.
  - Temporal is too heavy for one person.
  - Inngest's free tier (50k executions per month) gets outgrown at about 1k users.
- **Reliability:** an idempotency key per post-target, exponential backoff, a queue and rate limiter per platform, a missed-post sweeper, and token refresh on cron.
- **Database:** Neon free (scales to zero) or Supabase. Supabase free projects pause after 7 idle days.
- **Media:** Cloudflare R2, 10 GB free, zero egress fees; browser uploads via presigned URLs.
- **Hosting:**
  - Hetzner VPS (about €5.5–6/mo) with Coolify or Docker. Railway is the fallback.
  - **Vercel Hobby forbids commercial use** (Pro is $20/mo).
- **Later:** Tauri 2 desktop app; Expo/EAS mobile app.

| Monthly cost | 0 users | 100 users | 1,000 users |
|---|---|---|---|
| Subtotal excluding X | about $1–8 | about $15–75 | about $115–360 |
| X pass-through | $0 | about $90 (6k posts) | $300–1,000+ |

## 4. AI (Anthropic price table, cached 2026-11-03)

| Model | Input / output per 1M tokens |
|---|---|
| `claude-haiku-5-5` | $0.10 / $0.50 |
| `claude-sonnet-5-5` | $2 / $10 |
| `claude-opus-5-5` | $4 / $20 |

- **Cost per generation:**
  - Caption (1.5k in, 400 out) on Haiku 5.5: about $0.0004.
  - Five-platform repurpose on Sonnet 5.5: about $0.02.
- **Saving cost:** prompt caching for brand-voice system prompts; the Batch API (50% off) for nightly jobs; compute best-time-to-post in SQL from the user's own engagement data.
- **Image generation [UV]:**
  - FLUX Schnell about $0.003.
  - Gemini Flash Image about $0.045–0.067.
  - GPT Image about $0.095.
  - Gate all of them behind credits.

## 5. Billing
- **Razorpay:**
  - About 2% plus a subscription fee of 0.9–0.99% [UV], plus GST on the fee.
  - International cards about 3%.
- **GST:**
  - 18%: CGST + SGST within the seller's state, IGST across states.
  - B2B invoices show the buyer's GSTIN.
  - Exports are zero-rated under a LUT (RFD-11, filed every financial year); keep FIRA/e-BRC records.
  - Registration threshold is ₹20 lakh, but register early for B2B.
  - Confirm the SAC code with a CA.
- **Stripe India:** invite-only since May 2024.
- **Global:** Paddle (merchant of record, 5% + $0.50; confirm eligibility for Indian sellers) or Dodo Payments (India-based merchant of record [UV]). Lemon Squeezy pays out via Stripe, which doesn't suit Indian sellers.

## 6. Compliance
- **DPDP Act 2023 and Rules 2025:**
  - Rules notified November 2025; main obligations start about May 2027.
  - Breach notice to the Data Protection Board and users; penalties up to ₹250 crore.
  - Plan for a consent log, a grievance officer, erasure on request, and access logs kept about 1 year.
- **GDPR:** DPA with each processor, SCCs for data sent to India, possibly an Art. 27 EU representative.
- **OAuth tokens:**
  - AES-256-GCM encryption with the key outside the database; never log tokens; refresh early.
  - Lifetimes: Meta about 60 days; X about 2 hours plus refresh; LinkedIn about 60 days; TikTok 24 hours plus refresh.
  - **Google apps in "Testing" status get refresh tokens that expire after 7 days.**
  - Delete cached platform content when the user disconnects.
- **Meta:**
  - Privacy policy URL plus a data-deletion callback.
  - Business Verification.
  - A successful test call for each permission within 30 days before submitting.
  - Annual Data Use Checkup.
- **Google:**
  - Sensitive scopes need OAuth verification; unverified apps are capped at 100 users.
  - CASA applies only to restricted scopes. `youtube.upload` and `business.manage` are likely sensitive, not restricted [UV].

## 7. Mobile app stores (later)
- **Apple:**
  - $99 per year.
  - In-app account deletion is required.
  - Offering social login means also offering Sign in with Apple.
  - Outside the US, use a companion app with no purchase UI; the US allows link-outs to web checkout (fee unsettled).
- **Google Play:**
  - $25 one-time.
  - New personal accounts must run a closed test (about 12 testers for 14 days) [UV].

## Main risks
1. Platform approvals decide the launch date more than the build does.
2. X's per-post pricing ($0.20 for posts with links) can wipe out margin.
3. Stripe is invite-only in India, so use Razorpay plus Paddle or Dodo.
4. Keep a strict clean-room separation from the AGPL code.
