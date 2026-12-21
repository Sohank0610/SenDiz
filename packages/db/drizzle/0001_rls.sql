-- =====================================================================
-- SenDiz 0001: Row Level Security, tenancy helpers, grants, audit log.
-- Runs on Supabase and, via the shim below, on plain Postgres / PGlite.
-- Server code must never trust a client-sent org_id/workspace_id/role:
-- these policies are the last line of defence behind requireRole().
-- =====================================================================

-- ---------- 1. Supabase compatibility shim (no-ops on Supabase) -------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
END $$;
-- Only plain Postgres / PGlite needs these. On Supabase they exist and the auth schema is not
-- ours to write to, so every step checks first (CREATE ... IF NOT EXISTS still needs rights).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'auth') THEN
    CREATE SCHEMA auth;
  END IF;
  IF to_regclass('auth.users') IS NULL THEN
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY,
      email text,
      raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz DEFAULT now()
    );
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'auth' AND p.proname = 'uid'
  ) THEN
    EXECUTE $f$
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $b$
        SELECT nullif(coalesce(
          nullif(current_setting('request.jwt.claim.sub', true), ''),
          (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
        ), '')::uuid
      $b$
    $f$;
  END IF;
END $$;
-- On Supabase the auth schema belongs to supabase_auth_admin and these grants already exist.
DO $$
BEGIN
  GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
EXCEPTION WHEN insufficient_privilege THEN
  NULL;
END $$;
--> statement-breakpoint

-- ---------- 2. FKs to auth.users ---------------------------------------
ALTER TABLE public.profiles ADD CONSTRAINT profiles_user_fk
  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.memberships ADD CONSTRAINT memberships_user_fk
  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.workspace_members ADD CONSTRAINT workspace_members_user_fk
  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_user_fk
  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.workspaces ADD CONSTRAINT workspaces_timezone_chk
  CHECK (timezone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+\-]+)*$');
ALTER TABLE public.workspaces ADD CONSTRAINT workspaces_auto_approve_chk
  CHECK (auto_approve_hours IS NULL OR auto_approve_hours BETWEEN 6 AND 72);
ALTER TABLE public.invites ADD CONSTRAINT invites_no_owner_chk CHECK (org_role <> 'owner');
--> statement-breakpoint

-- ---------- 3. Tenancy helper functions (SECURITY DEFINER) -------------
CREATE SCHEMA IF NOT EXISTS app;
GRANT USAGE ON SCHEMA app TO authenticated, service_role;

CREATE FUNCTION app.org_role(p_org uuid) RETURNS public.org_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.org_role FROM public.memberships m
  WHERE m.org_id = p_org AND m.user_id = auth.uid()
$$;

CREATE FUNCTION app.is_org_member(p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.memberships m WHERE m.org_id = p_org AND m.user_id = auth.uid())
$$;

CREATE FUNCTION app.is_org_admin(p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.org_id = p_org AND m.user_id = auth.uid() AND m.org_role IN ('owner', 'admin')
  )
$$;

