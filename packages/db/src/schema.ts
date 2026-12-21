/**
 * SenDiz data model (spec Part B4).
 *
 * Conventions:
 *  - Every business table has `org_id`; workspace-scoped tables also have `workspace_id`.
 *  - UUID primary keys only. Times are `timestamptz` (stored UTC).
 *  - Money is stored in minor units (`*_minor`, bigint); model cost in micro-USD.
 *  - Row Level Security is enabled on every table in migration 0001_rls.sql.
 *  - `user_id` columns reference `auth.users(id)`; those FKs live in the RLS migration because
 *    `auth.users` is owned by Supabase Auth, not by this schema.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------- enums
export const currencyEnum = pgEnum('currency', ['INR', 'USD']);
export const billingProviderEnum = pgEnum('billing_provider', ['razorpay', 'paddle']);
export const planEnum = pgEnum('plan', ['free', 'starter', 'pro', 'agency']);
export const orgRoleEnum = pgEnum('org_role', ['owner', 'admin', 'member']);
export const workspaceRoleEnum = pgEnum('workspace_role', ['manager', 'editor', 'viewer']);
export const channelStatusEnum = pgEnum('channel_status', [
  'connected',
  'expiring',
  'broken',
  'rate_limited',
]);
export const scanStatusEnum = pgEnum('scan_status', ['pending', 'clean', 'infected', 'rejected']);
export const postStatusEnum = pgEnum('post_status', [
  'draft',
  'in_review',
  'client_review',
  'changes_requested',
  'approved',
  'scheduled',
  'publishing',
  'published',
  'failed',
  'partially_failed',
]);
export const approvalChannelEnum = pgEnum('approval_channel', ['link', 'whatsapp', 'email']);
export const approvalStatusEnum = pgEnum('approval_status', [
  'pending',
  'approved',
  'changes_requested',
  'expired',
]);
export const commentSourceEnum = pgEnum('comment_source', ['app', 'link', 'whatsapp']);
export const notificationChannelEnum = pgEnum('notification_channel', [
  'in_app',
  'email',
  'whatsapp',
  'telegram',
]);
export const billingIntervalEnum = pgEnum('billing_interval', ['month', 'year']);
export const usageKindEnum = pgEnum('usage_kind', [
  'ai_credit',
  'x_credit',
  'wa_message',
  'post_published',
  'media_bytes',
]);
export const webhookProviderEnum = pgEnum('webhook_provider', [
  'razorpay',
  'paddle',
  'whatsapp',
  'meta',
  'tiktok',
]);

const id = () => uuid('id').primaryKey().defaultRandom();
const orgId = () =>
  uuid('org_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });
const workspaceId = () =>
  uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' });
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

// ---------------------------------------------------------------- tenancy
export const organizations = pgTable('organizations', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  country: char('country', { length: 2 }).notNull(),
  currency: currencyEnum('currency').notNull(),
  billingProvider: billingProviderEnum('billing_provider').notNull(),
  gstin: varchar15('gstin'),
  billingStateCode: char('billing_state_code', { length: 2 }),
  billingAddress: text('billing_address'),
  plan: planEnum('plan').notNull().default('free'),
  trialEndsAt: ts('trial_ends_at'),
  /** Phase 6: owner asked to delete; purged at deletion_due_at (30 days) unless cancelled. */
  deletionRequestedAt: ts('deletion_requested_at'),
  deletionDueAt: ts('deletion_due_at'),
  deletionRequestedBy: uuid('deletion_requested_by'),
  createdAt: createdAt(),
});

/** Public profile mirror of auth.users so teammates can see names (kept in sync by trigger). */
export const profiles = pgTable('profiles', {
  userId: uuid('user_id').primaryKey(),
  email: text('email').notNull(),
  fullName: text('full_name'),
  avatarUrl: text('avatar_url'),
  userType: text('user_type'),
  deletionRequestedAt: ts('deletion_requested_at'),
  deletionDueAt: ts('deletion_due_at'),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  'memberships',
  {
    orgId: orgId(),
    userId: uuid('user_id').notNull(),
    orgRole: orgRoleEnum('org_role').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] }), index('memberships_user_idx').on(t.userId)],
);

