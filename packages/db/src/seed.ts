/**
 * Demo data seed (spec Phase 6 step 3). Run with `pnpm db:seed` (needs DATABASE_URL).
 *
 * What it creates:
 *  - One demo agency organization (slug `demo-agency`, plan agency, IN / INR / Razorpay) with an
 *    owner and a second member (org role `member`, workspace role `editor`).
 *  - Three workspaces: a Pune café posting in Marathi + English (Asia/Kolkata), a D2C skincare
 *    brand posting in Hinglish (Asia/Kolkata) and a SaaS startup posting in English (Europe/London).
 *  - Demo channels (meta `{ demo: true }`, no token secret, no real tokens), 30 posts covering every
 *    post status, each with a version-1 snapshot and per-channel targets, some tied to 2027
 *    festivals read from `festival_events` (migration 0007).
 *  - Two reviewers, a pending WhatsApp bulk approval, a pending email approval, one answered
 *    approval (changes requested) and a few comments, all through the real approval helpers.
 *
 * Target statuses: `post_targets.status` shares the `post_status` enum, but the publishing pipeline
 * only ever writes draft / scheduled / publishing / published / failed to a target (review states
 * and `partially_failed` are post-level). The seed uses exactly those, so every row is one the app
 * itself could have produced.
 *
 * Idempotent: if an organization with slug `demo-agency` exists it is deleted (everything below it
 * cascades) and recreated. Demo users are matched by email and reused, never duplicated.
 *
 * Users:
 *  - If SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL are set, missing demo users are created
 *    through the Supabase Auth admin API (email confirmed; password from SEED_DEMO_PASSWORD if set,
 *    otherwise sign in with a magic link).
 *  - Otherwise rows are inserted straight into auth.users (needs a superuser / owner DATABASE_URL, as
 *    local Postgres and the test harness provide). Such users exist for display and RLS but cannot
 *    sign in on a real Supabase project.
 *
 * Safety: refuses to run when NODE_ENV=production unless SEED_ALLOW_PRODUCTION=1.
 * Times are UTC instants relative to "now"; no money is written (nothing here is billed).
 */
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { eq, inArray } from 'drizzle-orm';
import { jsonb, pgSchema, text, uuid } from 'drizzle-orm/pg-core';
import { addComment, createApprovalRequest, decideApproval } from './approvals';
import type { DB } from './client';
import {
  channels,
  festivalEvents,
  memberships,
  organizations,
  posts,
  postTargets,
  postVersions,
  reviewers,
  workspaceMembers,
  workspaces,
} from './schema';

export const DEMO_ORG_SLUG = 'demo-agency';

/** Minimal view of Supabase's auth.users (only the columns the seed touches). */
const authUsers = pgSchema('auth').table('users', {
  id: uuid('id').primaryKey(),
  email: text('email'),
  rawUserMetaData: jsonb('raw_user_meta_data'),
});

type Env = Record<string, string | undefined>;
type PostStatus = (typeof posts.$inferSelect)['status'];
type TargetStatus = 'draft' | 'scheduled' | 'publishing' | 'published' | 'failed';

export interface SeedOptions {
  now?: Date;
  env?: Env;
  log?: (msg: string) => void;
}

export interface SeedResult {
  orgId: string;
  ownerId: string;
  memberId: string;
  workspaceIds: { cafe: string; skincare: string; saas: string };
  posts: number;
}

export function assertSeedAllowed(env: Env = process.env): void {
  if (env.NODE_ENV === 'production' && env.SEED_ALLOW_PRODUCTION !== '1') {
    throw new Error('Refusing to seed demo data with NODE_ENV=production. Set SEED_ALLOW_PRODUCTION=1 to override.');
  }
}

// ------------------------------------------------------------------ users

