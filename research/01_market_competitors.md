# SenDiz: market & competitor research (2026-12-19)

Most price and user figures come from third-party aggregators, which often disagree. Figures marked (3p) are estimates: check them on the vendor's own page before using them in public copy.

## 1. Postiz in depth
- **Pricing** (postiz.com/pricing, fetched 2026-12-19): no free tier, 7-day trial, unlimited posts on every plan.

  | Plan | Monthly | Yearly (per month) | Channels | Notes |
  |---|---|---|---|---|
  | Standard | $29 | $23 | 5 | No team members |
  | Team | $39 | $31 | 10 | Unlimited members, 100 AI images |
  | Pro | $49 | $39 | 30 | |
  | Ultimate | $99 | $79 | 100 | |

  AI video and clipping minutes are metered by tier.
- **Features:** calendar, cross-posting, repeat posts, RSS auto-post, "plugs" (auto-actions), signatures, analytics, customer groups, webhooks, public API, NodeJS SDK, n8n and Make nodes. Every plan includes AI Copilot, a "Smart Agent", a hosted MCP server and a CLI.
- **Platforms (about 30):** X, LinkedIn, Instagram, Facebook, TikTok, YouTube, Threads, Pinterest, Reddit, Discord, Bluesky, Mastodon, Google Business Profile, Telegram, Slack, Dribbble, Twitch, Kick, Warpcast, VK, Lemmy, Nostr, WordPress, Medium, Hashnode, Dev.to and others. **No WhatsApp, ShareChat, Moj or Josh.**
- **Licence and traction:**
  - AGPL-3.0, about 44.1k GitHub stars, 8.6k forks.
  - Stack: Next.js, NestJS, Prisma, Postgres, Temporal.
- **Positioning in 2025–26:** MCP support since around April 2025. In 2026 it repositioned as "the social tool for AI agents".
- **Revenue** (self-reported or 3p, unverified):
  - About $145k MRR on 2026-07-02.
  - About $447k MRR on 2026-11-20.
  - Over $5M ARR and 13k+ paying customers around November 2026.
  - Solo founder, bootstrapped.
- **Takeaway:** Postiz already owns the open-source, developer and AI-agent position. **Don't compete on that.**

## 2. Competitors (USD unless noted; mostly 3p)

| Tool | Entry price | Target | Standout |
|---|---|---|---|
| Buffer | Free (3 ch); $5/ch Essentials, $10/ch Team | Creators, SMBs | Simplest UX; per-channel pricing |
| Hootsuite | $99/user/mo | Mid-market | Breadth, listening |
| Sprout Social | $79–399/seat | Enterprise | Inbox, reporting |
| Later | ~$18.75 per social set | Instagram/TikTok creators | Visual planner, link-in-bio |
| Metricool | Free (1 brand); ~$20 / ~$53 with approvals | SMBs, agencies | Per-brand pricing, analytics |
| Publer | Free (3); ~€4–12/account | Budget SMBs | Cheapest per account |
| SocialBee | ~$29 / $49 / $99 | Solopreneurs | Content categories, recycling |
| Vista Social | ~$79–99, 15 profiles | Agencies | Flat fee |
| Typefully | Free; ~$8 per set | X/LinkedIn writers | Threads |
| Statusbrew | ~$69–129; approvals ~$229 | Agencies (Indian-origin) | Inbox rules |
| RecurPost | ~$25 | SMBs | Evergreen recycling |
| **Zoho Social** | Free; ₹600 / ₹1,725 / ₹2,595; Agency ₹13,800 (+GST) | Indian SMBs | **Only major tool with native INR pricing** |
| Mixpost | Lite free (MIT); Pro ~$299 one-time | Self-hosters | One-time licence |
| Indian micro-tools | Postwala (free, Hindi), Social Synk (₹499, UPI, GST), PostStage | Local businesses | Small, unproven |

## 3. User complaints
1. **Price and seat creep (biggest theme).**
   - 25% of 148 Reddit threads about Hootsuite complain about cost.
   - Buffer's per-channel pricing adds up as accounts grow.
   - Approvals sit behind $100–229 tiers.
