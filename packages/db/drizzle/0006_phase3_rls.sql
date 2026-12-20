-- Phase 3: AI result cache is server-only; metering columns are written by the server only.
ALTER TABLE public.ai_cache ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.ai_cache FROM anon, authenticated;
--> statement-breakpoint
GRANT ALL ON public.ai_cache TO service_role;
--> statement-breakpoint
-- posts.quota_period is set by schedulePost() on the server: no client column grant exists for it
-- (0003 grants INSERT/UPDATE on named columns only). Brand voice is written through server
-- actions; clients keep SELECT under the workspace policy but may not bump the version or summary.
REVOKE INSERT, UPDATE ON public.brand_voices FROM authenticated;
