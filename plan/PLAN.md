# SenDiz: product & launch plan

*Version 1 · 2026-12-19 · plan only (no code yet)*

## 1. Context
- **What:** SenDiz is a social media scheduling SaaS in the same category as Postiz (postiz.com), but deliberately different. It is built for the people who manage social media for clients, and priced flat.
- **Decisions already made:**
  - Build tool: Claude Code.
  - Markets: India and global from day one, with INR and USD prices.
  - Positioning: a tool for everyone that leads with one standout feature.
  - Team: solo founder on a near-zero budget.
  - Scope: plan only for now.
- **Research:**
  - `research/01_market_competitors.md`
  - `research/02_technical_platforms.md`
  - `research/03_launch_pricing.md`

## 2. Research findings (short version)

**What Postiz already owns**
- Open source (AGPL-3.0, about 44k stars), developers, and "the social tool for AI agents" (MCP, CLI, agent).
- Pricing: no free tier; $29 for 5 channels up to $99 for 100 channels.
- Revenue: reportedly $5M+ ARR (unverified), solo and bootstrapped.
- **Copying that position would mean fighting the leader on its home ground.**

**What users complain about most** (Hootsuite, Buffer, Postiz, Metricool reviews)
1. Prices that climb per seat and per channel.
2. Client approvals locked behind $100–229 tiers.
3. Flaky connections and silent publish failures.
4. Generic AI captions.
5. Postiz specifically lacks agency features and a mobile app.

**India**
- Zoho Social (₹600+) is the only major tool priced in INR.
- No scheduler offers serious Hindi, Marathi, Tamil, Telugu or Bengali AI.
- Buyers expect GST invoices and UPI AutoPay.

**Platform reality**
- Meta, TikTok, YouTube, LinkedIn Pages and Pinterest need app reviews or audits that take 2–8+ weeks. **These approvals, not the coding, decide the launch date.**
- X charges $0.015 per post and **$0.20 per post with a link**, so X usage must be metered.
- WhatsApp Channels has no official posting API. WhatsApp can only send template messages to people who opted in.
- Reddit needs commercial approval, so it is out of v1.

**Economics**
- A Claude Haiku 5.5 caption costs about $0.0004, and a 5-platform repurpose on Sonnet 5.5 about $0.02. AI is cheap; X is expensive.
- Infrastructure runs about $1–8/mo at 0 users and about $115–360/mo at 1,000 users, excluding X.

**Go-to-market**
- Paid search would cost about $3,000 per paying customer, so it is ruled out at launch.
- Growth comes from SEO comparison pages, free tools, directories, Product Hunt (and relaunches), communities, a Canva app and a Zapier integration.
- Expect 2–4% free-to-paid conversion and 5–8% monthly churn on low tiers.
- Median time to $1K MRR is about 8 months after launch.

## 3. Positioning and standout features

**One line:** *"SenDiz: schedule everywhere, get client approval on WhatsApp, one flat price, unlimited teammates."*

**Main differentiator: approvals for agencies and freelancers, priced flat**
- Clients approve or request changes from a no-login link, **or straight from WhatsApp** (approve or comment by replying).
- Seats are unlimited on every paid plan. Prices are set per workspace (brand or client), never per seat. Channel caps are generous.
- White-label client portal and monthly PDF reports on the Agency plan.

**Secondary differentiators** (cheap to build, and they help in India)
1. **Indian-language AI:** captions, hashtags and repurposing in Hindi, Hinglish, Marathi, Tamil, Telugu, Bengali, Gujarati and Kannada, plus English. Includes an Indian festival and event content calendar.
2. **Never miss a post:** pre-flight checks (media specs, token expiry, character limits), auto-retry, and instant failure alerts on WhatsApp, email, Telegram or in-app. A public status page.
3. **Local billing:** INR prices, UPI AutoPay, and proper GST tax invoices with GSTIN. USD through a merchant of record.

