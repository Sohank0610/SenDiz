# SenDiz: social media scheduler with WhatsApp client approvals

Status: **Phase 1 (Skeleton) built** (2026-12-20). See `BUILD_STATUS.md`.

## Run it locally
1. `pnpm install`
2. Copy `.env.example` to `apps/web/.env.local` and fill in the Supabase values (cloud project or `supabase start`).
3. `docker compose up -d` (Postgres + ClamAV), then `DATABASE_URL=... pnpm db:migrate`
4. `pnpm dev` (web on http://localhost:3000 + worker)
5. Checks: `pnpm typecheck && pnpm lint && pnpm test`

Deploy: `docs/deploy-coolify.md`. Dashboard security settings: `docs/security-checklist.md`.


| File | What it is |
|---|---|
| `plan/PLAN.md` | The full plan: positioning, MVP, pricing, architecture, week-by-week steps, KPIs, open items |
| **`prompts/SanDiz-Maker-Prompt.md`** | **The build prompt to use.** One clean prompt in 6 step-by-step phases, merged from the two below plus PLAN.md decisions. Run it with `/sandiz-maker` or `/sendiz-maker` |
| `plan/security_build_prompt.md` | Exact copy of SENDIZ_BUILD_PROMPT.md (older source; superseded by SanDiz-Maker-Prompt.md) |
| `prompts/SENDIZ_BUILD_PROMPT.md` | Original 14-section build prompt (older source; superseded by SanDiz-Maker-Prompt.md) |
| `research/01_market_competitors.md` | Postiz in depth, competitors, complaints, India angles, candidate differentiators |
| `research/02_technical_platforms.md` | Platform APIs and reviews, stack, AI costs, billing, GST, DPDP, app stores |
| `research/03_launch_pricing.md` | Launch playbook, directories, pricing benchmarks, conversion, CAC, SEO |

**How SenDiz differs from Postiz:**
- Built for agencies and freelancers rather than developers and AI agents.
- Client approvals by no-login link and on WhatsApp.
- Unlimited seats, priced per workspace.
- AI in 9 Indian languages.
- Never-miss-a-post alerts.
- INR with GST invoices, plus USD.

**Do first:**
1. Domain and trademark check.
2. Business entity and GST.
3. Start the Meta, LinkedIn, Google and TikTok app reviews in week 1.

The plan explains why the reviews come first.