2. **Billing and cancellation:** unwanted auto-renewals at Hootsuite; refund complaints about Postiz.
3. **Postiz-specific:**
   - Flaky Reddit and Mastodon connections.
   - Duplicating posts is manual.
   - No agency features and no native mobile app.
   - Support and stability complaints.
   - Small review samples (G2 4.8 from 51 reviews; Product Hunt 4.1 from 9).
4. **Silent publish failures** (unverified; seen in competitor blogs).
5. **Generic AI captions** (anecdotal).

## 4. Market size and funding
- **Global** (estimates vary widely between research firms):
  - $19.84B in 2025, 14.2% CAGR (Mordor Intelligence).
  - Technavio: 26.2% CAGR.
- **India** (no software-only figure found):
  - Social media analytics: $136M (2023) to $544M (2028), 31.9% CAGR.
  - AI in social media: 43.8% CAGR.
- **Players:**
  - Sprout Social: FY2025 revenue $457.5M.
  - Hootsuite: ~$350M (3p).
  - Buffer: ~$31M, about 70k paying customers, bootstrapped (3p).
  - Postiz: ~$5M ARR, bootstrapped (3p).
- **Takeaway:** bootstrapped solo founders can win in this category.

## 5. Table stakes vs differentiators
- **Table stakes:**
  - Scheduling to Instagram, Facebook, LinkedIn, X, YouTube, TikTok and Threads.
  - Calendar, drafts, media library, first comment.
  - Basic analytics.
  - AI caption writer.
  - Free tier or trial.
  - Team seats.
  - Mobile-friendly UI.
  - Reliable publishing with retry.
- **Rare and valued:**
  - Client approvals with no login needed.
  - Flat pricing.
  - Publish-failure alerts on WhatsApp.
  - Unified inbox at SMB prices.
  - Evergreen recycling.
  - Brand-voice AI that adapts per platform.
  - Regional-language AI.
  - WhatsApp distribution.
  - Local currency and tax billing.
  - (MCP and agent access, which Postiz already owns.)

## 6. India-specific angles
- **Platform scale (3p):**
  - Instagram ~550M users; YouTube ~500M.
  - ShareChat 180–350M and Moj 160–204M MAU (conflicting figures).
  - Reels and Shorts dominate.
- **Regional languages:** no major scheduler offers serious Hindi, Marathi or Tamil AI.
- **WhatsApp Channels:**
  - **No confirmed official Meta Cloud API for posting to Channels.** Only unofficial gateways do this, which risks account bans.
  - Safe options:
    - Business API template messages for notifications and approvals.
    - A mobile "share to Status/Channel" handoff (reminder plus deep link).
- **ShareChat, Moj, Josh:** no public posting API (unverified). Use manual handoff only.
- **Billing:**
  - A GST invoice is expected; many Indian finance teams reject purchases without one.
  - UPI AutoPay is large (1.27B mandates), but keep cards as a fallback.
- **Price anchor:** Zoho Social ₹600 and Social Synk ₹499. A $29 Postiz plan is about ₹2,500, too high for Indian micro-SMBs.

## 7. Candidate wedges
- **A. Approval-first, flat-price agency and freelancer workflow (recommended).**
  - Clients approve via a link or WhatsApp with no login.
  - Unlimited clients and seats at a flat price; white-label reports.
  - Attacks the top complaint (seat and channel pricing, approvals behind paywalls) and a Postiz gap.
  - Works in both markets.
- **B. Bharat-native:** regional-language AI, WhatsApp distribution, festival calendar. Strong in India but weak globally, with no official Channels API.
- **C. Never-miss-a-post reliability:** health checks, token-expiry warnings, WhatsApp/Telegram alerts. Users see it as hygiene, so it is hard to market as the headline.

**Recommendation:** lead with A. Add B's regional-language captions and C's failure alerts as secondary features, since both are cheap to build.

**Licence caution:** any reuse of Postiz code triggers AGPL-3.0, which would require publishing SenDiz's source. Build clean-room; read Postiz only for ideas.

## Unverified or conflicting
- ShareChat and Moj MAU.
- Whether a WhatsApp Channels API exists.
- Postiz MRR.
- Hootsuite and Buffer revenue.
- Sprout seat price.
- Exact prices for Later, Metricool, Statusbrew and RecurPost.
- India SMM market size.
- Regional-language preference percentages.
