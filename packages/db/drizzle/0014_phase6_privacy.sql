-- Phase 6: privacy (DPDP Act 2023 / Rules 2025, GDPR) and Meta data deletion.

-- Deletion requests: purged 30 days after the request unless cancelled.
ALTER TABLE public.organizations ADD COLUMN deletion_requested_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE public.organizations ADD COLUMN deletion_due_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE public.organizations ADD COLUMN deletion_requested_by uuid;
--> statement-breakpoint
CREATE INDEX organizations_deletion_due_idx ON public.organizations (deletion_due_at) WHERE deletion_due_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.profiles ADD COLUMN deletion_requested_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE public.profiles ADD COLUMN deletion_due_at timestamp with time zone;
--> statement-breakpoint

-- Tax law requires invoices and credit notes to outlive the organization: keep them, detached.
ALTER TABLE public.invoices DROP CONSTRAINT invoices_org_id_organizations_id_fk;
--> statement-breakpoint
ALTER TABLE public.invoices ALTER COLUMN org_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE public.invoices ADD CONSTRAINT invoices_org_id_organizations_id_fk FOREIGN KEY (org_id) REFERENCES public.organizations(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE public.credit_notes DROP CONSTRAINT credit_notes_org_id_organizations_id_fk;
--> statement-breakpoint
ALTER TABLE public.credit_notes ALTER COLUMN org_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE public.credit_notes ADD CONSTRAINT credit_notes_org_id_organizations_id_fk FOREIGN KEY (org_id) REFERENCES public.organizations(id) ON DELETE SET NULL;
--> statement-breakpoint

-- Consent log: every grant and withdrawal, append-only. No FKs so the proof outlives the subject;
-- on erasure the subject id is replaced by a one-way hash (the only UPDATE allowed).
CREATE TABLE public.consent_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  subject_type text NOT NULL CHECK (subject_type IN ('user', 'reviewer')),
  subject_id uuid,
  subject_hash text NOT NULL,
  org_id uuid,
  purpose text NOT NULL,
  version text NOT NULL,
  granted boolean NOT NULL,
  source text NOT NULL,
  ip_hash text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX consent_events_subject_idx ON public.consent_events (subject_id, created_at);
--> statement-breakpoint
CREATE FUNCTION app.consent_events_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'consent_events is append-only' USING ERRCODE = '42501';
  END IF;
  -- Only anonymisation: subject_id may become NULL; nothing else may change.
  IF NEW.subject_id IS NOT NULL
     OR (to_jsonb(NEW) - 'subject_id') IS DISTINCT FROM (to_jsonb(OLD) - 'subject_id') THEN
    RAISE EXCEPTION 'consent_events rows can only be anonymised' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER consent_events_guard
  BEFORE UPDATE OR DELETE ON public.consent_events
  FOR EACH ROW EXECUTE FUNCTION app.consent_events_guard();
--> statement-breakpoint
ALTER TABLE public.consent_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.consent_events FROM anon, authenticated;
--> statement-breakpoint
GRANT SELECT ON public.consent_events TO authenticated;
--> statement-breakpoint
CREATE POLICY consent_events_own ON public.consent_events FOR SELECT TO authenticated
  USING (subject_type = 'user' AND subject_id = auth.uid());
--> statement-breakpoint

-- Meta data-deletion callbacks (service role only).
CREATE TABLE public.meta_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  confirmation_code text NOT NULL UNIQUE,
  app text NOT NULL CHECK (app IN ('meta', 'threads')),
  meta_user_hash text NOT NULL,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'completed')),
  channels_removed integer NOT NULL DEFAULT 0,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  completed_at timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE public.meta_deletion_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.meta_deletion_requests FROM anon, authenticated;
--> statement-breakpoint

-- Deleting an organization goes through the 30-day request + purge (vault tokens and R2 files
-- are removed there). New columns above are not in the column-level UPDATE grants, so tenants
-- cannot change them either.
REVOKE DELETE ON public.organizations FROM authenticated;
--> statement-breakpoint

-- Security alerts (spec B9 "Detect and respond"); service role only, shown on /admin/security.
CREATE TABLE public.security_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  kind text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  dedupe_key text NOT NULL UNIQUE,
  summary text NOT NULL,
  details jsonb DEFAULT '{}'::jsonb NOT NULL,
  org_id uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  acknowledged_at timestamp with time zone,
  acknowledged_by uuid
);
--> statement-breakpoint
CREATE INDEX security_alerts_created_idx ON public.security_alerts (created_at DESC);
--> statement-breakpoint
ALTER TABLE public.security_alerts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.security_alerts FROM anon, authenticated;
