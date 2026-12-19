-- Keep multi-section access checks efficient and avoid overlapping RLS policies.

CREATE INDEX IF NOT EXISTS tenant_memberships_user_id_idx
  ON public.tenant_memberships(user_id);

CREATE INDEX IF NOT EXISTS tenant_user_context_active_tenant_id_idx
  ON public.tenant_user_context(active_tenant_id);

CREATE INDEX IF NOT EXISTS tenant_section_requests_source_tenant_id_idx
  ON public.tenant_section_requests(source_tenant_id);

CREATE INDEX IF NOT EXISTS tenant_section_requests_created_tenant_id_idx
  ON public.tenant_section_requests(created_tenant_id);

CREATE INDEX IF NOT EXISTS tenant_section_requests_reviewed_by_idx
  ON public.tenant_section_requests(reviewed_by);

CREATE INDEX IF NOT EXISTS tenant_section_requests_user_section_created_idx
  ON public.tenant_section_requests(user_id, requested_section, created_at DESC);

CREATE INDEX IF NOT EXISTS tenant_whatsapp_connection_assignments_account_owner_id_idx
  ON public.tenant_whatsapp_connection_assignments(account_owner_id);

DROP POLICY IF EXISTS "members can view their tenant" ON public.tenants;
CREATE POLICY "members can view their tenant"
  ON public.tenants FOR SELECT TO authenticated
  USING (
    (SELECT public.is_owner())
    OR EXISTS (
      SELECT 1
      FROM public.tenant_memberships m
      WHERE m.tenant_id = tenants.id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    )
  );

DROP POLICY IF EXISTS "merchant reads own section requests" ON public.tenant_section_requests;
DROP POLICY IF EXISTS "platform owner reviews section requests" ON public.tenant_section_requests;
CREATE POLICY "merchant and platform owner read section requests"
  ON public.tenant_section_requests FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.is_owner())
  );

DROP POLICY IF EXISTS "merchant creates own section requests" ON public.tenant_section_requests;
CREATE POLICY "merchant creates own section requests"
  ON public.tenant_section_requests FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.tenant_memberships m
      WHERE m.user_id = (SELECT auth.uid())
        AND m.tenant_id = tenant_section_requests.source_tenant_id
        AND m.status = 'active'
        AND m.role = 'owner'
    )
  );
