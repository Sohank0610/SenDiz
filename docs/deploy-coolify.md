# Deploying SenDiz on Hetzner + Coolify

This is option B in the README's deploy section (the README also covers web on Vercel with the worker here). Two containers from one repo: **web** (Next.js, `apps/web/Dockerfile`) and **worker** (long-lived Node process, `apps/worker/Dockerfile`). Supabase (Postgres + Auth) is the managed cloud project. Cloudflare sits in front of everything.

## 1. Server
1. Hetzner Cloud CX32 or larger (Ubuntu 24.04), in Falkenstein, Nuremberg or Helsinki. Add your SSH key and turn off password SSH.
2. Firewall: allow 22 (your IP only), 80 and 443. Nothing else.
3. Install Coolify: `curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash`, then open `http://SERVER_IP:8000` and create the admin account with MFA on.

## 2. Supabase
1. Create the project (region: Mumbai `ap-south-1` for India-first latency).
2. Run migrations from your machine: `DATABASE_URL=<direct connection string> pnpm db:migrate`.
3. Apply the Auth settings in [security-checklist.md](security-checklist.md#supabase-auth-settings).

## 3. Coolify applications
Create both from the Git repository (GitHub App source):

| App | Dockerfile | Port | Health check | Domain |
|---|---|---|---|---|
| sendiz-web | `apps/web/Dockerfile` | 3000 | `/api/health` | `sendiz.app` |
| sendiz-worker | `apps/worker/Dockerfile` | 8081 (internal) | `/healthz` | none (not public) |

- **Build arguments (web):** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_POSTHOG_KEY`. These are public values only.
- **Runtime environment:** everything else from `.env.example`, entered as Coolify secrets. Mark `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` and every `*_SECRET` / `*_TOKEN` as secret, and never as a build argument.
- **Web `DATABASE_URL`:** the Supabase pooler in transaction mode (port 6543). **Worker `DATABASE_URL`:** the session-mode or direct connection, because pg-boss (Phase 2) needs `LISTEN`/advisory locks.
- **Worker:** 1 replica for now. Phase 2's pg-boss handles multiple replicas safely.
- Turn on **auto-deploy on push to `main`** only after CI is green (Coolify waits for the GitHub checks when it's set to the GitHub App source).

## 4. Cloudflare
1. DNS `sendiz.app` and `portal.sendiz.app` → server IP, proxied (orange cloud).
2. SSL/TLS: **Full (strict)**; Coolify issues the origin certificate via Let's Encrypt.
3. WAF: managed rules + OWASP Core Rule Set on; a rate-limit rule for `/api/auth/*` as a second layer behind the app's own limits.
4. Bot Fight Mode on. When to use the **Under Attack** toggle is in the incident runbook in [`SECURITY.md`](../SECURITY.md#step-2-containment).
5. Turnstile: create a widget for `sendiz.app` and put the keys in `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`.
6. Origin lock: allow 80 and 443 only from [Cloudflare IP ranges](https://www.cloudflare.com/ips/) in the Hetzner firewall.

## 5. Smoke test after each deploy
- `curl -sI https://sendiz.app/login` shows `content-security-policy`, `strict-transport-security` and `x-frame-options: DENY`.
- `https://sendiz.app/api/health` returns `{"ok":true}`.
- The worker container is healthy in Coolify.
