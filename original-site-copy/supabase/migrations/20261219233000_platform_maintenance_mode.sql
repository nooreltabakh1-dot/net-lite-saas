-- Platform maintenance mode. This is independent from tenant subscription/suspension state.
-- The owner can temporarily block merchant access while keeping platform jobs running.

CREATE TABLE IF NOT EXISTS public.platform_maintenance_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id = true),
  enabled boolean NOT NULL DEFAULT false,
  message text NOT NULL DEFAULT 'الموقع تحت التحديث. نعمل حاليًا على تحديث وتطوير منصة نت لايت لتحسين تجربتك. نرجو المحاولة مرة أخرى لاحقًا. شكرًا لصبرك وثقتك في Net Lite.',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

INSERT INTO public.platform_maintenance_settings (id, enabled)
VALUES (true, false)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.platform_maintenance_exemptions (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.platform_maintenance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_maintenance_exemptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_maintenance_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.platform_maintenance_exemptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_maintenance_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_maintenance_exemptions TO authenticated;

CREATE OR REPLACE FUNCTION public.is_platform_owner_verified()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.is_owner() IS TRUE
    AND COALESCE(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(auth.jwt() -> 'amr', '[]'::jsonb)) AS auth_methods(method_claim)
      WHERE method_claim ->> 'method' = 'totp'
    )
    AND EXISTS (
      SELECT 1
      FROM auth.mfa_factors factor
      WHERE factor.user_id = auth.uid()
        AND factor.factor_type = 'totp'
        AND factor.status = 'verified'
    );
$$;

REVOKE ALL ON FUNCTION public.is_platform_owner_verified() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_owner_verified() TO authenticated, service_role;

DROP POLICY IF EXISTS "platform owner manages maintenance settings" ON public.platform_maintenance_settings;
CREATE POLICY "platform owner manages maintenance settings"
ON public.platform_maintenance_settings
FOR ALL TO authenticated
USING (public.is_platform_owner_verified())
WITH CHECK (public.is_platform_owner_verified());

DROP POLICY IF EXISTS "platform owner manages maintenance exemptions" ON public.platform_maintenance_exemptions;
CREATE POLICY "platform owner manages maintenance exemptions"
ON public.platform_maintenance_exemptions
FOR ALL TO authenticated
USING (public.is_platform_owner_verified())
WITH CHECK (public.is_platform_owner_verified());

