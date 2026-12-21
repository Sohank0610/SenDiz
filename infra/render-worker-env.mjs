// Writes .env.render-worker (git-ignored) with only the variables the worker needs, copied
// from the project's .env, for Render's "Add from .env" upload. Prints names, never values.
// Usage: node infra/render-worker-env.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_VARS = [
  'DATABASE_URL', 'TOKEN_ENCRYPTION_KEY', 'IP_HASH_SALT', 'APP_URL', 'EMAIL_FROM',
  'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
  'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET',
  'RESEND_API_KEY', 'SENTRY_DSN',
  'X_CLIENT_ID', 'X_CLIENT_SECRET', 'LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'TELEGRAM_BOT_TOKEN',
  'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_APP_SECRET',
];

const found = new Map();
for (const line of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && WORKER_VARS.includes(m[1]) && m[2] !== '' && !/^FILL/i.test(m[2])) found.set(m[1], m[2]);
}
const out = join(root, '.env.render-worker');
writeFileSync(out, [...found].map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
console.log(`Wrote ${out}`);
console.log(`Included: ${[...found.keys()].join(', ')}`);
const missing = ['DATABASE_URL', 'TOKEN_ENCRYPTION_KEY', 'R2_BUCKET'].filter((k) => !found.has(k));
if (missing.length) console.log(`MISSING required: ${missing.join(', ')}`);
