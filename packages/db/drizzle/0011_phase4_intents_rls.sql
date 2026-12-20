ALTER TABLE public.checkout_intents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.checkout_intents FROM anon, authenticated;
--> statement-breakpoint
GRANT ALL ON public.checkout_intents TO service_role;