CREATE OR REPLACE FUNCTION public.platform_maintenance_allows_tenant(p_tenant_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_enabled boolean;
BEGIN
  SELECT s.enabled INTO v_enabled
  FROM public.platform_maintenance_settings s
  WHERE s.id = true;

  IF NOT COALESCE(v_enabled, false) THEN
    RETURN true;
  END IF;

  -- Only trusted service-role jobs bypass maintenance without an end-user identity.
  -- Anonymous requests must remain blocked while maintenance is enabled.
  IF auth.role() = 'service_role' THEN
    RETURN true;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_platform_owner_verified() THEN
    RETURN true;
  END IF;

  IF p_tenant_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.platform_maintenance_exemptions e
    JOIN public.tenant_memberships m
      ON m.tenant_id = e.tenant_id
     AND m.user_id = auth.uid()
     AND m.status = 'active'
    WHERE e.tenant_id = p_tenant_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_platform_maintenance_allowed()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
  SELECT public.platform_maintenance_allows_tenant(public.current_tenant_id())
$$;

CREATE OR REPLACE FUNCTION public.get_platform_maintenance_status()
RETURNS TABLE(enabled boolean, message text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(s.enabled, false),
         COALESCE(
           NULLIF(btrim(s.message), ''),
           'الموقع تحت التحديث. نعمل حاليًا على تحديث وتطوير منصة نت لايت لتحسين تجربتك. نرجو المحاولة مرة أخرى لاحقًا. شكرًا لصبرك وثقتك في Net Lite.'
         )
  FROM (SELECT true AS id) seed
  LEFT JOIN public.platform_maintenance_settings s ON s.id = seed.id
$$;

CREATE OR REPLACE FUNCTION public.get_platform_maintenance_settings()
RETURNS TABLE(enabled boolean, message text, exempt_tenant_ids uuid[])
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF NOT public.is_platform_owner_verified() THEN
    RAISE EXCEPTION 'Platform owner access required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT COALESCE(s.enabled, false),
         COALESCE(s.message, ''),
         COALESCE(
           (SELECT array_agg(e.tenant_id ORDER BY e.created_at, e.tenant_id)
            FROM public.platform_maintenance_exemptions e),
           ARRAY[]::uuid[]
         )
  FROM (SELECT true AS id) seed
  LEFT JOIN public.platform_maintenance_settings s ON s.id = seed.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_platform_maintenance(
  p_enabled boolean,
  p_message text,
  p_exempt_tenant_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_owner_tenant_id uuid;
  v_ids uuid[];
BEGIN
  IF NOT public.is_platform_owner_verified() THEN
    RAISE EXCEPTION 'Platform owner access required' USING ERRCODE = '42501';
  END IF;

  IF p_message IS NULL OR length(btrim(p_message)) < 10 OR length(btrim(p_message)) > 500 THEN
    RAISE EXCEPTION 'Maintenance message must be between 10 and 500 characters' USING ERRCODE = '22023';
  END IF;

  v_ids := ARRAY(
    SELECT DISTINCT requested.id
    FROM unnest(COALESCE(p_exempt_tenant_ids, ARRAY[]::uuid[])) AS requested(id)
    WHERE requested.id IS NOT NULL
  );

  IF cardinality(v_ids) > 500 THEN
    RAISE EXCEPTION 'Too many maintenance exemptions' USING ERRCODE = '22023';
  END IF;

  v_owner_tenant_id := public.platform_owner_tenant_id();

  IF v_owner_tenant_id IS NULL OR v_owner_tenant_id = ANY(v_ids) THEN
    RAISE EXCEPTION 'The platform owner tenant cannot be exempted as a merchant' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_ids) AS requested(id)
    LEFT JOIN public.tenants t ON t.id = requested.id
    WHERE t.id IS NULL
  ) THEN
    RAISE EXCEPTION 'One or more selected merchants do not exist' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.platform_maintenance_settings (id, enabled, message, updated_at, updated_by)
  VALUES (true, COALESCE(p_enabled, false), btrim(p_message), now(), auth.uid())
  ON CONFLICT (id) DO UPDATE
  SET enabled = EXCLUDED.enabled,
      message = EXCLUDED.message,
      updated_at = EXCLUDED.updated_at,
      updated_by = EXCLUDED.updated_by;

  DELETE FROM public.platform_maintenance_exemptions;

  INSERT INTO public.platform_maintenance_exemptions (tenant_id, created_by)
  SELECT requested.id, auth.uid()
  FROM unnest(v_ids) AS requested(id);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_maintenance_allows_tenant(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_platform_maintenance_allowed() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_platform_maintenance_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_platform_maintenance_settings() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_platform_maintenance(boolean, text, uuid[]) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.platform_maintenance_allows_tenant(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_platform_maintenance_allowed() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_platform_maintenance_status() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_platform_maintenance_settings() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_platform_maintenance(boolean, text, uuid[]) TO authenticated, service_role;

-- Add a restrictive policy to every tenant-scoped table. Existing permissive
-- policies still define which rows a user may access; this policy adds the
-- independent maintenance-mode condition without replacing existing rules.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND a.attname = 'tenant_id'
      AND a.attnum > 0
      AND NOT a.attisdropped
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS net_lite_maintenance_gate ON public.%I',
      r.relname
    );
    EXECUTE format(
      'CREATE POLICY net_lite_maintenance_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (public.platform_maintenance_allows_tenant(tenant_id)) WITH CHECK (public.platform_maintenance_allows_tenant(tenant_id))',
      r.relname
    );
  END LOOP;
END;
$$;

-- Tenant directory rows use id rather than tenant_id.
DROP POLICY IF EXISTS net_lite_maintenance_gate ON public.tenants;
CREATE POLICY net_lite_maintenance_gate
ON public.tenants
AS RESTRICTIVE
FOR ALL TO authenticated
USING (public.platform_maintenance_allows_tenant(id))
WITH CHECK (public.platform_maintenance_allows_tenant(id));

-- Also gate account-level records that do not carry tenant_id but are
-- still exposed through authenticated policies.
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'platform_account_links',
    'platform_billing_settings',
    'platform_payment_methods',
    'tenant_section_requests',
    'user_roles'
  ]
  LOOP
    IF to_regclass(format('public.%I', v_table)) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS net_lite_maintenance_gate ON public.%I', v_table);
      EXECUTE format(
        'CREATE POLICY net_lite_maintenance_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (public.is_platform_maintenance_allowed()) WITH CHECK (public.is_platform_maintenance_allowed())',
        v_table
      );
    END IF;
  END LOOP;
END;
$$;

-- RLS is also required for private invoice/proof objects. Public service jobs
-- continue using service_role and are not paused by this policy.
DROP POLICY IF EXISTS net_lite_maintenance_gate ON storage.objects;
CREATE POLICY net_lite_maintenance_gate
ON storage.objects
AS RESTRICTIVE
FOR ALL TO authenticated
USING (public.is_platform_maintenance_allowed())
WITH CHECK (public.is_platform_maintenance_allowed());

-- SECURITY DEFINER routines that mutate tenant rows still fire table triggers.
-- This closes the write path that ordinary RLS policies cannot cover.
CREATE OR REPLACE FUNCTION public.prevent_maintenance_tenant_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_old_tenant_id uuid;
  v_new_tenant_id uuid;
BEGIN
  IF auth.role() = 'service_role' OR public.is_platform_owner_verified() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old_tenant_id := NULLIF(to_jsonb(OLD) ->> 'tenant_id', '')::uuid;
    IF NOT public.platform_maintenance_allows_tenant(v_old_tenant_id) THEN
      RAISE EXCEPTION 'الموقع تحت التحديث. حاول مرة أخرى لاحقًا.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_new_tenant_id := NULLIF(to_jsonb(NEW) ->> 'tenant_id', '')::uuid;
    IF NOT public.platform_maintenance_allows_tenant(v_new_tenant_id) THEN
      RAISE EXCEPTION 'الموقع تحت التحديث. حاول مرة أخرى لاحقًا.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND a.attname = 'tenant_id'
      AND a.attnum > 0
      AND NOT a.attisdropped
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS net_lite_maintenance_write_guard ON public.%I',
      r.relname
    );
    EXECUTE format(
      'CREATE TRIGGER net_lite_maintenance_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_maintenance_tenant_writes()',
      r.relname
    );
  END LOOP;