export const invites = pgTable(
  'invites',
  {
    id: id(),
    orgId: orgId(),
    email: text('email').notNull(),
    orgRole: orgRoleEnum('org_role').notNull(),
    workspaceIds: uuid('workspace_ids').array().notNull().default(sql`'{}'::uuid[]`),
    tokenHash: text('token_hash').notNull().unique(),
    invitedBy: uuid('invited_by'),
    expiresAt: ts('expires_at').notNull(),
    acceptedAt: ts('accepted_at'),
    createdAt: createdAt(),
  },
  (t) => [index('invites_org_idx').on(t.orgId)],
);

export const workspaces = pgTable(
  'workspaces',
  {
    id: id(),
    orgId: orgId(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    timezone: text('timezone').notNull().default('Asia/Kolkata'),
    primaryLanguage: text('primary_language').notNull().default('en'),
    logoPath: text('logo_path'),
    brandColor: text('brand_color'),
    requireApproval: boolean('require_approval').notNull().default(false),
    autoApproveHours: integer('auto_approve_hours'),
    /** Set when the org drops below its workspace limit (e.g. halted payment): read-only. */
    suspendedAt: ts('suspended_at'),
    /** Client portal (read-only calendar, approvals, reports) for this workspace. */
    portalEnabled: boolean('portal_enabled').notNull().default(false),
    /** Agency plan: portal on the client's own domain via CNAME (TLS by the edge). */
    customDomain: text('custom_domain'),
    customDomainVerifiedAt: ts('custom_domain_verified_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('workspaces_org_slug_uq').on(t.orgId, t.slug)],
);

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: workspaceId(),
    userId: uuid('user_id').notNull(),
    role: workspaceRoleEnum('role').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index('workspace_members_user_idx').on(t.userId),
  ],
);

export const reviewers = pgTable('reviewers', {
  id: id(),
  orgId: orgId(),
  workspaceId: workspaceId(),
  name: text('name').notNull(),
  email: text('email'),
  whatsappE164: text('whatsapp_e164'),
  whatsappConsentAt: ts('whatsapp_consent_at'),
  /** STOP received: never message this number again until fresh consent is recorded. */
  whatsappOptOutAt: ts('whatsapp_opt_out_at'),
  /** Last message from the reviewer (opens WhatsApp's 24-hour free-form window). */
  whatsappLastInboundAt: ts('whatsapp_last_inbound_at'),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------- channels & content
export const channels = pgTable(
  'channels',
  {
    id: id(),
    orgId: orgId(),
    workspaceId: workspaceId(),
    platform: text('platform').notNull(),
    externalId: text('external_id').notNull(),
    displayName: text('display_name').notNull(),
    avatarUrl: text('avatar_url'),
    tokenSecretId: uuid('token_secret_id'),
    tokenExpiresAt: ts('token_expires_at'),
    scopes: text('scopes').array().notNull().default(sql`'{}'::text[]`),
    status: channelStatusEnum('status').notNull().default('connected'),
    lastCheckedAt: ts('last_checked_at'),
    /** Non-secret platform data: Mastodon instance + max chars, Telegram chat id, own-key flag. */
    meta: jsonb('meta').notNull().default(sql`'{}'::jsonb`),
    lastError: text('last_error'),
    refreshFailures: integer('refresh_failures').notNull().default(0),
    expiringAlertSentAt: ts('expiring_alert_sent_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('channels_token_expires_idx').on(t.tokenExpiresAt),
    uniqueIndex('channels_ws_platform_ext_uq').on(t.workspaceId, t.platform, t.externalId),
  ],
);

export const brandVoices = pgTable('brand_voices', {
  id: id(),
  workspaceId: workspaceId().unique(),
  orgId: orgId(),
  tone: text('tone'),
  emojiLevel: smallint('emoji_level').notNull().default(1),
  hashtagStyle: text('hashtag_style'),
  avoidWords: text('avoid_words').array().notNull().default(sql`'{}'::text[]`),
  ctaStyle: text('cta_style'),
  summary: text('summary'),
  samples: jsonb('samples').notNull().default(sql`'[]'::jsonb`),
  version: integer('version').notNull().default(1),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const mediaAssets = pgTable('media_assets', {
  id: id(),
  orgId: orgId(),
  workspaceId: workspaceId(),
  r2Key: text('r2_key').notNull().unique(),
  mime: text('mime').notNull(),
  bytes: bigint('bytes', { mode: 'number' }).notNull(),
  width: integer('width'),
  height: integer('height'),
  durationMs: integer('duration_ms'),
  sha256: text('sha256'),
  scanStatus: scanStatusEnum('scan_status').notNull().default('pending'),
  originalName: text('original_name'),
  uploadedBy: uuid('uploaded_by'),
  /** Set when the client confirms the PUT; the worker then scans it. */
  uploadedAt: ts('uploaded_at'),
  rejectReason: text('reject_reason'),
  createdAt: createdAt(),
});

export const posts = pgTable(
  'posts',
  {
    id: id(),
    orgId: orgId(),
    workspaceId: workspaceId(),
    authorId: uuid('author_id'),
    baseText: text('base_text').notNull().default(''),
    status: postStatusEnum('status').notNull().default('draft'),
    scheduledAt: ts('scheduled_at'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    evergreenEveryDays: integer('evergreen_every_days'),
    evergreenSourceId: uuid('evergreen_source_id'),
    utm: jsonb('utm'),
    /** Billing period (YYYY-MM-01) this post was counted in for the Free plan's 30-post limit. */
    quotaPeriod: date('quota_period'),
    /** Set when the post's current version is approved (client, or the auto-approve timer). */
    approvedAt: ts('approved_at'),
    approvedVersion: integer('approved_version'),
    /** Auto-approve deadline while waiting on a client (workspace auto_approve_hours). */
    approvalDueAt: ts('approval_due_at'),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index('posts_ws_scheduled_idx').on(t.workspaceId, t.scheduledAt)],
);

export const postVersions = pgTable('post_versions', {
  id: id(),
  postId: uuid('post_id')
    .notNull()
    .references(() => posts.id, { onDelete: 'cascade' }),
  orgId: orgId(),
  version: integer('version').notNull(),
  snapshot: jsonb('snapshot').notNull(),
  authorId: uuid('author_id'),
  createdAt: createdAt(),
});

export const postTargets = pgTable(
  'post_targets',
  {
    id: id(),
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    orgId: orgId(),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    text: text('text').notNull().default(''),
    mediaIds: uuid('media_ids').array().notNull().default(sql`'{}'::uuid[]`),
    firstComment: text('first_comment'),
    thread: jsonb('thread'),
    status: postStatusEnum('status').notNull().default('draft'),
    /** Denormalised from posts.scheduled_at so the worker can index (status, scheduled_at). */
    scheduledAt: ts('scheduled_at'),
    attempts: integer('attempts').notNull().default(0),
    /** When the next retry is due (backoff 1, 2, 5, 10, 15 min). */
    nextAttemptAt: ts('next_attempt_at'),
    /** Set when a worker claims the target; a stale value means a crash mid-publish. */
    publishStartedAt: ts('publish_started_at'),
    /** Set when the dispatcher hands the target to pg-boss; cleared on reschedule/retry. */
    queuedAt: ts('queued_at'),
    preflightAt: ts('preflight_at'),
    metricsCheckedAt: ts('metrics_checked_at'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    externalPostId: text('external_post_id'),
    externalUrl: text('external_url'),
    lastErrorCode: text('last_error_code'),
    lastErrorMessage: text('last_error_message'),
    publishedAt: ts('published_at'),
  },
  (t) => [
    index('post_targets_status_scheduled_idx').on(t.status, t.scheduledAt),
    index('post_targets_next_attempt_idx').on(t.status, t.nextAttemptAt),
  ],
);

/** An org's own X developer app (posts bypass SenDiz X credits). Secret lives in Vault. */
export const orgApiKeys = pgTable(
  'org_api_keys',
  {
    orgId: orgId(),
    provider: text('provider').notNull(),
    clientId: text('client_id').notNull(),
    secretId: uuid('secret_id').notNull(),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.provider] })],
);

/** OAuth app registrations per Mastodon instance (global, service-role only). */
export const mastodonApps = pgTable('mastodon_apps', {
  instance: text('instance').primaryKey(),
  clientId: text('client_id').notNull(),
  secretId: uuid('secret_id').notNull(),
  maxChars: integer('max_chars').notNull().default(500),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------- approvals & collaboration
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: id(),
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    orgId: orgId(),
    workspaceId: workspaceId(),
    reviewerId: uuid('reviewer_id').references(() => reviewers.id, { onDelete: 'set null' }),
    channel: approvalChannelEnum('channel').notNull(),
    tokenHash: text('token_hash').notNull(),
    passwordHash: text('password_hash'),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    status: approvalStatusEnum('status').notNull().default('pending'),
    respondedAt: ts('responded_at'),
    ipHash: text('ip_hash'),
    remindedAt: ts('reminded_at'),
    sentBy: uuid('sent_by'),
    note: text('note'),
    /** AES-GCM copy of the token so the 24-hour reminder can repeat the link. Lookups use token_hash only. */
    tokenEnc: text('token_enc'),
    passwordFailures: integer('password_failures').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('approval_requests_token_hash_uq').on(t.tokenHash)],
);

/** Posts covered by one approval request (one for a single link, many for bulk approve). */
export const approvalItems = pgTable(
  'approval_items',
  {
    requestId: uuid('request_id')
      .notNull()
      .references(() => approvalRequests.id, { onDelete: 'cascade' }),
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    orgId: orgId(),
    /** The post version the reviewer was shown; an edit after sending voids the approval. */
    version: integer('version').notNull(),
    decision: approvalStatusEnum('decision').notNull().default('pending'),
    respondedAt: ts('responded_at'),
  },
  (t) => [primaryKey({ columns: [t.requestId, t.postId] })],
);

export const comments = pgTable('comments', {
  id: id(),
  orgId: orgId(),
  postId: uuid('post_id')
    .notNull()
    .references(() => posts.id, { onDelete: 'cascade' }),
  authorUserId: uuid('author_user_id'),
  authorReviewerId: uuid('author_reviewer_id').references(() => reviewers.id, {
    onDelete: 'set null',
  }),
  body: text('body').notNull(),
  source: commentSourceEnum('source').notNull(),
  createdAt: createdAt(),
});

export const timeSlots = pgTable('time_slots', {
  id: id(),
  orgId: orgId(),
  workspaceId: workspaceId(),
  weekday: smallint('weekday').notNull(),
  localTime: time('local_time').notNull(),
});

export const postMetrics = pgTable('post_metrics', {
  id: id(),
  postTargetId: uuid('post_target_id')
    .notNull()
    .references(() => postTargets.id, { onDelete: 'cascade' }),
  orgId: orgId(),
  capturedAt: ts('captured_at').notNull().defaultNow(),
  impressions: bigint('impressions', { mode: 'number' }),
  views: bigint('views', { mode: 'number' }),
  likes: bigint('likes', { mode: 'number' }),
  comments: bigint('comments', { mode: 'number' }),
  shares: bigint('shares', { mode: 'number' }),
  clicks: bigint('clicks', { mode: 'number' }),
});

export const reports = pgTable('reports', {
  id: id(),
  orgId: orgId(),
  workspaceId: workspaceId(),
  periodStart: date('period_start').notNull(),
  periodEnd: date('period_end').notNull(),
  pdfPath: text('pdf_path'),
  whiteLabel: boolean('white_label').notNull().default(false),
  language: text('language').notNull().default('en'),
  sentAt: ts('sent_at'),
  createdAt: createdAt(),
});

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    orgId: orgId(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull().default(sql`'{}'::jsonb`),
    channel: notificationChannelEnum('channel').notNull(),
    sentAt: ts('sent_at'),
    readAt: ts('read_at'),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.readAt)],
);

/** Global reference data (not tenant-scoped); readable by every signed-in user. */
export const festivalEvents = pgTable('festival_events', {
  id: id(),
  region: text('region').notNull(),
  name: text('name').notNull(),
  date: date('date').notNull(),
  languages: text('languages').array().notNull().default(sql`'{}'::text[]`),
  suggestion: text('suggestion'),
});

// ---------------------------------------------------------------- billing & metering
export const subscriptions = pgTable('subscriptions', {
  id: id(),
  orgId: orgId(),
  provider: billingProviderEnum('provider').notNull(),
  providerSubscriptionId: text('provider_subscription_id').notNull().unique(),
  plan: planEnum('plan').notNull(),
  interval: billingIntervalEnum('interval').notNull(),
  status: text('status').notNull(),
  currentPeriodEnd: ts('current_period_end'),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  extraWorkspacePacks: integer('extra_workspace_packs').notNull().default(0),
  /** 'plan' for the main subscription, 'workspaces5' for an extra-workspace pack. */
  kind: text('kind').notNull().default('plan'),
  providerCustomerId: text('provider_customer_id'),
  currentPeriodStart: ts('current_period_start'),
  /** Downgrade waiting for the period end. */
  scheduledPlan: planEnum('scheduled_plan'),
  pastDueSince: ts('past_due_since'),
  /** Dunning emails sent: 0 none, 1 day 0, 2 day 3, 3 day 7. */
  dunningStage: integer('dunning_stage').notNull().default(0),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  createdAt: createdAt(),
});

export const creditBalances = pgTable(
  'credit_balances',
  {
    orgId: orgId(),
    periodStart: date('period_start').notNull(),
    aiCreditsIncluded: integer('ai_credits_included').notNull().default(0),
    aiCreditsUsed: integer('ai_credits_used').notNull().default(0),
    aiCreditsPurchased: integer('ai_credits_purchased').notNull().default(0),
    xCreditsIncluded: integer('x_credits_included').notNull().default(0),
    xCreditsUsed: integer('x_credits_used').notNull().default(0),
    xCreditsPurchased: integer('x_credits_purchased').notNull().default(0),
    waMessagesIncluded: integer('wa_messages_included').notNull().default(0),
    waMessagesUsed: integer('wa_messages_used').notNull().default(0),
    waMessagesPurchased: integer('wa_messages_purchased').notNull().default(0),
    scheduledPostsUsed: integer('scheduled_posts_used').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.periodStart] })],
);

