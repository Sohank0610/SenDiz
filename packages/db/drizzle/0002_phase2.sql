CREATE TABLE "mastodon_apps" (
	"instance" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"secret_id" uuid NOT NULL,
	"max_chars" integer DEFAULT 500 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_api_keys" (
	"org_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"client_id" text NOT NULL,
	"secret_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_api_keys_org_id_provider_pk" PRIMARY KEY("org_id","provider")
);
--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "meta" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "refresh_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "expiring_alert_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "original_name" text;--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "uploaded_by" uuid;--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "uploaded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "reject_reason" text;--> statement-breakpoint
ALTER TABLE "post_targets" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "post_targets" ADD COLUMN "publish_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "post_targets" ADD COLUMN "preflight_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "evergreen_source_id" uuid;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "utm" jsonb;--> statement-breakpoint
ALTER TABLE "org_api_keys" ADD CONSTRAINT "org_api_keys_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "post_targets_next_attempt_idx" ON "post_targets" USING btree ("status","next_attempt_at");