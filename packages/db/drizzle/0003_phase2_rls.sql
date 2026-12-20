-- =====================================================================
-- SenDiz 0003 (Phase 2): Vault shim, RLS for new tables, and column-level
-- hardening. Supabase exposes PostgREST to signed-in users, so grants are a
-- real boundary: lifecycle columns (status, attempts, scan results, external
-- ids) are written only by the server/worker connection.
-- =====================================================================

-- ---------- 1. Supabase Vault shim (no-op on Supabase) ----------------
-- SenDiz encrypts every secret with AES-256-GCM before it reaches Vault, so the
-- shim stores ciphertext only.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'vault') THEN
    CREATE SCHEMA vault;
    CREATE TABLE vault.secrets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text UNIQUE,
      description text NOT NULL DEFAULT '',
      secret text NOT NULL,
      key_id uuid,
      nonce bytea,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE VIEW vault.decrypted_secrets AS
      SELECT id, name, description, secret, secret AS decrypted_secret, key_id, nonce, created_at, updated_at
      FROM vault.secrets;
    EXECUTE $f$
      CREATE FUNCTION vault.create_secret(new_secret text, new_name text DEFAULT NULL,
        new_description text DEFAULT '', new_key_id uuid DEFAULT NULL)
      RETURNS uuid LANGUAGE sql AS $b$
        INSERT INTO vault.secrets (secret, name, description, key_id)
        VALUES (new_secret, new_name, coalesce(new_description, ''), new_key_id) RETURNING id
      $b$
    $f$;
    EXECUTE $f$
      CREATE FUNCTION vault.update_secret(secret_id uuid, new_secret text DEFAULT NULL,
        new_name text DEFAULT NULL, new_description text DEFAULT NULL, new_key_id uuid DEFAULT NULL)
      RETURNS void LANGUAGE sql AS $b$
        UPDATE vault.secrets SET
          secret = coalesce(new_secret, secret),
          name = coalesce(new_name, name),
          description = coalesce(new_description, description),
          key_id = coalesce(new_key_id, key_id),
          updated_at = now()
        WHERE id = secret_id
      $b$
    $f$;
    REVOKE ALL ON SCHEMA vault FROM PUBLIC;
    REVOKE ALL ON ALL TABLES IN SCHEMA vault FROM PUBLIC;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA vault FROM PUBLIC;
  END IF;
END $$;
--> statement-breakpoint

-- ---------- 2. New tables -----------------------------------------------
ALTER TABLE public.org_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mastodon_apps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.org_api_keys, public.mastodon_apps FROM anon, authenticated;
GRANT ALL ON public.org_api_keys, public.mastodon_apps TO service_role;
-- Admins may see that an own key exists (client id only; the secret is in Vault).
GRANT SELECT (org_id, provider, client_id, created_at) ON public.org_api_keys TO authenticated;
CREATE POLICY org_api_keys_select ON public.org_api_keys FOR SELECT TO authenticated
  USING (app.is_org_admin(org_id));
-- mastodon_apps: no client access at all.
--> statement-breakpoint

-- ---------- 3. Column-level hardening -----------------------------------
-- channels: secrets/health are worker-owned; managers may only rename or disconnect.
REVOKE UPDATE ON public.channels FROM authenticated;
GRANT UPDATE (display_name) ON public.channels TO authenticated;

-- media_assets: rows are created by the server after validation; scan results come
-- only from the worker. Editors may delete their workspace's media.
REVOKE INSERT, UPDATE ON public.media_assets FROM authenticated;

-- posts: content columns only. Status and schedule are set by the server after pre-flight.
REVOKE INSERT, UPDATE ON public.posts FROM authenticated;
GRANT INSERT (org_id, workspace_id, author_id, base_text, tags, evergreen_every_days, utm)
  ON public.posts TO authenticated;
GRANT UPDATE (base_text, tags, evergreen_every_days, utm, updated_at)
  ON public.posts TO authenticated;
CREATE POLICY posts_author_is_self ON public.posts AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (author_id = auth.uid());

-- post_targets: per-channel copy only; lifecycle columns are worker-owned.
REVOKE INSERT, UPDATE ON public.post_targets FROM authenticated;
GRANT INSERT (post_id, org_id, channel_id, text, media_ids, first_comment, thread, idempotency_key)
  ON public.post_targets TO authenticated;
GRANT UPDATE (text, media_ids, first_comment, thread) ON public.post_targets TO authenticated;

-- post_versions are written by the server on each save.
REVOKE INSERT ON public.post_versions FROM authenticated;
