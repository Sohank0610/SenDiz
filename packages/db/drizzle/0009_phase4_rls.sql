-- Phase 4: billing tables. Entitlements change only in webhook handlers (service role).
ALTER TABLE public.doc_counters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.provider_prices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.credit_packs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.doc_counters, public.provider_prices, public.credit_packs FROM anon, authenticated;
--> statement-breakpoint
GRANT ALL ON public.doc_counters, public.provider_prices, public.credit_packs TO service_role;
--> statement-breakpoint
GRANT SELECT ON public.credit_packs TO authenticated;
--> statement-breakpoint
CREATE POLICY credit_packs_select ON public.credit_packs FOR SELECT TO authenticated
  USING (app.is_org_admin(org_id));
--> statement-breakpoint
-- 14-day Pro trial with no card (spec B7): every new organization starts with trial_ends_at.
CREATE OR REPLACE FUNCTION app.create_organization(p_name text, p_slug text, p_country text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  uid uuid := auth.uid();
  new_id uuid;
  c text := upper(p_country);
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501'; END IF;
  IF c !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'invalid country' USING ERRCODE = '22023'; END IF;
  IF length(trim(p_name)) NOT BETWEEN 2 AND 80 THEN
    RAISE EXCEPTION 'invalid name' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.organizations (name, slug, country, currency, billing_provider, plan, trial_ends_at)
  VALUES (
    trim(p_name), p_slug, c,
    CASE WHEN c = 'IN' THEN 'INR'::public.currency ELSE 'USD'::public.currency END,
    CASE WHEN c = 'IN' THEN 'razorpay'::public.billing_provider ELSE 'paddle'::public.billing_provider END,
    'free',
    now() + interval '14 days'
  ) RETURNING id INTO new_id;
  INSERT INTO public.memberships (org_id, user_id, org_role) VALUES (new_id, uid, 'owner');
  RETURN new_id;
END $$;