/** Kept after the org is deleted (tax law), so the org link becomes NULL instead of cascading. */
const retainedOrgId = () => uuid('org_id').references(() => organizations.id, { onDelete: 'set null' });

export const invoices = pgTable('invoices', {
  id: id(),
  orgId: retainedOrgId(),
  provider: billingProviderEnum('provider').notNull(),
  number: text('number').notNull().unique(),
  providerPaymentId: text('provider_payment_id'),
  currency: currencyEnum('currency').notNull(),
  taxableMinor: bigint('taxable_minor', { mode: 'number' }).notNull(),
  cgstMinor: bigint('cgst_minor', { mode: 'number' }).notNull().default(0),
  sgstMinor: bigint('sgst_minor', { mode: 'number' }).notNull().default(0),
  igstMinor: bigint('igst_minor', { mode: 'number' }).notNull().default(0),
  totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
  placeOfSupplyState: char('place_of_supply_state', { length: 2 }),
  buyerGstin: varchar15('buyer_gstin'),
  isExport: boolean('is_export').notNull().default(false),
  /** Snapshot of what was sold and to whom, as printed. */
  title: text('title').notNull().default('Invoice'),
  description: text('description').notNull().default(''),
  buyerName: text('buyer_name').notNull().default(''),
  buyerAddress: text('buyer_address'),
  notes: text('notes').array().notNull().default(sql`'{}'::text[]`),
  pdfPath: text('pdf_path'),
  issuedAt: ts('issued_at').notNull().defaultNow(),
});