**What SenDiz will deliberately not do in v1:** self-hosting or open source, an MCP or agent focus, Reddit, posting through unofficial WhatsApp Channel gateways (those risk account bans), social listening, a unified inbox.

**How SenDiz differs from Postiz**

| | Postiz | SenDiz |
|---|---|---|
| Who it's built for | Developers, AI agents, self-hosters | Agencies, freelancers, SMBs, creators |
| Pricing basis | Channel caps; team seats from $39 | Workspaces; unlimited seats; free tier |
| Approvals | Basic | No-login link plus WhatsApp approve/comment, version history |
| Languages | English-centric AI | 9 Indian languages plus English |
| Billing | USD | INR with UPI and GST invoices, plus USD |
| Failure handling | Retry | Pre-flight checks, retry, WhatsApp/Telegram alerts, status page |
| Licence | AGPL open source | Closed SaaS, clean-room build |

## 4. MVP features
1. **Workspaces and roles:** an org has workspaces (one per brand or client). Roles: owner, admin, manager, editor, viewer, plus external client reviewers who never need an account.
2. **Channel connections, in two waves:**
   - **Wave A** (no platform review needed, available at beta): X, LinkedIn personal profile, Bluesky, Mastodon, Telegram channels, Discord.
   - **Wave B** (needs platform approval, switched on as each one clears): Facebook Pages, Instagram Business/Creator (feed, carousel, Reels, Stories), Threads, LinkedIn Company Pages, YouTube (incl. Shorts), TikTok, Google Business Profile, Pinterest.
3. **Composer:**
   - One draft with a separate version for each platform.
   - Live previews and character limits.
   - Media library on R2 (images up to 20 MB, video up to 1 GB / 10 min).
   - First comment, thread mode for X, Threads and Bluesky.
   - UTM builder.
4. **Calendar and queue:**
   - Month, week and list views with drag-and-drop rescheduling.
   - Time slots per workspace.
   - Evergreen recycling.
   - Bulk CSV upload (up to 200 posts).
   - Workspace timezone (default `Asia/Kolkata`).
5. **Approvals (the main differentiator):**
   - Status flow: draft → internal review → client review → approved → scheduled → published (or failed).
   - Client approval link: no login, expires in 14 days, can be password-protected.
   - WhatsApp approval: buttons for Approve and Request changes; a reply becomes a comment.
   - Comments on each post, version history, an "auto-approve after X hours" option, and an audit trail.
6. **AI assistant:**
   - Caption writer and repurposing (one idea becomes 5 platform-native versions).
   - Brand voice per workspace.
   - Indian languages, hashtag suggestions, and a festival calendar.
   - Metered in credits.
7. **Reliable publishing:**
   - A long-lived worker with a separate queue per platform, idempotency keys and exponential backoff (5 tries over 30 min).
   - A missed-post sweeper every minute.
   - Token refresh 24h before expiry.
   - Pre-flight validation, failure alerts, and a status page.
8. **Analytics and reports (light):**
   - Published-post metrics (likes, comments, shares, views, clicks) for each platform where the API allows it.
   - Best time to post, calculated from your own history.
   - Monthly PDF client report (white-label on the Agency plan).

**Later (not in the MVP):** unified inbox, a Canva "Send to SenDiz" app, Zapier/Make integrations, a public API, Shopify "post new product", a Tauri desktop app, an Expo mobile app with "share to WhatsApp Status/Channel", AI image generation, link-in-bio.

## 5. Pricing (monthly, before GST; yearly = 2 months free)

**Units**
- **1 AI credit** is about $0.002 of model cost:
  - a Haiku caption = 1 credit
  - a Sonnet 5-platform repurpose = 10 credits
  - a translation into an Indian language = 2 credits
- **1 X credit** = 1 X post without a link ($0.015). An X post containing a link costs **14 X credits** ($0.20).
- Users can also connect their own X developer key, in which case no X credits are used.

**Global (USD, through the merchant of record)**

