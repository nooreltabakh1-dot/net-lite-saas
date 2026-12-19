-- Dual activity sections: account memberships, explicit active section, WE requests,
-- independent per-tenant subscriptions (existing billing tables remain tenant-scoped),
-- and shared encrypted AI credentials. Additive and intentionally not applied here.

-- A merchant account may own more than one activity tenant.
ALTER TABLE public.tenant_memberships
  DROP CONSTRAINT IF EXISTS tenant_memberships_user_id_key;

-- Members may list only the activity tenants they are explicitly assigned to,
-- so the client-side section switcher can discover the alternate section.
DROP POLICY IF EXISTS "members can view their tenant" ON public.tenants;
CREATE POLICY "members can view their tenant"
  ON public.tenants FOR SELECT TO authenticated
  USING (
    public.is_owner()
    OR EXISTS (
      SELECT 1 FROM public.tenant_memberships m
      WHERE m.tenant_id = tenants.id
        AND m.user_id = auth.uid()
        AND m.status = 'active'
    )
  );

-- Remember the currently selected activity per signed-in user. Access is RPC-only.
CREATE TABLE IF NOT EXISTS public.tenant_user_context (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  active_tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.tenant_user_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tenant_user_context FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.tenant_user_context TO service_role;

CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(
    (SELECT c.active_tenant_id
       FROM public.tenant_user_context c
       JOIN public.tenant_memberships m
         ON m.user_id = c.user_id
        AND m.tenant_id = c.active_tenant_id
        AND m.status = 'active'
      WHERE c.user_id = auth.uid()
        AND NOT public.has_role(auth.uid(), 'owner')
        AND NOT EXISTS (
          SELECT 1 FROM public.tenant_account_deletion_jobs j
          WHERE j.user_id = auth.uid() AND j.status <> 'completed'
        )
      LIMIT 1),
    (SELECT m.tenant_id
       FROM public.tenant_memberships m
       JOIN public.tenants t ON t.id = m.tenant_id
      WHERE m.user_id = auth.uid()
        AND m.status = 'active'
        AND t.status IN ('active', 'trial')
        AND NOT public.has_role(auth.uid(), 'owner')
        AND NOT EXISTS (
          SELECT 1 FROM public.tenant_account_deletion_jobs j
          WHERE j.user_id = auth.uid() AND j.status <> 'completed'
        )
      ORDER BY m.created_at, m.tenant_id
      LIMIT 1)
  )
$$;

CREATE OR REPLACE FUNCTION public.set_current_tenant(p_tenant_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.tenant_memberships m
      JOIN public.tenants t ON t.id = m.tenant_id
     WHERE m.user_id = auth.uid()
       AND m.tenant_id = p_tenant_id
       AND m.status = 'active'
       AND t.status IN ('active', 'trial')
  ) THEN
    RAISE EXCEPTION 'You do not have access to this activity';
  END IF;

  INSERT INTO public.tenant_user_context(user_id, active_tenant_id, updated_at)
  VALUES (auth.uid(), p_tenant_id, now())
  ON CONFLICT (user_id) DO UPDATE
    SET active_tenant_id = EXCLUDED.active_tenant_id,
        updated_at = now();

  RETURN p_tenant_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_current_tenant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_current_tenant(uuid) TO authenticated;

-- WE access is requested and reviewed separately from new-merchant onboarding.
CREATE TABLE IF NOT EXISTS public.tenant_section_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  requested_section text NOT NULL CHECK (requested_section = 'we'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  merchant_note text NOT NULL DEFAULT '',
  admin_note text NOT NULL DEFAULT '',
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  created_tenant_id uuid REFERENCES public.tenants(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_section_requests_status_created_idx
  ON public.tenant_section_requests(status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_section_requests_one_pending_per_user_idx
  ON public.tenant_section_requests(user_id, requested_section)
  WHERE status = 'pending';

ALTER TABLE public.tenant_section_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "merchant reads own section requests" ON public.tenant_section_requests;
CREATE POLICY "merchant reads own section requests"
  ON public.tenant_section_requests FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());
DROP POLICY IF EXISTS "merchant creates own section requests" ON public.tenant_section_requests;
CREATE POLICY "merchant creates own section requests"
  ON public.tenant_section_requests FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.tenant_memberships m
      WHERE m.user_id = auth.uid()
        AND m.tenant_id = source_tenant_id
        AND m.status = 'active'
        AND m.role = 'owner'
    )
  );
DROP POLICY IF EXISTS "platform owner reviews section requests" ON public.tenant_section_requests;
CREATE POLICY "platform owner reviews section requests"
  ON public.tenant_section_requests FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());