export const creditNotes = pgTable('credit_notes', {
  id: id(),
  invoiceId: uuid('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'restrict' }),
  orgId: retainedOrgId(),
  number: text('number').notNull().unique(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  reason: text('reason').notNull(),
  pdfPath: text('pdf_path'),
  issuedAt: ts('issued_at').notNull().defaultNow(),
});

export const usageEvents = pgTable(
  'usage_events',
  {
    id: id(),
    orgId: orgId(),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'set null' }),
    kind: usageKindEnum('kind').notNull(),
    quantity: integer('quantity').notNull(),
    costMicrosUsd: bigint('cost_micros_usd', { mode: 'number' }).notNull().default(0),
    refId: uuid('ref_id'),
    /** AI calls: which task and model, and the tokens used (spec B6: record tokens and cost). */
    task: text('task'),
    model: text('model'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: createdAt(),
  },
  (t) => [index('usage_events_org_created_idx').on(t.orgId, t.createdAt)],
);

/** Gapless document counters per financial year (invoices, credit notes). Server-only. */
export const docCounters = pgTable(
  'doc_counters',
  {
    kind: text('kind').notNull(),
    fy: text('fy').notNull(),
    last: integer('last').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.kind, t.fy] })],
);

/** Purchased credit packs (spec B7): expire 12 months after purchase. */
export const creditPacks = pgTable('credit_packs', {
  id: id(),
  orgId: orgId(),
  pack: text('pack').notNull(),
  kind: usageKindEnum('kind').notNull(),
  quantity: integer('quantity').notNull(),
  provider: billingProviderEnum('provider').notNull(),
  providerPaymentId: text('provider_payment_id').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  createdAt: createdAt(),
});