| Plan | Price | Workspaces | Channels | Seats | AI credits | X credits | Approvals |
|---|---|---|---|---|---|---|---|
| Free | $0 | 1 | 3 | 1 | 30 | 0 (own key only) | — |
| Starter | $9 | 1 | 10 | Unlimited | 300 | 100 | Internal only |
| Pro | $19 | 3 | 25 | Unlimited | 1,000 | 160 | Client link + WhatsApp |
| Agency | $49 | 15 | 100 | Unlimited | 2,500 | 400 | Everything + white-label portal and reports |

**India (INR, Razorpay; +18% GST)**

| Plan | Price | Workspaces | Channels | AI credits | X credits |
|---|---|---|---|---|---|
| Free | ₹0 | 1 | 3 | 30 | 0 |
| Starter | ₹399 | 1 | 10 | 250 | 30 |
| Pro | ₹999 | 3 | 25 | 750 | 80 |
| Agency | ₹2,499 | 15 | 100 | 1,600 | 220 |

- The Free plan allows 30 scheduled posts a month. Paid plans have unlimited posts.
- **Add-ons:**
  - 5 extra workspaces: $12 / ₹699.
  - 1,000 AI credits: $5 / ₹299.
  - 500 X credits: $10 / ₹749.
  - 500 WhatsApp messages: $35 / ₹249.
- **WhatsApp messages included** (approvals and failure alerts):
  - India: Pro 100, Agency 300. Global: Pro 30, Agency 100.
  - Approval links by email are unlimited on Pro and Agency.
  - Starter alerts go by email, Telegram and in-app only.
- **Trial:** 14 days of Pro, no card required.
- **Cost check** (worst case, every quota fully used, ₹88 = $1). Assumed unit costs:
  - AI credit ≤ $0.002; X credit $0.015.
  - WhatsApp utility message about $0.02 globally and about ₹0.13 in India (unverified; check current Meta rates).
  - Infrastructure per org: $0.3 Starter, $0.5 Pro, $1.5 Agency.

  | Plan | Cost breakdown (AI + X + WhatsApp + infra) | Cost / price |
  |---|---|---|
  | Starter (USD) | $0.6 + $1.5 + $0 + $0.3 = $2.4 | $2.4 / $9 = 27% |
  | Pro (USD) | $2 + $2.4 + $0.6 + $0.5 = $5.5 | $5.5 / $19 = 29% |
  | Agency (USD) | $5 + $6 + $2 + $1.5 = $14.5 | $14.5 / $49 = 30% |
  | Starter (INR) | $0.5 + $0.45 + $0 + $0.3 = $1.25 | ₹399 ($4.5) = 28% |
  | Pro (INR) | $1.5 + $1.2 + $0.15 + $0.5 = $3.35 | ₹999 ($11.4) = 29% |
  | Agency (INR) | $3.2 + $3.3 + $0.45 + $1.5 = $8.45 | ₹2,499 ($28.4) = 30% |

  Every plan stays at or below the 30% cost target, and real usage is usually well below full quota.
- **Why these prices:**
  - Below Zoho Social's ₹600 entry plan in India.
  - Well below Postiz's $29 entry plan globally.
  - The Agency plan costs half of Postiz Ultimate and a fraction of the Hootsuite and Statusbrew plans that include approvals.

