-- Additive tenant foundation for the existing Supabase-backed Net Lite app.
-- This migration preserves the existing owner account and keeps current RLS policies
-- in place until the tenant-aware application release is ready.

CREATE TABLE public.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','suspended','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.tenant_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','admin','manager','staff')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','invited','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id)
);

-- Keep the current platform owner as the owner of the first tenant.
DO $$
DECLARE
  v_owner_id uuid;
  v_tenant_id uuid;
  v_business_name text;
BEGIN
  SELECT user_id INTO v_owner_id
  FROM public.user_roles
  WHERE role = 'owner'
  ORDER BY user_id
  LIMIT 1;

  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Cannot create the initial tenant: no existing owner role was found.';
  END IF;

  SELECT business_name INTO v_business_name
  FROM public.app_settings
  WHERE id = 1;

  INSERT INTO public.tenants (name, slug, status)
  VALUES (coalesce(nullif(trim(v_business_name), ''), 'Net Lite'), 'net-lite', 'active')
  ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
  RETURNING id INTO v_tenant_id;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, status)
  VALUES (v_tenant_id, v_owner_id, 'owner', 'active')
  ON CONFLICT (user_id) DO UPDATE
  SET tenant_id = EXCLUDED.tenant_id, role = 'owner', status = 'active';
END $$;

CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT tm.tenant_id
  FROM public.tenant_memberships tm
  WHERE tm.user_id = auth.uid()
    AND tm.status = 'active'
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.current_tenant_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_tenant_id() TO authenticated, service_role;

-- Add tenant ownership to the current business data tables.
ALTER TABLE public.customers ADD COLUMN tenant_id uuid;
ALTER TABLE public.packages ADD COLUMN tenant_id uuid;
ALTER TABLE public.subscriptions ADD COLUMN tenant_id uuid;
ALTER TABLE public.invoices ADD COLUMN tenant_id uuid;
ALTER TABLE public.invoice_skips ADD COLUMN tenant_id uuid;
ALTER TABLE public.package_history ADD COLUMN tenant_id uuid;
ALTER TABLE public.family_groups ADD COLUMN tenant_id uuid;
ALTER TABLE public.whatsapp_messages ADD COLUMN tenant_id uuid;
ALTER TABLE public.assistant_settings ADD COLUMN tenant_id uuid;
ALTER TABLE public.assistant_actions ADD COLUMN tenant_id uuid;
ALTER TABLE public.assistant_recipients ADD COLUMN tenant_id uuid;

UPDATE public.customers SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;
UPDATE public.packages SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;
UPDATE public.subscriptions SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;
UPDATE public.invoices SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;
UPDATE public.invoice_skips SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;
UPDATE public.package_history SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;
UPDATE public.family_groups SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;
UPDATE public.whatsapp_messages SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;
UPDATE public.assistant_settings SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;
UPDATE public.assistant_actions SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;
UPDATE public.assistant_recipients SET tenant_id = (SELECT id FROM public.tenants WHERE slug = 'net-lite') WHERE tenant_id IS NULL;

ALTER TABLE public.customers ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.packages ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.subscriptions ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.invoices ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.invoice_skips ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.package_history ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.family_groups ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.whatsapp_messages ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.assistant_settings ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.assistant_actions ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE public.assistant_recipients ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id(), ALTER COLUMN tenant_id SET NOT NULL;

