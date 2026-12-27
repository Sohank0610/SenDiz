# Security setup checklist (outside the code)

Settings that live in dashboards rather than in the repo. Apply them before going live; CI and the app assume they're in place.

## Supabase Auth settings
- **URL configuration:** Site URL `https://sendiz.app`; redirect URLs `https://sendiz.app/auth/callback` and `http://localhost:3000/auth/callback`.
- **Providers:** Email (OTP code, 6 digits, 10-minute expiry, confirm email on), Google, Apple.
- **Email template (Magic Link / OTP):** show `{{ .Token }}` (the app signs in with the 6-digit code, not a link).
- **Passwords:** minimum length 10; turn on *leaked password protection* (the app also checks HIBP itself).
- **Sessions:** JWT expiry **900 seconds**; refresh token rotation on, with reuse interval 10 s; detect compromised tokens on.
- **MFA:** enable **TOTP** and **WebAuthn (passkeys)**. Off for now: the app asks owners and admins for it only when `TWO_FACTOR_LOGIN=on` is set.
- **Rate limits:** keep Supabase's defaults; the app adds its own (5 attempts per 15 minutes, then exponential lockout).
- **Service role key:** stored only in Coolify secrets for web and worker.

## GitHub repository
- **Branch protection on `main`:** require pull requests, require the CI checks (`Typecheck, lint, test`, `pnpm audit`, `Secret scan (gitleaks)`, `SAST (Semgrep)`, `Build images`, `CodeQL`), require signed commits, block force-pushes.
- **Secret scanning + push protection:** on.
- **Dependabot alerts and security updates:** on (`.github/dependabot.yml` handles version updates).
- **Socket.dev:** install the Socket GitHub App on the repository and add its check to the required checks. It flags malicious or typosquatted packages in dependency pull requests.
- **gitleaks:** if the repository belongs to a GitHub organization, add a free `GITLEAKS_LICENSE` secret.
- **Actions:** every third-party action is pinned to a full commit SHA. Dependabot keeps the pins current.

## Cloudflare
See [deploy-coolify.md § Cloudflare](deploy-coolify.md#4-cloudflare).