/**
 * Every checkout the server creates, with the exact amount it asked for. Webhooks grant only
 * when the provider's amount matches (spec: a tampered client price or plan is ignored).
 */
export const checkoutIntents = pgTable('checkout_intents', {
  id: id(),
  orgId: orgId(),
  provider: billingProviderEnum('provider').notNull(),
  /** Razorpay subscription/order id or Paddle transaction id. */
  externalId: text('external_id').notNull().unique(),
  kind: text('kind').notNull(),
  plan: planEnum('plan'),
  interval: billingIntervalEnum('interval'),
  pack: text('pack'),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  currency: currencyEnum('currency').notNull(),
  createdBy: uuid('created_by'),
  completedAt: ts('completed_at'),
  createdAt: createdAt(),
});

/** Provider-side plan/price ids created on demand (e.g. Razorpay plan per plan+interval+amount). */
export const providerPrices = pgTable(
  'provider_prices',
  {
    provider: billingProviderEnum('provider').notNull(),
    key: text('key').notNull(),
    externalId: text('external_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.key] })],
);

/** 24-hour AI result cache (spec B6). Service-role only; keyed per workspace. */
export const aiCache = pgTable(
  'ai_cache',
  {
    key: text('key').primaryKey(),
    orgId: orgId(),
    workspaceId: workspaceId(),
    task: text('task').notNull(),
    result: jsonb('result').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('ai_cache_created_idx').on(t.createdAt)],
);

/** Provider webhooks; service-role only (no tenant policies). */
export const webhookEvents = pgTable('webhook_events', {
  id: id(),
  provider: webhookProviderEnum('provider').notNull(),
  eventId: text('event_id').notNull().unique(),
  payload: jsonb('payload').notNull(),
  receivedAt: ts('received_at').notNull().defaultNow(),
  processedAt: ts('processed_at'),
  error: text('error'),
});

/** Append-only (UPDATE/DELETE blocked by trigger). Retained 1 year. */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    // No FK: the log is append-only and must outlive the org it describes.
    orgId: uuid('org_id'),
    actorUserId: uuid('actor_user_id'),
    actorReviewerId: uuid('actor_reviewer_id'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    meta: jsonb('meta').notNull().default(sql`'{}'::jsonb`),
    ipHash: text('ip_hash'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_logs_org_created_idx').on(t.orgId, t.createdAt)],
);

function varchar15(name: string) {
  return char(name, { length: 15 });
}

// ---------------------------------------------------------------- Phase 5: messaging, portal, admin
export const waMessages = pgTable('wa_messages', {
  id: id(),
  orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
  reviewerId: uuid('reviewer_id').references(() => reviewers.id, { onDelete: 'set null' }),
  userId: uuid('user_id'),
  approvalRequestId: uuid('approval_request_id').references(() => approvalRequests.id, { onDelete: 'set null' }),
  direction: text('direction').$type<'in' | 'out'>().notNull(),
  waMessageId: text('wa_message_id').unique(),
  waPhone: text('wa_phone').notNull(),
  kind: text('kind').notNull(),
  status: text('status'),
  createdAt: createdAt(),
});

export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    userId: uuid('user_id').notNull(),
    orgId: orgId(),
    kind: text('kind').notNull(),
    channels: notificationChannelEnum('channels').array().notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.orgId, t.kind] })],
);