CREATE FUNCTION app.workspace_org(p_ws uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT w.org_id FROM public.workspaces w WHERE w.id = p_ws
$$;

-- Effective workspace role: org owners/admins act as managers of every workspace;
-- org members only get the role assigned in workspace_members (and must still be in the org).
CREATE FUNCTION app.workspace_role(p_ws uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN m.org_role IN ('owner', 'admin') THEN 'manager'
    ELSE (SELECT wm.role::text FROM public.workspace_members wm
          WHERE wm.workspace_id = w.id AND wm.user_id = auth.uid())
  END
  FROM public.workspaces w
  JOIN public.memberships m ON m.org_id = w.org_id AND m.user_id = auth.uid()
  WHERE w.id = p_ws
$$;

CREATE FUNCTION app.can_access_workspace(p_ws uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT app.workspace_role(p_ws) IS NOT NULL $$;

CREATE FUNCTION app.can_edit_workspace(p_ws uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT coalesce(app.workspace_role(p_ws) IN ('manager', 'editor'), false) $$;

CREATE FUNCTION app.can_manage_workspace(p_ws uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT coalesce(app.workspace_role(p_ws) = 'manager', false) $$;

-- Row belongs to the workspace's org (blocks org_id/workspace_id mismatch spoofing).
CREATE FUNCTION app.ws_in_org(p_ws uuid, p_org uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT app.workspace_org(p_ws) = p_org $$;

CREATE FUNCTION app.post_workspace(p_post uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.workspace_id FROM public.posts p WHERE p.id = p_post
$$;

CREATE FUNCTION app.post_org(p_post uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.org_id FROM public.posts p WHERE p.id = p_post
$$;

CREATE FUNCTION app.channel_workspace(p_channel uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.workspace_id FROM public.channels c WHERE c.id = p_channel
$$;

CREATE FUNCTION app.post_target_workspace(p_target uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.workspace_id FROM public.post_targets t JOIN public.posts p ON p.id = t.post_id
  WHERE t.id = p_target
$$;

CREATE FUNCTION app.shares_org_with(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships a JOIN public.memberships b ON a.org_id = b.org_id
    WHERE a.user_id = auth.uid() AND b.user_id = p_user
  )
$$;

CREATE FUNCTION app.user_in_org(p_user uuid, p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.memberships m WHERE m.org_id = p_org AND m.user_id = p_user)
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO authenticated, service_role;
--> statement-breakpoint

-- ---------- 4. Profiles kept in sync with auth.users -------------------
CREATE FUNCTION app.handle_auth_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.profiles (user_id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    coalesce(NEW.email, ''),
    NEW.raw_user_meta_data ->> 'full_name',
    NEW.raw_user_meta_data ->> 'avatar_url'
  )
  ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email;
  RETURN NEW;
END $$;
CREATE TRIGGER on_auth_user_upsert
  AFTER INSERT OR UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION app.handle_auth_user();
--> statement-breakpoint

-- ---------- 5. Membership integrity (owner protection) -----------------
CREATE FUNCTION app.guard_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  actor_role public.org_role;
  remaining int;
BEGIN
  IF actor IS NOT NULL THEN
    SELECT m.org_role INTO actor_role FROM public.memberships m
    WHERE m.org_id = OLD.org_id AND m.user_id = actor;
    -- Only an owner may touch an owner row or grant ownership.
    IF OLD.org_role = 'owner' AND actor_role IS DISTINCT FROM 'owner' THEN
      RAISE EXCEPTION 'only an owner can change an owner membership' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.org_role = 'owner' AND actor_role IS DISTINCT FROM 'owner' THEN
      RAISE EXCEPTION 'only an owner can grant ownership' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF OLD.org_role = 'owner' AND (TG_OP = 'DELETE' OR NEW.org_role <> 'owner') THEN
    SELECT count(*) INTO remaining FROM public.memberships m
    WHERE m.org_id = OLD.org_id AND m.org_role = 'owner' AND m.user_id <> OLD.user_id;
    IF remaining = 0 AND EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = OLD.org_id) THEN
      RAISE EXCEPTION 'an organization must keep at least one owner' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.org_id <> OLD.org_id OR NEW.user_id <> OLD.user_id) THEN
    RAISE EXCEPTION 'membership identity is immutable' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    -- Leaving the org removes all workspace access in it.
    DELETE FROM public.workspace_members wm
    USING public.workspaces w
    WHERE wm.workspace_id = w.id AND w.org_id = OLD.org_id AND wm.user_id = OLD.user_id;
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER memberships_guard
  BEFORE UPDATE OR DELETE ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION app.guard_membership();
--> statement-breakpoint

-- ---------- 6. Org creation & invite acceptance (atomic, definer) ------
-- Currency and billing provider are derived from country on the server, never from the client.
CREATE FUNCTION app.create_organization(p_name text, p_slug text, p_country text)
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
  INSERT INTO public.organizations (name, slug, country, currency, billing_provider, plan)
  VALUES (
    trim(p_name), p_slug, c,
    CASE WHEN c = 'IN' THEN 'INR'::public.currency ELSE 'USD'::public.currency END,
    CASE WHEN c = 'IN' THEN 'razorpay'::public.billing_provider ELSE 'paddle'::public.billing_provider END,
    'free'
  ) RETURNING id INTO new_id;
  INSERT INTO public.memberships (org_id, user_id, org_role) VALUES (new_id, uid, 'owner');
  RETURN new_id;
END $$;

CREATE FUNCTION app.accept_invite(p_token_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  uid uuid := auth.uid();
  inv public.invites%ROWTYPE;
  user_email text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501'; END IF;
  SELECT * INTO inv FROM public.invites WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR inv.accepted_at IS NOT NULL OR inv.expires_at < now() THEN
    RAISE EXCEPTION 'invite invalid or expired' USING ERRCODE = 'P0002';
  END IF;
  SELECT email INTO user_email FROM auth.users WHERE id = uid;
  IF lower(coalesce(user_email, '')) <> lower(inv.email) THEN
    RAISE EXCEPTION 'invite was sent to a different email' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.memberships (org_id, user_id, org_role)
  VALUES (inv.org_id, uid, inv.org_role)
  ON CONFLICT (org_id, user_id) DO NOTHING;
  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  SELECT w.id, uid, 'editor' FROM public.workspaces w
  WHERE w.id = ANY (inv.workspace_ids) AND w.org_id = inv.org_id
  ON CONFLICT DO NOTHING;
  UPDATE public.invites SET accepted_at = now() WHERE id = inv.id;
  RETURN inv.org_id;
END $$;
REVOKE ALL ON FUNCTION app.create_organization(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.accept_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_organization(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION app.accept_invite(text) TO authenticated;
--> statement-breakpoint

-- ---------- 7. Append-only audit log ------------------------------------
CREATE FUNCTION app.audit_logs_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.created_at < now() - interval '365 days' THEN
    RETURN OLD; -- retention purge only
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER audit_logs_no_update
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION app.audit_logs_append_only();
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON public.audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION app.audit_logs_append_only();
--> statement-breakpoint

-- ---------- 8. Grants (deny by default, then column-level allow) -------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
REVOKE SELECT ON public.webhook_events FROM authenticated;

-- organizations: plan/trial/currency/provider/country change only via billing webhooks (service role)
GRANT UPDATE (name, gstin, billing_state_code, billing_address) ON public.organizations TO authenticated;
GRANT DELETE ON public.organizations TO authenticated;
GRANT UPDATE (full_name, avatar_url, user_type) ON public.profiles TO authenticated;
GRANT UPDATE (org_role) ON public.memberships TO authenticated;
GRANT DELETE ON public.memberships TO authenticated;
GRANT INSERT, DELETE ON public.invites TO authenticated;
GRANT INSERT, DELETE ON public.workspaces TO authenticated;
GRANT UPDATE (name, slug, timezone, primary_language, logo_path, brand_color, require_approval, auto_approve_hours)
  ON public.workspaces TO authenticated;
GRANT INSERT, UPDATE (role), DELETE ON public.workspace_members TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.reviewers, public.brand_voices, public.media_assets,
  public.posts, public.post_versions, public.post_targets, public.comments, public.time_slots
  TO authenticated;
GRANT UPDATE (display_name, avatar_url, status) , DELETE ON public.channels TO authenticated;
GRANT INSERT ON public.approval_requests TO authenticated;
GRANT UPDATE (read_at) ON public.notifications TO authenticated;
-- No client writes: channels insert (OAuth callback, server), post_metrics, reports, festival_events,
-- subscriptions, credit_balances, invoices, credit_notes, usage_events, webhook_events, audit_logs.
--> statement-breakpoint

-- ---------- 9. Enable RLS on every table --------------------------------
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- ---------- 10. Policies -----------------------------------------------
-- organizations
CREATE POLICY org_select ON public.organizations FOR SELECT TO authenticated
  USING (app.is_org_member(id));
CREATE POLICY org_update ON public.organizations FOR UPDATE TO authenticated
  USING (app.is_org_admin(id)) WITH CHECK (app.is_org_admin(id));
CREATE POLICY org_delete ON public.organizations FOR DELETE TO authenticated
  USING (app.org_role(id) = 'owner');

-- profiles
CREATE POLICY profiles_select ON public.profiles FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR app.shares_org_with(user_id));
CREATE POLICY profiles_update ON public.profiles FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- memberships
CREATE POLICY memberships_select ON public.memberships FOR SELECT TO authenticated
  USING (app.is_org_member(org_id));
CREATE POLICY memberships_update ON public.memberships FOR UPDATE TO authenticated
  USING (app.is_org_admin(org_id)) WITH CHECK (app.is_org_admin(org_id));
CREATE POLICY memberships_delete ON public.memberships FOR DELETE TO authenticated
  USING (app.is_org_admin(org_id) OR user_id = auth.uid());

-- invites (admins only; tokens are stored hashed)
CREATE POLICY invites_select ON public.invites FOR SELECT TO authenticated
  USING (app.is_org_admin(org_id));
CREATE POLICY invites_insert ON public.invites FOR INSERT TO authenticated
  WITH CHECK (app.is_org_admin(org_id) AND invited_by = auth.uid()
    AND (org_role <> 'admin' OR app.org_role(org_id) = 'owner'));
CREATE POLICY invites_delete ON public.invites FOR DELETE TO authenticated
  USING (app.is_org_admin(org_id));

-- workspaces
CREATE POLICY workspaces_select ON public.workspaces FOR SELECT TO authenticated
  USING (app.can_access_workspace(id));
CREATE POLICY workspaces_insert ON public.workspaces FOR INSERT TO authenticated
  WITH CHECK (app.is_org_admin(org_id));
CREATE POLICY workspaces_update ON public.workspaces FOR UPDATE TO authenticated
  USING (app.can_manage_workspace(id)) WITH CHECK (app.can_manage_workspace(id));
CREATE POLICY workspaces_delete ON public.workspaces FOR DELETE TO authenticated
  USING (app.is_org_admin(org_id));

-- workspace_members (admins assign; target must already be in the org)
CREATE POLICY wm_select ON public.workspace_members FOR SELECT TO authenticated
  USING (app.can_access_workspace(workspace_id));
CREATE POLICY wm_insert ON public.workspace_members FOR INSERT TO authenticated
  WITH CHECK (app.is_org_admin(app.workspace_org(workspace_id))
    AND app.user_in_org(user_id, app.workspace_org(workspace_id)));
CREATE POLICY wm_update ON public.workspace_members FOR UPDATE TO authenticated
  USING (app.is_org_admin(app.workspace_org(workspace_id)))
  WITH CHECK (app.is_org_admin(app.workspace_org(workspace_id)));
CREATE POLICY wm_delete ON public.workspace_members FOR DELETE TO authenticated
  USING (app.is_org_admin(app.workspace_org(workspace_id)));

-- workspace-scoped tables: read = any access, write = manager (or editor for content)
DO $$
DECLARE
  t text;
  write_fn text;
BEGIN
  FOR t, write_fn IN VALUES
    ('reviewers', 'can_manage_workspace'),
    ('brand_voices', 'can_manage_workspace'),
    ('time_slots', 'can_manage_workspace'),
    ('media_assets', 'can_edit_workspace'),
    ('posts', 'can_edit_workspace')
  LOOP
    EXECUTE format($p$CREATE POLICY %1$s_select ON public.%1$I FOR SELECT TO authenticated
      USING (app.can_access_workspace(workspace_id))$p$, t);
    EXECUTE format($p$CREATE POLICY %1$s_insert ON public.%1$I FOR INSERT TO authenticated
      WITH CHECK (app.%2$s(workspace_id) AND app.ws_in_org(workspace_id, org_id))$p$, t, write_fn);
    EXECUTE format($p$CREATE POLICY %1$s_update ON public.%1$I FOR UPDATE TO authenticated
      USING (app.%2$s(workspace_id))
      WITH CHECK (app.%2$s(workspace_id) AND app.ws_in_org(workspace_id, org_id))$p$, t, write_fn);
    EXECUTE format($p$CREATE POLICY %1$s_delete ON public.%1$I FOR DELETE TO authenticated
      USING (app.%2$s(workspace_id))$p$, t, write_fn);
  END LOOP;
END $$;

-- channels: rows are created by the server-side OAuth callback; managers may rename/disconnect
CREATE POLICY channels_select ON public.channels FOR SELECT TO authenticated
  USING (app.can_access_workspace(workspace_id));
CREATE POLICY channels_update ON public.channels FOR UPDATE TO authenticated
  USING (app.can_manage_workspace(workspace_id)) WITH CHECK (app.can_manage_workspace(workspace_id));
CREATE POLICY channels_delete ON public.channels FOR DELETE TO authenticated
  USING (app.can_manage_workspace(workspace_id));

-- reports: read-only for workspace members
CREATE POLICY reports_select ON public.reports FOR SELECT TO authenticated
  USING (app.can_access_workspace(workspace_id));

-- approval requests: editors create them; responses go through the server (service role)
CREATE POLICY approvals_select ON public.approval_requests FOR SELECT TO authenticated
  USING (app.can_access_workspace(workspace_id));
CREATE POLICY approvals_insert ON public.approval_requests FOR INSERT TO authenticated
  WITH CHECK (app.can_edit_workspace(workspace_id) AND app.ws_in_org(workspace_id, org_id)
    AND app.post_workspace(post_id) = workspace_id);

-- post-scoped tables
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['post_versions', 'comments'] LOOP
    EXECUTE format($p$CREATE POLICY %1$s_select ON public.%1$I FOR SELECT TO authenticated
      USING (app.can_access_workspace(app.post_workspace(post_id)))$p$, t);
    EXECUTE format($p$CREATE POLICY %1$s_insert ON public.%1$I FOR INSERT TO authenticated
      WITH CHECK (app.can_edit_workspace(app.post_workspace(post_id))
        AND app.post_org(post_id) = org_id)$p$, t);
  END LOOP;
END $$;
CREATE POLICY comments_delete ON public.comments FOR DELETE TO authenticated
  USING (author_user_id = auth.uid());
CREATE POLICY post_targets_select ON public.post_targets FOR SELECT TO authenticated
  USING (app.can_access_workspace(app.post_workspace(post_id)));
CREATE POLICY post_targets_insert ON public.post_targets FOR INSERT TO authenticated
  WITH CHECK (app.can_edit_workspace(app.post_workspace(post_id)) AND app.post_org(post_id) = org_id
    AND app.channel_workspace(channel_id) = app.post_workspace(post_id));
CREATE POLICY post_targets_update ON public.post_targets FOR UPDATE TO authenticated
  USING (app.can_edit_workspace(app.post_workspace(post_id)))
  WITH CHECK (app.can_edit_workspace(app.post_workspace(post_id)) AND app.post_org(post_id) = org_id
    AND app.channel_workspace(channel_id) = app.post_workspace(post_id));
CREATE POLICY post_targets_delete ON public.post_targets FOR DELETE TO authenticated
  USING (app.can_edit_workspace(app.post_workspace(post_id)));
CREATE POLICY post_metrics_select ON public.post_metrics FOR SELECT TO authenticated
  USING (app.can_access_workspace(app.post_target_workspace(post_target_id)));

-- notifications: own rows only
CREATE POLICY notifications_select ON public.notifications FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND app.is_org_member(org_id));
CREATE POLICY notifications_update ON public.notifications FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- global reference data
CREATE POLICY festival_events_select ON public.festival_events FOR SELECT TO authenticated
  USING (true);

-- billing & metering: read-only to the org (invoices/subscriptions: owner + admin)
CREATE POLICY subscriptions_select ON public.subscriptions FOR SELECT TO authenticated
  USING (app.is_org_admin(org_id));
CREATE POLICY invoices_select ON public.invoices FOR SELECT TO authenticated
  USING (app.is_org_admin(org_id));
CREATE POLICY credit_notes_select ON public.credit_notes FOR SELECT TO authenticated
  USING (app.is_org_admin(org_id));
CREATE POLICY credit_balances_select ON public.credit_balances FOR SELECT TO authenticated
  USING (app.is_org_member(org_id));
CREATE POLICY usage_events_select ON public.usage_events FOR SELECT TO authenticated
  USING (app.is_org_member(org_id));

-- audit logs: owners/admins read their org's log; writes come from the server only
CREATE POLICY audit_logs_select ON public.audit_logs FOR SELECT TO authenticated
  USING (org_id IS NOT NULL AND app.is_org_admin(org_id));

-- webhook_events: no policies (service role only).
