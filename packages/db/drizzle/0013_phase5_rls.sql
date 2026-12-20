-- Phase 5 RLS. Approval tokens, consent and opt-outs are set only by the server (service role).

-- Approval requests are created server-side (token generated and hashed there). Clients could
-- otherwise choose their own token hash or expiry.
DROP POLICY IF EXISTS approvals_insert ON public.approval_requests;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON public.approval_requests FROM authenticated;
--> statement-breakpoint
-- Reviewer consent and STOP opt-outs must never be editable from the browser.
REVOKE INSERT, UPDATE ON public.reviewers FROM authenticated;
--> statement-breakpoint
ALTER TABLE public.approval_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.approval_items FROM anon, authenticated;
--> statement-breakpoint
GRANT SELECT ON public.approval_items TO authenticated;
--> statement-breakpoint
CREATE POLICY approval_items_select ON public.approval_items FOR SELECT TO authenticated
  USING (app.can_access_workspace(app.post_workspace(post_id)));
--> statement-breakpoint
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.notification_preferences FROM anon, authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_preferences TO authenticated;
--> statement-breakpoint
CREATE POLICY notif_prefs_own ON public.notification_preferences FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid() AND app.is_org_member(org_id));
--> statement-breakpoint
ALTER TABLE public.user_contacts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.user_contacts FROM anon, authenticated;
--> statement-breakpoint
GRANT SELECT ON public.user_contacts TO authenticated;
--> statement-breakpoint
CREATE POLICY user_contacts_own ON public.user_contacts FOR SELECT TO authenticated
  USING (user_id = auth.uid());
--> statement-breakpoint
ALTER TABLE public.portal_access ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.portal_access FROM anon, authenticated;
--> statement-breakpoint
GRANT SELECT (id, org_id, workspace_id, reviewer_id, label, expires_at, revoked_at, last_used_at, created_at)
  ON public.portal_access TO authenticated;
--> statement-breakpoint
CREATE POLICY portal_access_select ON public.portal_access FOR SELECT TO authenticated
  USING (app.can_manage_workspace(workspace_id));
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_messages', 'feature_flags', 'platform_admins', 'impersonation_sessions', 'lifecycle_emails'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT ALL ON public.approval_items, public.notification_preferences, public.user_contacts, public.portal_access TO service_role;
