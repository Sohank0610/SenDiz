CREATE TABLE "ai_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"task" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_voices" ADD COLUMN "summary" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "quota_period" date;--> statement-breakpoint
ALTER TABLE "usage_events" ADD COLUMN "task" text;--> statement-breakpoint
ALTER TABLE "usage_events" ADD COLUMN "model" text;--> statement-breakpoint
ALTER TABLE "usage_events" ADD COLUMN "input_tokens" integer;--> statement-breakpoint
ALTER TABLE "usage_events" ADD COLUMN "output_tokens" integer;--> statement-breakpoint
ALTER TABLE "ai_cache" ADD CONSTRAINT "ai_cache_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_cache" ADD CONSTRAINT "ai_cache_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_cache_created_idx" ON "ai_cache" USING btree ("created_at");