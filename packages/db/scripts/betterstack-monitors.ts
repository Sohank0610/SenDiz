/**
 * Creates the Better Stack uptime monitors behind the public status page (spec Phase 6 step 4):
 * the web app's /api/health and the worker's /healthz. Existing monitors with the same URL are
 * left alone, so running it twice is safe.
 *
 *   BETTERSTACK_API_TOKEN=... APP_URL=https://sendiz.vercel.app WORKER_HEALTH_URL=https://worker.example.com/healthz \
 *     pnpm --filter @sendiz/db monitors:setup            # dry run: prints what it would create
 *   ... pnpm --filter @sendiz/db monitors:setup --apply  # creates them
 *
 * API: https://betterstack.com/docs/uptime/api/create-a-new-monitor/ (Bearer token, JSON:API).
 * Add the monitors to your status page in the Better Stack dashboard and put its address in
 * NEXT_PUBLIC_STATUS_PAGE_URL so the site footer links to it.
 */
const API = 'https://uptime.betterstack.com/api/v2/monitors';

interface Wanted {
  pronounceable_name: string;
  url: string;
}

export function wantedMonitors(env: Record<string, string | undefined>): Wanted[] {
  const out: Wanted[] = [];
  if (env.APP_URL) out.push({ pronounceable_name: 'SenDiz web', url: `${env.APP_URL.replace(/\/$/, '')}/api/health` });
  if (env.WORKER_HEALTH_URL) out.push({ pronounceable_name: 'SenDiz worker', url: env.WORKER_HEALTH_URL });
  return out;
}

async function main() {
  const token = process.env.BETTERSTACK_API_TOKEN;
  const apply = process.argv.includes('--apply');
  const wanted = wantedMonitors(process.env);
  if (!wanted.length) throw new Error('Set APP_URL (and WORKER_HEALTH_URL for the worker).');
  if (!token) throw new Error('BETTERSTACK_API_TOKEN is not set.');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const existing = (await (await fetch(API, { headers })).json()) as { data?: { attributes?: { url?: string } }[] };
  const have = new Set((existing.data ?? []).map((m) => m.attributes?.url));
  for (const w of wanted) {
    if (have.has(w.url)) {
      console.info(`exists   ${w.url}`);
      continue;
    }
    if (!apply) {
      console.info(`would add ${w.url}`);
      continue;
    }
    const r = await fetch(API, { method: 'POST', headers, body: JSON.stringify({ monitor_type: 'status', check_frequency: 60, ...w }) });
    if (!r.ok) throw new Error(`Better Stack refused ${w.url}: HTTP ${r.status}`);
    console.info(`added    ${w.url}`);
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/betterstack-monitors.ts')) {
  main().catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
}
