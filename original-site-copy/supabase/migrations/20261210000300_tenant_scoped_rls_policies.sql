-- Tenant isolation for all tenant-owned operational data.
-- Keep platform-only tables (app_settings, allowed_emails, user_roles) restricted to platform owner.
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, auth
AS $$
  SELECT tm.tenant_id
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.user_id = auth.uid()
    AND tm.status = 'active'
    AND t.status = 'active'
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.is_tenant_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tenant_memberships tm
    JOIN public.tenants t ON t.id = tm.tenant_id
    WHERE tm.user_id = auth.uid()
      AND tm.status = 'active'
      AND tm.role IN ('owner', 'admin')
      AND t.status = 'active'
  )
$$;
REVOKE ALL ON FUNCTION public.is_tenant_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_tenant_admin() TO authenticated, service_role;

-- Drop legacy owner-only policies and replace them with tenant-bound policies.
DROP POLICY IF EXISTS "owner all customers" ON public.customers;
CREATE POLICY "tenant members manage customers" ON public.customers
  FOR ALL TO authenticated USING (tenant_id = public.current_tenant_id())
  WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS "owner all groups" ON public.family_groups;
CREATE POLICY "tenant members manage family groups" ON public.family_groups
  FOR ALL TO authenticated USING (tenant_id = public.current_tenant_id())
  WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS "owner all skips" ON public.invoice_skips;
CREATE POLICY "tenant members manage invoice skips" ON public.invoice_skips
  FOR ALL TO authenticated USING (tenant_id = public.current_tenant_id())
  WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS "owner all invoices" ON public.invoices;
CREATE POLICY "tenant members manage invoices" ON public.invoices
  FOR ALL TO authenticated USING (tenant_id = public.current_tenant_id())
  WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS "owner all history" ON public.package_history;
CREATE POLICY "tenant members manage package history" ON public.package_history
  FOR ALL TO authenticated USING (tenant_id = public.current_tenant_id())
  WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS "owner all packages" ON public.packages;
CREATE POLICY "tenant members manage packages" ON public.packages
  FOR ALL TO authenticated USING (tenant_id = public.current_tenant_id())
  WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS "owner all subs" ON public.subscriptions;
CREATE POLICY "tenant members manage subscriptions" ON public.subscriptions
  FOR ALL TO authenticated USING (tenant_id = public.current_tenant_id())
  WITH CHECK (tenant_id = public.current_tenant_id());

DROP POLICY IF EXISTS "owner all whatsapp messages" ON public.whatsapp_messages;
CREATE POLICY "tenant members manage whatsapp messages" ON public.whatsapp_messages
  FOR ALL TO authenticated USING (tenant_id = public.current_tenant_id())
  WITH CHECK (tenant_id = public.current_tenant_id());

-- Assistant data is isolated by tenant as well as by the signed-in owner.
DROP POLICY IF EXISTS "owner reads assistant actions" ON public.assistant_actions;
CREATE POLICY "tenant owners read assistant actions" ON public.assistant_actions
  FOR SELECT TO authenticated
  USING (tenant_id = public.current_tenant_id() AND owner_id = auth.uid());

DROP POLICY IF EXISTS "owner reads assistant recipients" ON public.assistant_recipients;
CREATE POLICY "tenant owners read assistant recipients" ON public.assistant_recipients
  FOR SELECT TO authenticated
  USING (
    tenant_id = public.current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM public.assistant_actions a
      WHERE a.id = assistant_recipients.action_id
        AND a.tenant_id = public.current_tenant_id()
        AND a.owner_id = auth.uid()
    )
  );

CREATE POLICY "tenant owners manage assistant settings" ON public.assistant_settings
  FOR ALL TO authenticated
  USING (tenant_id = public.current_tenant_id() AND owner_id = auth.uid())
  WITH CHECK (tenant_id = public.current_tenant_id() AND owner_id = auth.uid());

-- Membership visibility is restricted to the user's own membership, with platform owner oversight.
DROP POLICY IF EXISTS "platform owner manages tenant memberships" ON public.tenant_memberships;
CREATE POLICY "platform owner manages tenant memberships" ON public.tenant_memberships
  FOR ALL TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner());

DROP POLICY IF EXISTS "users can view their own tenant membership" ON public.tenant_memberships;
CREATE POLICY "users can view their own tenant membership" ON public.tenant_memberships
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_owner());

-- Tenant status is enforced for tenant users; platform owner retains oversight.
DROP POLICY IF EXISTS "members can view their tenant" ON public.tenants;
CREATE POLICY "members can view their tenant" ON public.tenants
  FOR SELECT TO authenticated USING (id = public.current_tenant_id() OR public.is_owner());