async function ensureUser(db: DB, env: Env, email: string, fullName: string): Promise<string> {
  const [found] = await db.select({ id: authUsers.id }).from(authUsers).where(eq(authUsers.email, email));
  if (found) return found.id;
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/admin/users`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        email,
        email_confirm: true,
        user_metadata: { full_name: fullName },
        ...(env.SEED_DEMO_PASSWORD ? { password: env.SEED_DEMO_PASSWORD } : {}),
      }),
    });
    if (!res.ok) throw new Error(`Supabase admin API refused to create ${email}: HTTP ${res.status}`);
    const body = (await res.json()) as { id?: string; user?: { id?: string } };
    const id = body.id ?? body.user?.id;
    if (!id) throw new Error(`Supabase admin API returned no user id for ${email}`);
    return id;
  }
  const id = randomUUID();
  await db.insert(authUsers).values({ id, email, rawUserMetaData: { full_name: fullName } });
  return id;
}

// ------------------------------------------------------------------ content

interface PostSpec {
  status: PostStatus;
  text: string;
  /** Hours from now (UTC), or a festival from festival_events plus a local wall-clock time. */
  when?: { hours: number } | { festival: string; utcTime: string };
  tags?: string[];
  /** Channel keys this post goes to (defaults to every channel in the workspace). */
  on?: string[];
  /** Failure shown on the failed target(s). */
  error?: { code: string; message: string };
}

interface WorkspaceSpec {
  key: 'cafe' | 'skincare' | 'saas';
  name: string;
  slug: string;
  timezone: string;
  language: string;
  brandColor: string;
  requireApproval: boolean;
  autoApproveHours: number | null;
  channels: { key: string; platform: string; displayName: string; status: 'connected' | 'expiring' | 'broken' | 'rate_limited'; lastError?: string }[];
  posts: PostSpec[];
}

// 09:00 IST = 03:30 UTC; 10:00 London (GMT) = 10:00 UTC.
const IST_9AM = '03:30:00';
const LONDON_10AM = '10:00:00';

const WORKSPACES: WorkspaceSpec[] = [
  {
    key: 'cafe',
    name: 'Peth & Pour Café, Pune',
    slug: 'peth-and-pour',
    timezone: 'Asia/Kolkata',
    language: 'mr',
    brandColor: '#8B4513',
    requireApproval: true,
    autoApproveHours: null,
    channels: [
      { key: 'ig', platform: 'instagram', displayName: 'Peth & Pour Café', status: 'connected' },
      { key: 'fb', platform: 'facebook', displayName: 'Peth & Pour Café Pune', status: 'broken', lastError: 'The Facebook Page token expired. Reconnect the Page to keep publishing.' },
    ],
    posts: [
      { status: 'published', when: { hours: -50 }, tags: ['menu', 'monsoon'], text: 'पुण्याच्या पावसात गरमागरम कटिंग चहा आणि कुरकुरीत कांदा भजी ☔ आजपासून आमचा पावसाळी मेनू सुरू!\nOur monsoon menu is live: cutting chai, kanda bhaji and a new filter-coffee affogato.' },
      { status: 'published', when: { hours: -122 }, tags: ['anniversary'], text: 'आमच्या बाणेर शाखेचा पहिला वाढदिवस 🎉 तुमच्या प्रेमाबद्दल मनापासून आभार.\nSaturday only at Baner: your second coffee is on us.' },
      { status: 'scheduled', when: { festival: 'Ganesh Chaturthi', utcTime: IST_9AM }, tags: ['festival:ganesh-chaturthi'], text: 'गणपती बाप्पा मोरया! 🙏 या गणेशोत्सवात घरी बनवलेले उकडीचे मोदक आमच्या काउंटरवर.\nPre-order steamed ukadiche modak by 2 September and pick them up fresh on Chaturthi morning.' },
      { status: 'scheduled', when: { festival: 'Diwali', utcTime: IST_9AM }, tags: ['festival:diwali'], text: 'दिवाळीच्या हार्दिक शुभेच्छा! 🪔 आमचा फराळ बॉक्स: चकली, करंजी, शंकरपाळे आणि बेसन लाडू.\nOur Diwali faral box delivers across Pune from 20 October.' },
      { status: 'draft', when: { festival: 'Holi', utcTime: IST_9AM }, tags: ['festival:holi'], text: 'होळीची तयारी झाली? थंडाई आणि पुरणपोळी तयार आहे! 🎨\nHoli special: thandai made with real saffron and almonds, served all day.' },
      { status: 'client_review', when: { hours: 72 }, tags: ['new-product'], text: 'नवीन: नाचणी चॉकलेट कुकीज 🍪 गूळ घालून, मैदा नाही.\nNew ragi chocolate cookies, sweetened with jaggery and made without refined flour.' },
      { status: 'client_review', when: { hours: 148 }, tags: ['community'], text: 'रविवारी सकाळी ८ वाजता कॉफी आणि स्केचिंग भेट ✏️\nSunday 8 am sketch-and-coffee meetup: bring a pencil, we bring the coffee.' },
      { status: 'approved', tags: ['team'], text: 'आमचे मुख्य बरिस्ता ओंकार यांची ओळख ☕ गेली सहा वर्षे ते लाटे आर्ट शिकवत आहेत.\nMeet Omkar, our head barista and the hand behind every rosetta on your cup.' },
      { status: 'failed', when: { hours: -20 }, on: ['fb'], tags: ['events'], error: { code: 'token_expired', message: 'Facebook rejected the Page token (expired). Reconnect the channel, then retry.' }, text: 'आज संध्याकाळी ७ वाजता लाईव्ह संगीत: अकॉस्टिक गाणी आणि गरम मिसळ 🎶\nLive acoustic set tonight from 7 pm, with a plate of hot misal.' },
      { status: 'partially_failed', when: { hours: -30 }, tags: ['menu', 'winter'], error: { code: 'token_expired', message: 'Facebook rejected the Page token (expired). Reconnect the channel, then retry.' }, text: 'हिवाळ्यासाठी खास: गूळ आणि सुंठ घातलेले हॉट चॉकलेट ❄️\nWinter special: jaggery and dry-ginger hot chocolate, only till February.' },
    ],
  },
  {
    key: 'skincare',
    name: 'Glowmitti Skincare',
    slug: 'glowmitti',
    timezone: 'Asia/Kolkata',
    language: 'hi-Latn',
    brandColor: '#C8745A',
    requireApproval: true,
    autoApproveHours: 48,
    channels: [
      { key: 'ig', platform: 'instagram', displayName: 'Glowmitti', status: 'connected' },
      { key: 'th', platform: 'threads', displayName: 'glowmitti', status: 'connected' },
    ],
    posts: [
      { status: 'published', when: { hours: -26 }, tags: ['winter', 'product'], text: 'Winter aa gayi aur skin dry ho rahi hai? 🥶 Hamara kesar-badam night balm raat ko lagao, subah soft skin feel karo. Fragrance-free, parabens-free.' },
      { status: 'published', when: { hours: -98 }, tags: ['education', 'spf'], text: 'Sunscreen sirf summer ke liye nahi hai, yaar ☀️ Hamara SPF 50 gel: no white cast, Indian skin tones par tested. Bahar nikalne se 15 minute pehle lagao.' },
      { status: 'scheduled', when: { hours: 50 }, tags: ['education', 'myth-vs-fact'], text: 'Myth vs fact: "Oily skin ko moisturiser nahi chahiye" ❌ Galat! Lightweight gel moisturiser oil balance karne mein help karta hai. Swipe karke poori details padho.' },
      { status: 'draft', tags: ['brand-story'], text: 'Founder ki kahani: Nani ke ubtan se hamari chhoti si lab tak ka safar 🌿 (Pehle batch ki photo add karni hai.)' },
      { status: 'draft', tags: ['giveaway'], text: 'Giveaway idea: 3 winners ko full routine kit. Rules abhi final nahi hain, legal team se check karna hai.' },
      { status: 'in_review', when: { hours: 98 }, tags: ['launch', 'serum'], text: 'New launch alert 🚨 Vitamin C serum, 10% stable formula, dull skin ke liye. Pehli baar use kar rahe ho? Patch test zaroor karo.' },
      { status: 'changes_requested', when: { hours: 122 }, tags: ['wedding-season'], text: 'Shaadi season ready? 💍 Bridal glow kit mein face pack, serum aur lip balm, sab ek hi box mein. Guaranteed glow!' },
      { status: 'client_review', when: { festival: 'Raksha Bandhan', utcTime: IST_9AM }, tags: ['festival:raksha-bandhan'], text: 'Is Rakhi, behen ko do self-care ka gift 🎁 Rakhi box mein mini serum, lip tint aur ek handwritten note.' },
      { status: 'publishing', when: { hours: 0 }, tags: ['sale'], text: 'Flash sale sirf aaj raat 9 baje tak ⏰ Saare cleansers par 20% off, code GLOW20. Stock limited hai, jaldi karo!' },
      { status: 'approved', tags: ['routine'], text: 'Routine Friday 🧴 3-step night routine: cleanser, serum, moisturiser. Bas itna hi, overcomplicate mat karo.' },
    ],
  },
  {
    key: 'saas',
    name: 'Quillstack',
    slug: 'quillstack',
    timezone: 'Europe/London',
    language: 'en',
    brandColor: '#2F5BEA',
    requireApproval: false,
    autoApproveHours: null,
    channels: [
      { key: 'li', platform: 'linkedin_page', displayName: 'Quillstack', status: 'connected' },
      { key: 'x', platform: 'x', displayName: '@quillstackhq', status: 'rate_limited', lastError: 'X returned 429 Too Many Requests; publishing resumes after the rate-limit window.' },
    ],
    posts: [
      { status: 'published', when: { hours: -46 }, tags: ['changelog'], text: 'Recurring invoices are here. Set the schedule once and Quillstack sends, reminds and reconciles for you. Full changelog in the comments.' },
      { status: 'published', when: { hours: -170 }, tags: ['engineering'], text: 'Three things we learned moving our job queue from cron to Postgres:\n1. SKIP LOCKED is your friend.\n2. Idempotency keys everywhere.\n3. Alert on queue lag, not on errors.' },
      { status: 'scheduled', when: { festival: 'Black Friday', utcTime: LONDON_10AM }, tags: ['festival:black-friday', 'promo'], text: 'No countdown timers, no fake scarcity. Black Friday: 30% off annual plans for 72 hours, and existing customers get the same price on renewal.' },
      { status: 'scheduled', when: { festival: 'Christmas', utcTime: LONDON_10AM }, tags: ['festival:christmas'], text: 'The Quillstack team is offline 24 to 26 December. Billing emergencies still reach a human. Happy holidays from all of us.' },
      { status: 'draft', tags: ['hiring'], text: 'We are hiring a senior backend engineer, remote across UK and EU time zones. Postgres, TypeScript and kind code reviews.' },
      { status: 'draft', tags: ['thread'], text: 'Thread idea: how we show prices in GBP, EUR and INR without confusing anyone (and what we got wrong first).' },
      { status: 'in_review', when: { hours: 194 }, tags: ['webinar'], text: 'Free webinar on 14 January: close your books in 20 minutes a month. 45 minutes, live Q&A, and the recording goes to everyone who registers.' },
      { status: 'failed', when: { hours: -8 }, on: ['x'], tags: ['status'], error: { code: 'rate_limited', message: 'X kept returning 429 after 5 attempts. Retry once the rate-limit window resets.' }, text: 'Status update: invoice PDFs were delayed by 18 minutes this morning. Root cause and fix are in our incident note.' },
      { status: 'partially_failed', when: { hours: -74 }, tags: ['integrations'], error: { code: 'rate_limited', message: 'X kept returning 429 after 5 attempts. Retry once the rate-limit window resets.' }, text: 'Quillstack now exports straight to Xero and FreeAgent. Connect once, and every paid invoice lands in your ledger.' },
      { status: 'publishing', when: { hours: 0 }, tags: ['recap'], text: 'Our 2026 recap: 12 releases, 4 we are proud of, and 1 we rolled back (and why).' },
    ],
  },
];

/** How each target of a post looks for a given post status (first target, other targets). */
function targetStatuses(status: PostStatus, count: number): TargetStatus[] {
  const all = (s: TargetStatus) => Array.from({ length: count }, () => s);
  switch (status) {
    case 'scheduled':
      return all('scheduled');
    case 'publishing':
      return all('publishing');
    case 'published':
      return all('published');
    case 'failed':
      return all('failed');
    case 'partially_failed':
      return Array.from({ length: count }, (_, i) => (i === 0 ? 'published' : 'failed'));
    default:
      return all('draft'); // review states live on the post, not on targets
  }
}

// ------------------------------------------------------------------ seed

export async function seedDemo(db: DB, opts: SeedOptions = {}): Promise<SeedResult> {
  const env = opts.env ?? process.env;
  assertSeedAllowed(env);
  const now = opts.now ?? new Date();
  const log = opts.log ?? (() => {});
  const hoursFromNow = (h: number) => new Date(now.getTime() + h * 3_600_000);

  // Idempotency: drop the previous demo org (cascades to workspaces, posts, approvals, ...).
  const removed = await db.delete(organizations).where(eq(organizations.slug, DEMO_ORG_SLUG)).returning({ id: organizations.id });
  if (removed.length) log('removed the previous demo organization');

  const ownerId = await ensureUser(db, env, 'demo-owner@example.com', 'Aarav Deshpande');
  const memberId = await ensureUser(db, env, 'demo-editor@example.com', 'Meera Iyer');

  const festivalNames = WORKSPACES.flatMap((w) => w.posts.flatMap((p) => (p.when && 'festival' in p.when ? [p.when.festival] : [])));
  const festRows = await db.select({ name: festivalEvents.name, date: festivalEvents.date }).from(festivalEvents).where(inArray(festivalEvents.name, festivalNames));
  const festivalDate = new Map(festRows.map((f) => [f.name, f.date]));
  for (const n of festivalNames) {
    if (!festivalDate.has(n)) throw new Error(`Festival "${n}" is missing from festival_events. Run the migrations first.`);
  }

  const [org] = await db
    .insert(organizations)
    .values({
      name: 'Sahyadri Social (demo agency)',
      slug: DEMO_ORG_SLUG,
      country: 'IN',
      currency: 'INR',
      billingProvider: 'razorpay',
      billingStateCode: '27',
      billingAddress: 'Demo address, Pune, Maharashtra',
      plan: 'agency',
    })
    .returning({ id: organizations.id });
  const orgId = org!.id;
  await db.insert(memberships).values([
    { orgId, userId: ownerId, orgRole: 'owner' },
    { orgId, userId: memberId, orgRole: 'member' },
  ]);

  const wsIds = {} as SeedResult['workspaceIds'];
  const postIdsBy = new Map<string, string[]>(); // `${wsKey}:${status}` -> post ids in spec order
  let postCount = 0;

  for (const w of WORKSPACES) {
    const [ws] = await db
      .insert(workspaces)
      .values({
        orgId,
        name: w.name,
        slug: w.slug,
        timezone: w.timezone,
        primaryLanguage: w.language,
        brandColor: w.brandColor,
        requireApproval: w.requireApproval,
        autoApproveHours: w.autoApproveHours,
        createdAt: hoursFromNow(-24 * 60),
      })
      .returning({ id: workspaces.id });
    const wsId = ws!.id;
    wsIds[w.key] = wsId;
    await db.insert(workspaceMembers).values([
      { workspaceId: wsId, userId: ownerId, role: 'manager' },
      { workspaceId: wsId, userId: memberId, role: 'editor' },
    ]);

    const channelIds = new Map<string, string>();
    for (const c of w.channels) {
      const [ch] = await db
        .insert(channels)
        .values({
          orgId,
          workspaceId: wsId,
          platform: c.platform,
          externalId: `demo-${w.slug}-${c.key}`,
          displayName: c.displayName,
          tokenSecretId: null,
          status: c.status,
          lastCheckedAt: hoursFromNow(-1),
          lastError: c.lastError ?? null,
          meta: { demo: true },
        })
        .returning({ id: channels.id });
      channelIds.set(c.key, ch!.id);
    }

    for (const [i, p] of w.posts.entries()) {
      let scheduledAt: Date | null = null;
      if (p.when && 'hours' in p.when) scheduledAt = hoursFromNow(p.when.hours);
      else if (p.when) scheduledAt = new Date(`${festivalDate.get(p.when.festival)}T${p.when.utcTime}Z`);
      // Posts that go through the approval helpers start as drafts; the helpers move them on.
      const viaHelper = p.status === 'client_review' || p.status === 'changes_requested';
      const createdAt = hoursFromNow(-24 * (14 - i) - 3);
      const approved = p.status === 'approved' || p.status === 'scheduled' || ['publishing', 'published', 'failed', 'partially_failed'].includes(p.status);
      const authorId = i % 3 === 2 ? memberId : ownerId;
      const [row] = await db
        .insert(posts)
        .values({
          orgId,
          workspaceId: wsId,
          authorId,
          baseText: p.text,
          status: viaHelper ? 'draft' : p.status,
          scheduledAt,
          tags: p.tags ?? [],
          approvedAt: approved && w.requireApproval ? createdAt : null,
          approvedVersion: approved && w.requireApproval ? 1 : null,
          createdAt,
          updatedAt: createdAt,
        })
        .returning();
      const postId = row!.id;
      const keys = p.on ?? w.channels.map((c) => c.key);
      const statuses = targetStatuses(p.status, keys.length);
      const targets = keys.map((k, ti) => {
        const s = statuses[ti]!;
        const failed = s === 'failed';
        return {
          postId,
          orgId,
          channelId: channelIds.get(k)!,
          text: p.text,
          status: s,
          scheduledAt,
          idempotencyKey: `pt_${randomUUID()}`,
          attempts: failed ? 5 : s === 'published' || s === 'publishing' ? 1 : 0,
          queuedAt: s === 'publishing' ? hoursFromNow(-0.05) : null,
          publishStartedAt: s === 'publishing' ? hoursFromNow(-0.03) : null,
          publishedAt: s === 'published' ? scheduledAt : null,
          externalPostId: s === 'published' ? `demo_${randomUUID().slice(0, 12)}` : null,
          lastErrorCode: failed ? (p.error?.code ?? 'unknown') : null,
          lastErrorMessage: failed ? (p.error?.message ?? 'Publishing failed.') : null,
        };
      });
      const insertedTargets = await db.insert(postTargets).values(targets).returning();
      await db.insert(postVersions).values({ postId, orgId, version: 1, snapshot: { post: row, targets: insertedTargets }, authorId, createdAt });
      const k = `${w.key}:${p.status}`;
      postIdsBy.set(k, [...(postIdsBy.get(k) ?? []), postId]);
      postCount++;
    }
  }

  // ---------------------------------------------------------------- reviewers & approvals
  const [cafeReviewer] = await db
    .insert(reviewers)
    .values({
      orgId,
      workspaceId: wsIds.cafe,
      name: 'Sayali Kulkarni (café owner)',
      email: 'sayali.demo@example.com',
      whatsappE164: '+919000000101',
      whatsappConsentAt: hoursFromNow(-24 * 30),
      whatsappLastInboundAt: hoursFromNow(-30),
    })
    .returning({ id: reviewers.id });
  const [skinReviewer] = await db
    .insert(reviewers)
    .values({ orgId, workspaceId: wsIds.skincare, name: 'Ritika Malhotra (brand lead)', email: 'ritika.demo@example.com' })
    .returning({ id: reviewers.id });

  // Pending WhatsApp bulk approval: both café posts waiting on the owner.
  await createApprovalRequest(db, {
    orgId,
    workspaceId: wsIds.cafe,
    postIds: postIdsBy.get('cafe:client_review') ?? [],
    reviewerId: cafeReviewer!.id,
    channel: 'whatsapp',
    note: 'Sayali tai, next week’s two posts. Reply Approve or tell us what to change.',
    sentBy: ownerId,
    now: hoursFromNow(-5),
  });
  // Pending email approval for the Rakhi post.
  await createApprovalRequest(db, {
    orgId,
    workspaceId: wsIds.skincare,
    postIds: postIdsBy.get('skincare:client_review') ?? [],
    reviewerId: skinReviewer!.id,
    channel: 'email',
    note: 'Rakhi campaign hero post for your sign-off.',
    sentBy: memberId,
    now: hoursFromNow(-2),
  });
  // Answered approval: the reviewer asked for changes (writes the reviewer's comment too).
  const changesPost = postIdsBy.get('skincare:changes_requested')![0]!;
  const answered = await createApprovalRequest(db, {
    orgId,
    workspaceId: wsIds.skincare,
    postIds: [changesPost],
    reviewerId: skinReviewer!.id,
    channel: 'email',
    sentBy: memberId,
    now: hoursFromNow(-28),
  });
  await decideApproval(db, {
    token: answered.token,
    via: 'link',
    now: hoursFromNow(-26),
    decisions: [{ postId: changesPost, decision: 'changes_requested', comment: 'Kit ka price add karo (₹1,499) aur "Guaranteed glow" hatao, hum results guarantee nahi kar sakte.' }],
  });

  // Team comments.
  await addComment(db, { orgId, postId: postIdsBy.get('cafe:draft')![0]!, authorUserId: memberId, source: 'app', body: 'Thandai photo shoot is on Thursday; I will swap in the real picture after that.' });
  await addComment(db, { orgId, postId: postIdsBy.get('saas:in_review')![0]!, authorUserId: ownerId, source: 'app', body: 'Can we add the registration link as the first comment on LinkedIn instead of in the body?' });

  log(`seeded ${postCount} posts across ${WORKSPACES.length} workspaces in org ${DEMO_ORG_SLUG}`);
  return { orgId, ownerId, memberId, workspaceIds: wsIds, posts: postCount };
}

// ------------------------------------------------------------------ CLI (`pnpm db:seed`)

async function main() {
  assertSeedAllowed();
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }
  const { default: postgres } = await import('postgres');
  const { drizzle } = await import('drizzle-orm/postgres-js');
  const schema = await import('./schema');
  const client = postgres(url, { max: 1, prepare: false });
  try {
    const db = drizzle(client, { schema }) as unknown as DB;
    const r = await seedDemo(db, { log: (m) => console.info(m) });
    console.info(`demo data ready: org ${r.orgId}; sign in as demo-owner@example.com or demo-editor@example.com`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