GRANT SELECT, INSERT ON public.tenant_section_requests TO authenticated;

-- One encrypted Gemini key per account. Preserve ciphertext byte-for-byte.
-- Backfill only where all existing tenant rows agree on the same ciphertext.
CREATE TABLE IF NOT EXISTS public.account_assistant_settings (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  model text NOT NULL DEFAULT 'gemini-3.1-flash-lite',
  encrypted_api_key text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_assistant_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_assistant_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.account_assistant_settings TO service_role;

INSERT INTO public.account_assistant_settings(owner_id, model, encrypted_api_key, updated_at)
SELECT owner_id, (array_agg(model ORDER BY updated_at DESC))[1],
       (array_agg(encrypted_api_key ORDER BY updated_at DESC))[1],
       max(updated_at)
  FROM public.assistant_settings
 WHERE encrypted_api_key IS NOT NULL
 GROUP BY owner_id
HAVING count(DISTINCT encrypted_api_key) = 1
ON CONFLICT (owner_id) DO NOTHING;

-- Explicit owner-only review RPCs. Approval creates an empty WE tenant for the
-- same auth user; no customer, billing, WhatsApp or other business rows are copied.
CREATE OR REPLACE FUNCTION public.review_tenant_section_request(
  p_request_id uuid,
  p_approve boolean,
  p_admin_note text DEFAULT ''
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_request public.tenant_section_requests%ROWTYPE;
  v_tenant_id uuid;
  v_slug text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner() THEN
    RAISE EXCEPTION 'Platform owner permission required';
  END IF;

  IF coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' THEN
    RAISE EXCEPTION 'MFA verification required';
  END IF;

  SELECT * INTO v_request
    FROM public.tenant_section_requests
   WHERE id = p_request_id
   FOR UPDATE;

  IF NOT FOUND OR v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'Request not found or already reviewed';
  END IF;

  IF p_approve THEN
    IF EXISTS (
      SELECT 1 FROM public.tenant_memberships m
      JOIN public.tenants t ON t.id = m.tenant_id
      WHERE m.user_id = v_request.user_id
        AND t.slug LIKE 'we-%'
        AND m.status = 'active'
    ) THEN
      RAISE EXCEPTION 'WE section already exists for this account';
    END IF;

    v_slug := 'we-' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO public.tenants(name, slug, status)
    VALUES ('WE', v_slug, 'active')
    RETURNING id INTO v_tenant_id;

    INSERT INTO public.tenant_memberships(tenant_id, user_id, role, status)
    VALUES (v_tenant_id, v_request.user_id, 'owner', 'active');

    INSERT INTO public.tenant_settings(tenant_id, business_name)
    VALUES (v_tenant_id, 'WE');
  END IF;

  UPDATE public.tenant_section_requests
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         admin_note = coalesce(p_admin_note, ''),
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         created_tenant_id = v_tenant_id,
         updated_at = now()
   WHERE id = p_request_id;

  RETURN v_tenant_id;
END;
$$;

REVOKE ALL ON FUNCTION public.review_tenant_section_request(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_tenant_section_request(uuid, boolean, text) TO authenticated;