export const userContacts = pgTable('user_contacts', {
  userId: uuid('user_id').primaryKey(),
  telegramChatId: text('telegram_chat_id'),
  telegramLinkTokenHash: text('telegram_link_token_hash'),
  telegramLinkExpiresAt: ts('telegram_link_expires_at'),
  whatsappE164: text('whatsapp_e164'),
  whatsappConsentAt: ts('whatsapp_consent_at'),
  whatsappOptOutAt: ts('whatsapp_opt_out_at'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const portalAccess = pgTable('portal_access', {
  id: id(),
  orgId: orgId(),
  workspaceId: workspaceId(),
  reviewerId: uuid('reviewer_id').references(() => reviewers.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  passwordHash: text('password_hash'),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  lastUsedAt: ts('last_used_at'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
});

export const featureFlags = pgTable('feature_flags', {
  key: text('key').notNull(),
  orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const platformAdmins = pgTable('platform_admins', {
  userId: uuid('user_id').primaryKey(),
  createdAt: createdAt(),
});

export const impersonationSessions = pgTable('impersonation_sessions', {
  id: id(),
  adminUserId: uuid('admin_user_id').notNull(),
  orgId: orgId(),
  reason: text('reason').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  startedAt: ts('started_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
  endedAt: ts('ended_at'),
});

export const lifecycleEmails = pgTable(
  'lifecycle_emails',
  {
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    sentAt: ts('sent_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] })],
);

// ---------------------------------------------------------------- Phase 6: privacy
/** Append-only consent log (DPDP/GDPR). subject_id is nulled on erasure; subject_hash stays as proof. */
export const consentEvents = pgTable(
  'consent_events',
  {
    id: id(),
    subjectType: text('subject_type').$type<'user' | 'reviewer'>().notNull(),
    subjectId: uuid('subject_id'),
    subjectHash: text('subject_hash').notNull(),
    orgId: uuid('org_id'),
    purpose: text('purpose').notNull(),
    version: text('version').notNull(),
    granted: boolean('granted').notNull(),
    source: text('source').notNull(),
    ipHash: text('ip_hash'),
    createdAt: createdAt(),
  },
  (t) => [index('consent_events_subject_idx').on(t.subjectId, t.createdAt)],
);

/** Meta data-deletion callbacks; service role only. */
export const metaDeletionRequests = pgTable('meta_deletion_requests', {
  id: id(),
  confirmationCode: text('confirmation_code').notNull().unique(),
  app: text('app').$type<'meta' | 'threads'>().notNull(),
  metaUserHash: text('meta_user_hash').notNull(),
  status: text('status').$type<'received' | 'completed'>().notNull().default('received'),
  channelsRemoved: integer('channels_removed').notNull().default(0),
  createdAt: createdAt(),
  completedAt: ts('completed_at'),
});

/** Security alerts raised by the worker (spec B9); one row per kind + key + time window. */
export const securityAlerts = pgTable(
  'security_alerts',
  {
    id: id(),
    kind: text('kind').notNull(),
    severity: text('severity').$type<'info' | 'warning' | 'critical'>().notNull(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    summary: text('summary').notNull(),
    details: jsonb('details').notNull().default(sql`'{}'::jsonb`),
    orgId: uuid('org_id'),
    createdAt: createdAt(),
    acknowledgedAt: ts('acknowledged_at'),
    acknowledgedBy: uuid('acknowledged_by'),
  },
  (t) => [index('security_alerts_created_idx').on(t.createdAt)],
);
