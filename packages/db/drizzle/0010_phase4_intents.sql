CREATE TABLE "checkout_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"provider" "billing_provider" NOT NULL,
	"external_id" text NOT NULL,
	"kind" text NOT NULL,
	"plan" "plan",
	"interval" "billing_interval",
	"pack" text,
	"amount_minor" bigint NOT NULL,
	"currency" "currency" NOT NULL,
	"created_by" uuid,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkout_intents_external_id_unique" UNIQUE("external_id")
);
--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD CONSTRAINT "checkout_intents_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;