END;
$$;

-- Tenant deletion and scheduled maintenance are not paused: service_role has
-- no auth.uid() and passes the trigger guard by design.


-- The merchant self-deletion Edge Function uses a service-role RPC, which
-- bypasses RLS and therefore needs an explicit actor/tenant maintenance check.
-- Existing deletion jobs are intentionally resumable so background cleanup can finish.
CREATE OR REPLACE FUNCTION public.platform_maintenance_allows_tenant_for_user(
  p_tenant_id uuid,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_enabled boolean;
BEGIN
  SELECT s.enabled INTO v_enabled
  FROM public.platform_maintenance_settings s
  WHERE s.id = true;

  IF NOT COALESCE(v_enabled, false) THEN
    RETURN true;
  END IF;

  IF p_tenant_id IS NULL OR p_user_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.platform_maintenance_exemptions e
    JOIN public.tenant_memberships m
      ON m.tenant_id = e.tenant_id
     AND m.user_id = p_user_id
     AND m.status = 'active'
    WHERE e.tenant_id = p_tenant_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.platform_maintenance_allows_tenant_for_user(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.platform_maintenance_allows_user(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_enabled boolean;
BEGIN
  SELECT s.enabled INTO v_enabled
  FROM public.platform_maintenance_settings s
  WHERE s.id = true;

  IF NOT COALESCE(v_enabled, false) THEN
    RETURN true;
  END IF;

  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.tenant_memberships m
    JOIN public.platform_maintenance_exemptions e ON e.tenant_id = m.tenant_id
    WHERE m.user_id = p_user_id
      AND m.status = 'active'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.platform_maintenance_allows_user(uuid)
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.prevent_maintenance_platform_account_link_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF auth.role() = 'service_role'
     OR (auth.uid() IS NOT NULL AND public.is_platform_owner_verified()) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    IF NOT public.platform_maintenance_allows_user(OLD.user_a_id)
       OR NOT public.platform_maintenance_allows_user(OLD.user_b_id) THEN
      RAISE EXCEPTION 'الموقع تحت التحديث. لا يمكن تعديل ربط الحسابات حاليًا.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    IF NOT public.platform_maintenance_allows_user(NEW.user_a_id)
       OR NOT public.platform_maintenance_allows_user(NEW.user_b_id) THEN
      RAISE EXCEPTION 'الموقع تحت التحديث. لا يمكن تعديل ربط الحسابات حاليًا.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_maintenance_platform_account_link_writes() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS net_lite_maintenance_account_link_guard ON public.platform_account_links;
CREATE TRIGGER net_lite_maintenance_account_link_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.platform_account_links
FOR EACH ROW EXECUTE FUNCTION public.prevent_maintenance_platform_account_link_writes();

-- These SECURITY DEFINER account-link RPCs bypass table RLS. Keep their
-- read/decision paths closed for non-exempt merchants as well.
CREATE OR REPLACE FUNCTION public.can_switch_linked_account(p_other_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $$
  WITH RECURSIVE linked_users(user_id) AS (
    SELECT CASE WHEN l.user_a_id = auth.uid() THEN l.user_b_id ELSE l.user_a_id END
    FROM public.platform_account_links l
    WHERE auth.uid() IS NOT NULL
      AND (l.user_a_id = auth.uid() OR l.user_b_id = auth.uid())
    UNION
    SELECT CASE WHEN l.user_a_id = linked.user_id THEN l.user_b_id ELSE l.user_a_id END
    FROM public.platform_account_links l
    JOIN linked_users linked ON l.user_a_id = linked.user_id OR l.user_b_id = linked.user_id
  )
  SELECT public.is_platform_maintenance_allowed()
    AND auth.uid() IS NOT NULL
    AND p_other_user_id IS NOT NULL
    AND p_other_user_id <> auth.uid()
    AND EXISTS (SELECT 1 FROM linked_users WHERE user_id = p_other_user_id)
    AND public.user_can_use_linked_accounts(auth.uid())
    AND public.user_can_use_linked_accounts(p_other_user_id);
$$;

CREATE OR REPLACE FUNCTION public.can_use_linked_accounts()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $$
  SELECT public.is_platform_maintenance_allowed()
    AND public.user_can_use_linked_accounts(auth.uid());
$$;

DROP FUNCTION IF EXISTS public.list_linked_accounts();

CREATE FUNCTION public.list_linked_accounts()
RETURNS TABLE(user_id uuid, email text, display_name text, account_type text, business_name text, can_switch boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $$
  WITH RECURSIVE linked_users(user_id) AS (
    SELECT CASE WHEN l.user_a_id = auth.uid() THEN l.user_b_id ELSE l.user_a_id END
    FROM public.platform_account_links l
    WHERE auth.uid() IS NOT NULL
      AND (l.user_a_id = auth.uid() OR l.user_b_id = auth.uid())
    UNION
    SELECT CASE WHEN l.user_a_id = linked.user_id THEN l.user_b_id ELSE l.user_a_id END
    FROM public.platform_account_links l
    JOIN linked_users linked ON l.user_a_id = linked.user_id OR l.user_b_id = linked.user_id
  )
  SELECT
    linked.user_id,
    u.email::text,
    coalesce(
      nullif(u.raw_user_meta_data ->> 'full_name', ''),
      nullif(u.raw_user_meta_data ->> 'name', ''),
      u.email
    )::text AS display_name,
    CASE WHEN EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = u.id AND ur.role = 'owner'
    ) THEN 'platform_owner' ELSE 'merchant' END::text AS account_type,
    (
      SELECT ts.business_name
      FROM public.tenant_memberships tm
      JOIN public.tenant_settings ts ON ts.tenant_id = tm.tenant_id
      WHERE tm.user_id = u.id AND tm.status = 'active'
      ORDER BY
        (tm.tenant_id = (
          SELECT context.active_tenant_id
          FROM public.tenant_user_context context
          WHERE context.user_id = u.id
        )) DESC,
        tm.created_at ASC
      LIMIT 1
    )::text AS business_name,
    public.user_can_use_linked_accounts(u.id) AS can_switch
  FROM linked_users linked
  JOIN auth.users u ON u.id = linked.user_id
  WHERE linked.user_id <> auth.uid()
    AND public.is_platform_maintenance_allowed()
    AND (
      NOT EXISTS (
        SELECT 1 FROM public.user_roles caller_role
        WHERE caller_role.user_id = auth.uid() AND caller_role.role = 'owner'
      )
      OR (
        (auth.jwt() ->> 'aal') = 'aal2'
        AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements(COALESCE(auth.jwt() -> 'amr', '[]'::jsonb)) AS auth_methods(method_claim)
          WHERE method_claim ->> 'method' = 'totp'
        )
        AND EXISTS (
          SELECT 1 FROM auth.mfa_factors factor
          WHERE factor.user_id = auth.uid()
            AND factor.factor_type = 'totp'
            AND factor.status = 'verified'
        )
      )
    )
  ORDER BY display_name, u.email;
$$;

CREATE OR REPLACE FUNCTION public.begin_tenant_account_deletion(p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant_id uuid;
  v_job_id uuid;
  v_membership_count integer;
  v_active_owner_count integer;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_user_id AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Platform owner accounts cannot be deleted from merchant settings';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'A merchant account is required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  SELECT id, tenant_id INTO v_job_id, v_tenant_id
  FROM public.tenant_account_deletion_jobs
  WHERE user_id = p_user_id AND status <> 'completed'
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;
  IF v_job_id IS NOT NULL THEN
    IF NOT public.platform_maintenance_allows_tenant_for_user(v_tenant_id, p_user_id) THEN
      RAISE EXCEPTION 'الموقع تحت التحديث. لا يمكن استكمال طلب حذف الحساب يدويًا حاليًا.'
        USING ERRCODE = '42501';
    END IF;
    RETURN v_job_id;
  END IF;

  SELECT
    count(*),
    count(*) FILTER (WHERE role = 'owner' AND status = 'active')
  INTO v_membership_count, v_active_owner_count
  FROM public.tenant_memberships
  WHERE user_id = p_user_id;

  IF v_membership_count <> 1 OR v_active_owner_count <> 1 THEN
    RAISE EXCEPTION 'Account deletion requires exactly one active activity; multi-section account deletion is not yet supported';
  END IF;

  SELECT tenant_id INTO v_tenant_id
  FROM public.tenant_memberships
  WHERE user_id = p_user_id
    AND role = 'owner'
    AND status = 'active'
  LIMIT 1
  FOR UPDATE;

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Only an active tenant owner can start account deletion';
  END IF;

  IF NOT public.platform_maintenance_allows_tenant_for_user(v_tenant_id, p_user_id) THEN
    RAISE EXCEPTION 'الموقع تحت التحديث. لا يمكن بدء حذف الحساب حاليًا.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.tenants
  SET status = 'suspended', updated_at = now()
  WHERE id = v_tenant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tenant not found'; END IF;

  INSERT INTO public.tenant_account_deletion_jobs(tenant_id, user_id)
  VALUES (v_tenant_id, p_user_id)
  RETURNING id INTO v_job_id;

  INSERT INTO public.tenant_account_deletion_storage_items(job_id, bucket_id, object_path)
  SELECT v_job_id, 'invoice-images', paths.path
  FROM (
    SELECT image_path AS path FROM public.invoices
    WHERE tenant_id = v_tenant_id AND image_path IS NOT NULL AND length(trim(image_path)) > 0
    UNION
    SELECT path FROM public.invoice_image_cleanup_queue
    WHERE tenant_id = v_tenant_id AND length(trim(path)) > 0
  ) paths
  ON CONFLICT (job_id, bucket_id, object_path) DO NOTHING;

  INSERT INTO public.tenant_account_deletion_storage_items(job_id, bucket_id, object_path)
  SELECT v_job_id, 'platform-subscription-proofs', proof_path
  FROM public.platform_subscription_requests
  WHERE tenant_id = v_tenant_id AND proof_path IS NOT NULL AND length(trim(proof_path)) > 0
  ON CONFLICT (job_id, bucket_id, object_path) DO NOTHING;

  RETURN v_job_id;
END;
$$;

-- Refresh PostgREST's function/policy schema cache after the migration commits.
NOTIFY pgrst, 'reload schema';


-- SECURITY DEFINER assistant actions bypass table RLS, so gate the RPC itself.
CREATE OR REPLACE FUNCTION public.assistant_execute_action(p_id uuid, p_approve boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE a public.assistant_actions; p jsonb; r jsonb; target uuid; affected integer; tenant uuid := public.current_tenant_id(); c public.customers; s public.subscriptions; i public.invoices; pkg public.packages;
BEGIN
IF NOT public.is_platform_maintenance_allowed() THEN RAISE EXCEPTION 'الموقع تحت التحديث. حاول مرة أخرى لاحقًا.' USING ERRCODE = '42501'; END IF;
IF NOT public.is_tenant_admin() OR tenant IS NULL THEN RAISE EXCEPTION 'غير مسموح'; END IF;
SELECT * INTO a FROM public.assistant_actions WHERE id=p_id AND owner_id=auth.uid() AND tenant_id=public.current_tenant_id() FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'العملية غير موجودة'; END IF;
IF a.state <> 'pending' THEN RETURN jsonb_build_object('state',a.state,'result',a.result,'error',a.error); END IF;
IF NOT p_approve THEN UPDATE public.assistant_actions SET state='cancelled' WHERE id=p_id; RETURN jsonb_build_object('state','cancelled'); END IF;
IF a.expires_at < now() THEN RAISE EXCEPTION 'انتهت صلاحية التأكيد، جهز العملية مجددًا'; END IF;
p=a.payload; target=nullif(p->>'id','')::uuid;
BEGIN
IF a.kind='send_whatsapp' THEN UPDATE public.assistant_actions SET state='confirmed' WHERE id=p_id; RETURN jsonb_build_object('state','confirmed');
ELSIF a.kind='create_customer' THEN
IF nullif(btrim(p->>'name'), '') IS NULL THEN RAISE EXCEPTION 'اسم العميل مطلوب'; END IF;
IF nullif(btrim(p->>'package_id'), '') IS NULL THEN RAISE EXCEPTION 'اختر الباقة قبل إضافة العميل'; END IF;
IF nullif(btrim(p->>'activation_number'), '') IS NULL THEN RAISE EXCEPTION 'رقم التفعيل مطلوب قبل إضافة العميل'; END IF;
IF nullif(btrim(p->>'family_number'), '') IS NULL THEN RAISE EXCEPTION 'رقم المجموعة العائلية / Emerald مطلوب قبل إضافة العميل'; END IF;
IF coalesce(p->>'renewal_day', '') NOT IN ('1', '15') THEN RAISE EXCEPTION 'حدد موعد التجديد يوم 1 أو 15'; END IF;
INSERT INTO public.customers(tenant_id,name,whatsapp_number,renewal_number,notes,status,is_vip,auto_invoice,activated_at) VALUES(tenant,p->>'name',coalesce(p->>'whatsapp_number',''),coalesce(p->>'renewal_number',''),coalesce(p->>'notes',''),coalesce(p->>'status','reserved'),false,true,CASE WHEN p->>'status'='active' THEN now() ELSE NULL END) RETURNING id INTO target;
IF p ? 'package_id' THEN SELECT * INTO pkg FROM public.packages WHERE id=(p->>'package_id')::uuid AND tenant_id=tenant AND is_active; IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير موجودة أو غير نشطة'; END IF;
INSERT INTO public.subscriptions(tenant_id,customer_id,package_id,package_type,package_name,size_gb,price,renewal_day,activation_number,family_number,activation_date) VALUES(tenant,target,pkg.id,pkg.type,pkg.name,pkg.size_gb,pkg.price,(p->>'renewal_day')::smallint,btrim(p->>'activation_number'),btrim(p->>'family_number'),CASE WHEN p->>'status'='active' THEN public.cairo_today() ELSE NULL END); END IF;
r=jsonb_build_object('customer_id',target);
ELSIF a.kind IN ('update_customer','archive_customer','restore_customer','delete_customer') THEN
SELECT * INTO c FROM public.customers WHERE id=target AND tenant_id=tenant FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'العميل غير موجود'; END IF;
IF c.updated_at <> (p->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'تغيرت بيانات العميل بعد تجهيز الطلب، راجعها مجددًا'; END IF;
IF a.kind='delete_customer' THEN DELETE FROM public.customers WHERE id=target;
ELSIF a.kind='archive_customer' THEN UPDATE public.customers SET previous_status=c.status,status='archived',archived_at=now() WHERE id=target;
ELSIF a.kind='restore_customer' THEN UPDATE public.customers SET status=CASE WHEN c.previous_status='reserved' THEN 'reserved' ELSE 'active' END,previous_status=NULL,archived_at=NULL WHERE id=target;
ELSE UPDATE public.customers SET name=coalesce(p->>'name',name),whatsapp_number=coalesce(p->>'whatsapp_number',whatsapp_number),renewal_number=coalesce(p->>'renewal_number',renewal_number),notes=coalesce(p->>'notes',notes) WHERE id=target; END IF;
r=jsonb_build_object('customer_id',target);
ELSIF a.kind='change_package' THEN
SELECT * INTO s FROM public.subscriptions WHERE id=target AND tenant_id=tenant FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'الاشتراك غير موجود'; END IF;
IF s.updated_at <> (p->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'تغير الاشتراك، راجع العملية مجددًا'; END IF;
SELECT * INTO pkg FROM public.packages WHERE id=(p->>'package_id')::uuid AND tenant_id=tenant AND is_active;
IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير موجودة'; END IF;
UPDATE public.subscriptions SET package_id=pkg.id,price=pkg.price WHERE id=target;
r=jsonb_build_object('subscription_id',target,'package_id',pkg.id,'price',pkg.price);
ELSIF a.kind='create_invoice' THEN
IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id=(p->>'customer_id')::uuid AND tenant_id=tenant) THEN RAISE EXCEPTION 'العميل غير موجود في هذا النشاط'; END IF;
IF nullif(p->>'subscription_id','') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.subscriptions WHERE id=(p->>'subscription_id')::uuid AND tenant_id=tenant) THEN RAISE EXCEPTION 'الاشتراك غير موجود في هذا النشاط'; END IF;
INSERT INTO public.invoices(tenant_id,invoice_number,customer_id,subscription_id,amount,due_date,billing_period,payment_notes) VALUES(tenant,'',(p->>'customer_id')::uuid,nullif(p->>'subscription_id','')::uuid,(p->>'amount')::numeric,(p->>'due_date')::date,nullif(p->>'billing_period','')::date,coalesce(p->>'payment_notes','')) RETURNING id INTO target;
r=jsonb_build_object('invoice_id',target);
ELSIF a.kind IN ('mark_paid','mark_unpaid','delete_invoice') THEN
SELECT * INTO i FROM public.invoices WHERE id=target AND tenant_id=tenant FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'الفاتورة غير موجودة'; END IF;
IF i.updated_at <> (p->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'تغيرت الفاتورة، راجع العملية مجددًا'; END IF;
IF a.kind='delete_invoice' THEN DELETE FROM public.invoices WHERE id=target;
ELSIF a.kind='mark_paid' THEN UPDATE public.invoices SET status='paid',paid_at=now(),payment_notes=coalesce(p->>'payment_notes',payment_notes),transfer_from=coalesce(p->>'transfer_from',transfer_from) WHERE id=target;
ELSE UPDATE public.invoices SET status='pending',paid_at=NULL WHERE id=target; END IF;
r=jsonb_build_object('invoice_id',target);
ELSIF a.kind='update_package' THEN
SELECT * INTO pkg FROM public.packages WHERE id=target AND tenant_id=tenant FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير موجودة'; END IF;
IF pkg.updated_at <> (p->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'تغيرت الباقة، راجع العملية مجددًا'; END IF;
UPDATE public.packages SET price=coalesce((p->>'price')::numeric,price),size_gb=coalesce((p->>'size_gb')::numeric,size_gb),name=coalesce(p->>'name',name) WHERE id=target;
r=jsonb_build_object('package_id',target);
ELSIF a.kind='generate_invoices' THEN affected=public.generate_invoices((p->>'billing_period')::date); r=jsonb_build_object('created',affected);
ELSE RAISE EXCEPTION 'عملية غير مسموح بها'; END IF;
UPDATE public.assistant_actions SET state='completed',result=r,error=NULL WHERE id=p_id;
RETURN jsonb_build_object('state','completed','result',r);
EXCEPTION WHEN OTHERS THEN
UPDATE public.assistant_actions SET state='failed',error=SQLERRM WHERE id=p_id;
RETURN jsonb_build_object('state','failed','error',SQLERRM);
END;
END $function$

