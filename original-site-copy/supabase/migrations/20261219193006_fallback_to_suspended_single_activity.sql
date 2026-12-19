-- Preserve read-only access for merchants whose only activity is suspended.
-- Active/trial activities still win when no explicit section has been selected.
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(
    (
      SELECT c.active_tenant_id
      FROM public.tenant_user_context c
      JOIN public.tenant_memberships m
        ON m.user_id = c.user_id
       AND m.tenant_id = c.active_tenant_id
       AND m.status = 'active'
      JOIN public.tenants selected_tenant
        ON selected_tenant.id = c.active_tenant_id
       AND selected_tenant.status IN ('active', 'trial', 'suspended')
      WHERE c.user_id = auth.uid()
        AND NOT public.has_role(auth.uid(), 'owner')
        AND NOT EXISTS (
          SELECT 1
          FROM public.tenant_account_deletion_jobs j
          WHERE j.user_id = auth.uid()
            AND j.status <> 'completed'
        )
      LIMIT 1
    ),
    (
      SELECT m.tenant_id
      FROM public.tenant_memberships m
      JOIN public.tenants t ON t.id = m.tenant_id
      WHERE m.user_id = auth.uid()
        AND m.status = 'active'
        AND t.status IN ('active', 'trial', 'suspended')
        AND NOT public.has_role(auth.uid(), 'owner')
        AND NOT EXISTS (
          SELECT 1
          FROM public.tenant_account_deletion_jobs j
          WHERE j.user_id = auth.uid()
            AND j.status <> 'completed'
        )
      ORDER BY
        CASE WHEN t.status IN ('active', 'trial') THEN 0 ELSE 1 END,
        m.created_at,
        m.tenant_id
      LIMIT 1
    )
  )
$$;
