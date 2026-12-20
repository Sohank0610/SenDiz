-- Phase 5: approvals, WhatsApp, alert preferences, client portal, analytics reports, admin.
ALTER TABLE "posts" ADD COLUMN "approved_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "approved_version" integer;
--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "approval_due_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX "posts_approval_due_idx" ON "posts" ("approval_due_at") WHERE "approval_due_at" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD COLUMN "reminded_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD COLUMN "sent_by" uuid;
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD COLUMN "note" text;
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD COLUMN "token_enc" text;
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD COLUMN "password_failures" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE INDEX "approval_requests_pending_idx" ON "approval_requests" ("status", "created_at");
--> statement-breakpoint
CREATE TABLE "approval_items" (
	"request_id" uuid NOT NULL REFERENCES "public"."approval_requests"("id") ON DELETE cascade,
	"post_id" uuid NOT NULL REFERENCES "public"."posts"("id") ON DELETE cascade,
	"org_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade,
	"version" integer NOT NULL,
	"decision" "approval_status" DEFAULT 'pending' NOT NULL,
	"responded_at" timestamp with time zone,
	PRIMARY KEY ("request_id", "post_id")
);
--> statement-breakpoint
CREATE INDEX "approval_items_post_idx" ON "approval_items" ("post_id");
--> statement-breakpoint
ALTER TABLE "reviewers" ADD COLUMN "whatsapp_opt_out_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "reviewers" ADD COLUMN "whatsapp_last_inbound_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX "reviewers_whatsapp_idx" ON "reviewers" ("whatsapp_e164");
--> statement-breakpoint
CREATE TABLE "wa_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid REFERENCES "public"."organizations"("id") ON DELETE cascade,
	"reviewer_id" uuid REFERENCES "public"."reviewers"("id") ON DELETE set null,
	"user_id" uuid,
	"approval_request_id" uuid REFERENCES "public"."approval_requests"("id") ON DELETE set null,
	"direction" text NOT NULL,
	"wa_message_id" text,
	"wa_phone" text NOT NULL,
	"kind" text NOT NULL,
	"status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wa_messages_wa_message_id_unique" UNIQUE("wa_message_id")
);
--> statement-breakpoint
CREATE INDEX "wa_messages_phone_idx" ON "wa_messages" ("wa_phone", "created_at");
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"channels" "notification_channel"[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("user_id", "org_id", "kind")
);
--> statement-breakpoint
CREATE TABLE "user_contacts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"telegram_chat_id" text,
	"telegram_link_token_hash" text,
	"telegram_link_expires_at" timestamp with time zone,
	"whatsapp_e164" text,
	"whatsapp_consent_at" timestamp with time zone,
	"whatsapp_opt_out_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "portal_enabled" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "custom_domain" text;
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "custom_domain_verified_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_custom_domain_uq" ON "workspaces" (lower("custom_domain")) WHERE "custom_domain" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE "portal_access" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade,
	"workspace_id" uuid NOT NULL REFERENCES "public"."workspaces"("id") ON DELETE cascade,
	"reviewer_id" uuid REFERENCES "public"."reviewers"("id") ON DELETE cascade,
	"label" text NOT NULL,
	"token_hash" text NOT NULL,
	"password_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portal_access_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE INDEX "post_metrics_target_idx" ON "post_metrics" ("post_target_id", "captured_at");
--> statement-breakpoint
ALTER TABLE "post_targets" ADD COLUMN "metrics_checked_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "language" text DEFAULT 'en' NOT NULL;
--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "reports_ws_period_uq" ON "reports" ("workspace_id", "period_start");
--> statement-breakpoint
CREATE TABLE "feature_flags" (
	"key" text NOT NULL,
	"org_id" uuid REFERENCES "public"."organizations"("id") ON DELETE cascade,
	"enabled" boolean NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "feature_flags_key_org_uq" ON "feature_flags" ("key", "org_id") NULLS NOT DISTINCT;
--> statement-breakpoint
CREATE TABLE "platform_admins" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "impersonation_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade,
	"reason" text NOT NULL,
	"token_hash" text NOT NULL UNIQUE,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "lifecycle_emails" (
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"org_id" uuid REFERENCES "public"."organizations"("id") ON DELETE cascade,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("user_id", "kind")
);