## 6. Architecture
```
Browser (Next.js app, shadcn UI)
  │  server actions / route handlers (Zod)
  ▼
Next.js app (Hetzner VPS, Docker via Coolify; Cloudflare in front)
  │                     │
  ▼                     ▼
Supabase Postgres  ◄── pg-boss job queue (in Postgres) ──►  Worker process (Node, long-lived)
 (Auth, RLS,                                              ├─ publisher: one queue + rate limiter per platform
  Vault tokens)                                           ├─ token refresher, missed-post sweeper
                                                          ├─ media transcoder (ffmpeg) + validators
Cloudflare R2 (media, reports; presigned)                 ├─ AI jobs (Claude Haiku 5.5 / Sonnet 5.5)
Upstash Redis (rate limiting only)                        └─ notifier: Resend email, WhatsApp Cloud API, Telegram bot
Razorpay (INR) · Paddle (USD; Dodo Payments fallback) → webhooks → entitlements
PostHog · Sentry · Better Stack status page
```
- **Why this shape:**
  - Publishing videos to YouTube and TikTok takes minutes, which needs a long-lived worker rather than serverless functions.
  - pg-boss keeps the job queue inside Postgres, so there is no Redis bill.
  - Supabase provides auth and RLS (row-level security, which keeps each organisation's data separate).
  - R2 has no egress fees.
  - The whole thing runs on one VPS (about €6/mo) plus free tiers until about 300 users.
- **Integration layer:** one adapter per platform with the same interface (`connect`, `refresh`, `validate`, `publish`, `fetchMetrics`, `delete`). Each adapter is written from the platform's own documentation, **never from Postiz code** (clean-room, because Postiz is AGPL).

## 7. Step-by-step plan

**Step 0: setup (week 0)**
1. Buy the domain (`sendiz.app` preferred; `sendiz.in` or `getsendiz.com` as fallbacks).
2. Set up Google Workspace or Zoho Mail on that domain. LinkedIn and Meta reviews reject personal email addresses.
3. Register the business as a sole proprietorship (Udyam), or an OPC or LLP if you want limited liability. LinkedIn's Community Management API needs a legal entity.
4. Open a current account, get GST registration, file the LUT for exports, and apply for DPIIT Startup India recognition.
5. Create a GitHub repo with branch protection, a Hetzner account, Cloudflare, Supabase, R2, Razorpay (KYC), and Paddle (check eligibility; apply to Dodo Payments as a backup).
6. Publish a holding page with a waitlist and the privacy policy, terms and data-deletion pages, which the platform reviews require.

**Groundwork (weeks 1–2): start the slow things first**
- Create developer apps on Meta (Facebook, Instagram, Threads), LinkedIn (CM API), Google (YouTube, Business Profile), TikTok and Pinterest. Start Meta Business Verification.
- Plan app review submissions for the end of week 3, once each permission has a working test call and a screencast.
- Write the build prompt (done: `prompts/SENDIZ_BUILD_PROMPT.md`) and the brand basics (logo, colours).
- Start building in public on LinkedIn and X, posting every day.

**Build phases with Claude Code (weeks 2–10). Stop and test after each phase.**

| Phase | Weeks | Scope |
|---|---|---|
| 1. Skeleton | 2–3 | Auth, orgs and workspaces, roles, RLS, invites, settings, layout, CI with security scanners |
| 2. Core value | 3–5 | Wave A adapters, composer, media on R2, calendar, worker plus pg-boss, retries, alerts |
| 3. AI + quotas | 5–6 | Brand voice, captions, repurposing, Indian languages, credit and X metering |
| 4. Billing | 6–7 | Razorpay plus Paddle, webhooks, GST invoices, plan limits |
| 5. Growth | 7–9 | Approvals (link + WhatsApp), reports, analytics, onboarding, landing page, /vs pages, admin |
| 6. Ship | 9–10 | Tests, security tests, seed data, status page, go-live checklist; Wave B adapters switched on as reviews pass |

**Private beta (weeks 10–14)**
- 30–60 users: 10 agencies or freelancers in India, 10 abroad, and creators from your network and LinkedIn.
- Free Agency plan for 3 months in exchange for weekly feedback.
- Target: publish success rate ≥ 99.5%.
- Fix the top 10 issues. Collect 10 testimonials and 3 case studies.

**Launch week (about week 16–18)**
- Product Hunt at 12:01am PT on a Tuesday, with a supporter list built over the previous 4–6 weeks.
- The same day: Peerlist Launchpad, Microlaunch, Indie Hackers, r/SideProject, r/microsaas, and LinkedIn and X posts.
- Over the rest of the week: 20 directories (see research 03), AlternativeTo listings as a Buffer, Hootsuite and Postiz alternative, G2 and Capterra free profiles.
- Launch offer: 30% off yearly plans for 7 days. **No AppSumo.**

**Growth (month 5 onwards)**
- **SEO:**
  - /vs pages (Buffer, Hootsuite, Postiz, Publer, Metricool, Zoho Social).
  - /alternatives pages.
  - Free tools: caption generator, Hindi caption generator, hashtag generator, post previewer, character counter.
  - Programmatic "best time to post on {platform} in {country}" pages.
- **Integrations:** Canva app (month 5), Zapier (month 6), Make.
- **Partners:**
  - Agency partner programme: 25% recurring commission for 12 months, run manually with coupon codes until $1K MRR.
  - Campus ambassadors through college E-Cells.
- **Repeat launches:** relaunch on Product Hunt for v2 (mobile app plus inbox) around month 9.
- **Paid ads:** only after $2K MRR, and only small India-only campaigns on competitor-name searches.

## 8. What to do at each team size

| | Solo, near-zero budget (chosen) | Small team, ₹50k–2L/mo | Funded |
|---|---|---|---|
| Build | Claude Code, one VPS, free tiers | Add a part-time designer and a support person | Mobile and desktop apps in parallel |
| Spend | Domain, VPS, about ₹3k LLM; under ₹10k/mo | SEO tool, affiliate software, creator sponsorships | Paid ads, events, enterprise sales |
| Channels | SEO, directories, communities, Product Hunt | Plus agency partnerships, webinars | Plus ads, Meta and TikTok partner status |
| Scope | Wave A + B, approvals, AI | Plus inbox, Canva/Zapier | Plus listening and enterprise SSO |

## 9. KPIs
- **North star:** posts published successfully per active workspace per week.
- **Activation:** within 24 hours of sign-up, connect at least 2 channels and schedule a first post. Target ≥ 40% of sign-ups.
- **Reliability:** publish success rate ≥ 99.5%; alert sent within 60 seconds of a failure.
- **Approvals:** median time from sending to client approval under 12 hours. Share of Agency workspaces using approvals ≥ 60%.
- **Conversion:** free/trial to paid ≥ 3%.
- **Churn:** monthly churn ≤ 6% on Starter and ≤ 3.5% on Agency.
- **Unit economics:** AI + X + infrastructure cost ≤ 30% of revenue, checked per org in the admin panel.
- **Revenue targets:**
  - 100 paying customers and $1.2K / ₹1L MRR by month 10–14.
  - 500 paying customers by month 20.

## 10. Verification (how to check the plan is working)
- **Before building:**
  - 15 customer interviews (8 agencies or freelancers, 7 SMBs or creators) confirm that approvals and flat pricing matter.
  - The waitlist reaches 300 sign-ups before beta.
- **During the build:** each phase ends with its tests passing. Security tests and CI scanners are green. RLS isolation and webhook idempotency tests pass.
- **At beta:**
  - The publish success rate is measured on real channels for 2 weeks.
  - The AI cost per org is checked against the 30% rule.
- **At launch:** activation is at least 40%, and at least 3 paying customers come from organic channels in the first 2 weeks.

## 11. Open items (decide or confirm)
1. Is the domain `sendiz.app` available? Check for trademark conflicts with "SenDiz" (Indian Trademark Registry, class 9/42).
2. Business entity type, and the seller's state for GST. The build prompt assumes **Maharashtra (state code 27)**; change `SELLER_STATE_CODE` if that's wrong.
3. Is Paddle available to an Indian seller? Otherwise use Dodo Payments.
4. WhatsApp Cloud API: direct Meta setup or a BSP (business solution provider), and confirm current utility-template prices for India and other countries.
5. Confirm with a CA: the SAC code (998314 assumed), LUT filing, and how exports through a merchant of record are treated.
6. Pass the X API cost to customers through X credits (the current plan), or make "bring your own X key" the default?
7. Which Wave B platforms to put first if reviews are slow. Suggested: Instagram, then LinkedIn Pages, then Facebook, then YouTube, then TikTok.
