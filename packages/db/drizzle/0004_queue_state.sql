ALTER TYPE "public"."scan_status" ADD VALUE 'rejected';--> statement-breakpoint
ALTER TABLE "post_targets" ADD COLUMN "queued_at" timestamp with time zone;