-- Composite keys let later tenant-aware foreign keys prevent cross-tenant references.
ALTER TABLE public.customers ADD CONSTRAINT customers_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE public.packages ADD CONSTRAINT packages_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE public.assistant_actions ADD CONSTRAINT assistant_actions_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_tenant_customer_fkey
  FOREIGN KEY (tenant_id, customer_id) REFERENCES public.customers(tenant_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT subscriptions_tenant_package_fkey
  FOREIGN KEY (tenant_id, package_id) REFERENCES public.packages(tenant_id, id) ON DELETE SET NULL (package_id);

ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_tenant_customer_fkey
  FOREIGN KEY (tenant_id, customer_id) REFERENCES public.customers(tenant_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT invoices_tenant_subscription_fkey
  FOREIGN KEY (tenant_id, subscription_id) REFERENCES public.subscriptions(tenant_id, id) ON DELETE SET NULL (subscription_id);

ALTER TABLE public.invoice_skips
  ADD CONSTRAINT invoice_skips_tenant_subscription_fkey
  FOREIGN KEY (tenant_id, subscription_id) REFERENCES public.subscriptions(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE public.package_history
  ADD CONSTRAINT package_history_tenant_customer_fkey
  FOREIGN KEY (tenant_id, customer_id) REFERENCES public.customers(tenant_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT package_history_tenant_subscription_fkey
  FOREIGN KEY (tenant_id, subscription_id) REFERENCES public.subscriptions(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE public.assistant_recipients
  ADD CONSTRAINT assistant_recipients_tenant_action_fkey
  FOREIGN KEY (tenant_id, action_id) REFERENCES public.assistant_actions(tenant_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT assistant_recipients_tenant_customer_fkey
  FOREIGN KEY (tenant_id, customer_id) REFERENCES public.customers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE public.whatsapp_messages
  ADD CONSTRAINT whatsapp_messages_tenant_customer_fkey
  FOREIGN KEY (tenant_id, customer_id) REFERENCES public.customers(tenant_id, id) ON DELETE SET NULL (customer_id);

CREATE INDEX tenants_status_created_idx ON public.tenants(status, created_at DESC);
CREATE INDEX tenant_memberships_tenant_role_idx ON public.tenant_memberships(tenant_id, role, status);
CREATE INDEX customers_tenant_created_idx ON public.customers(tenant_id, created_at DESC);
CREATE INDEX subscriptions_tenant_customer_idx ON public.subscriptions(tenant_id, customer_id);
CREATE INDEX invoices_tenant_status_due_idx ON public.invoices(tenant_id, status, due_date);
CREATE INDEX whatsapp_messages_tenant_created_idx ON public.whatsapp_messages(tenant_id, created_at DESC);

-- Per-tenant settings replace the single global settings row in the app gradually.
CREATE TABLE public.tenant_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  business_name text NOT NULL DEFAULT 'Net Lite – نت لايت',
  business_phone text NOT NULL DEFAULT '',
  payment_numbers text NOT NULL DEFAULT '',
  payment_template text NOT NULL DEFAULT 'مرحبًا {الاسم} 👋\nفاتورة اشتراك {الباقة} لدورة {الدورة} بقيمة {المبلغ} جنيه.\nبرجاء السداد على: {أرقام_الدفع}\nشكرًا لثقتك في Net Lite – نت لايت',
  booking_template text NOT NULL DEFAULT 'مرحبًا {الاسم} 👋\nتم تسجيل حجزك لباقة {الباقة} بسعر {المبلغ} جنيه.\nموعد التجديد: {موعد_التجديد}، وتنزل الفاتورة يوم {موعد_الفاتورة}.\nسنتواصل معك فور التفعيل.\nNet Lite – نت لايت',
  invoice_footer text NOT NULL DEFAULT 'شكرًا لتعاملكم مع Net Lite – نت لايت',
  auto_generate_invoices boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  whatsapp_direct boolean NOT NULL DEFAULT true,
  whatsapp_auto_booking boolean NOT NULL DEFAULT false,
  whatsapp_auto_paid boolean NOT NULL DEFAULT false,
  whatsapp_test_number text NOT NULL DEFAULT '',
  paid_template text NOT NULL DEFAULT 'مرحبًا {الاسم} 👋\nتم استلام مبلغ {المبلغ} جنيه لاشتراك {الباقة} ({الدورة}). شكرًا لك!\nNet Lite – نت لايت',
  whatsapp_last_attempt_at timestamptz,
  whatsapp_last_success_at timestamptz
);

INSERT INTO public.tenant_settings (
  tenant_id, business_name, business_phone, payment_numbers, payment_template,
  booking_template, invoice_footer, auto_generate_invoices, updated_at,
  whatsapp_direct, whatsapp_auto_booking, whatsapp_auto_paid, whatsapp_test_number,
  paid_template, whatsapp_last_attempt_at, whatsapp_last_success_at
)
SELECT
  t.id, s.business_name, s.business_phone, s.payment_numbers, s.payment_template,
  s.booking_template, s.invoice_footer, s.auto_generate_invoices, s.updated_at,
  s.whatsapp_direct, s.whatsapp_auto_booking, s.whatsapp_auto_paid, s.whatsapp_test_number,
  s.paid_template, s.whatsapp_last_attempt_at, s.whatsapp_last_success_at
FROM public.tenants t
CROSS JOIN public.app_settings s
WHERE t.slug = 'net-lite' AND s.id = 1;

CREATE TRIGGER tenant_settings_updated
BEFORE UPDATE ON public.tenant_settings
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members can view their tenant"
ON public.tenants FOR SELECT TO authenticated
USING (id = public.current_tenant_id() OR public.is_owner());

CREATE POLICY "users can view their own tenant membership"
ON public.tenant_memberships FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.is_owner());

CREATE POLICY "platform owner manages tenant memberships"
ON public.tenant_memberships FOR ALL TO authenticated
USING (public.is_owner())
WITH CHECK (public.is_owner());

CREATE POLICY "members read their tenant settings"
ON public.tenant_settings FOR SELECT TO authenticated
USING (tenant_id = public.current_tenant_id());

CREATE POLICY "members insert their tenant settings"
ON public.tenant_settings FOR INSERT TO authenticated
WITH CHECK (tenant_id = public.current_tenant_id());

CREATE POLICY "members update their tenant settings"
ON public.tenant_settings FOR UPDATE TO authenticated
USING (tenant_id = public.current_tenant_id())
WITH CHECK (tenant_id = public.current_tenant_id());

GRANT SELECT ON public.tenants TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tenant_memberships TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tenant_settings TO authenticated;
