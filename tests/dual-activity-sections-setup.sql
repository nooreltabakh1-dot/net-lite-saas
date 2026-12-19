CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS auth;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb);
CREATE TABLE auth.mfa_factors(user_id uuid NOT NULL, factor_type text NOT NULL, status text NOT NULL);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $fn$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$fn$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $fn$
  SELECT coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated')
$fn$;
-- Minimal placeholder needed by the baseline tenant RLS policies.
-- The feature migration replaces it with selected-membership resolution.
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid LANGUAGE sql STABLE AS $fn$
  SELECT NULL::uuid
$fn$;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT EXECUTE ON FUNCTION auth.uid(), auth.jwt() TO authenticated;
CREATE TABLE public.tenants(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'trial',
  suspension_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.tenant_memberships(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tenant_memberships_user_id_key UNIQUE(user_id),
  UNIQUE(tenant_id,user_id)
);
CREATE TABLE public.tenant_settings(
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  business_name text NOT NULL DEFAULT 'Net Lite'
);
CREATE TABLE public.assistant_settings(
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id),
  model text NOT NULL DEFAULT 'gemini-3.1-flash-lite',
  encrypted_api_key text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  tenant_id uuid
);
CREATE TABLE public.customers(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL
);
CREATE TABLE public.tenant_whatsapp_sessions(
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  omdaa_session_id text NOT NULL UNIQUE,
  connection_status text NOT NULL DEFAULT 'created',
  connected_phone text,
  connected_name text,
  last_connected_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.user_roles(user_id uuid NOT NULL REFERENCES auth.users(id), role text NOT NULL);
CREATE TABLE public.platform_account_links(user_a_id uuid NOT NULL, user_b_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.platform_release_settings(id boolean PRIMARY KEY DEFAULT true, test_tenant_id uuid);
CREATE TABLE public.platform_subscriptions(
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
  status text NOT NULL,
  customer_limit integer NOT NULL DEFAULT 10,
  starts_at timestamptz,
  ends_at timestamptz,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Match the production tenant-membership trigger from the current 30-day / 100-customer trial migration.
CREATE OR REPLACE FUNCTION public.start_new_merchant_premium_trial()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF NEW.role <> 'owner' OR NEW.status <> 'active' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=NEW.user_id AND ur.role='owner') THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id=NEW.tenant_id AND t.status='active') THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.platform_subscriptions(
    tenant_id,customer_limit,status,trial_started_at,trial_ends_at,updated_at
  ) VALUES (
    NEW.tenant_id,100,'free',now(),now()+interval '30 days',now()
  ) ON CONFLICT (tenant_id) DO NOTHING;
  RETURN NEW;
END;
$fn$;
CREATE TRIGGER trg_start_new_merchant_premium_trial
AFTER INSERT ON public.tenant_memberships
FOR EACH ROW EXECUTE FUNCTION public.start_new_merchant_premium_trial();
CREATE OR REPLACE FUNCTION public.platform_free_mode_enabled() RETURNS boolean LANGUAGE sql STABLE AS $fn$ SELECT false $fn$;
CREATE TABLE public.tenant_account_deletion_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid, status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.merchant_issue_reports(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  submitted_by uuid NOT NULL,
  issue_description text NOT NULL,
  issue_location text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.tenant_section_requests(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  requested_section text NOT NULL CHECK(requested_section='we'),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  merchant_note text NOT NULL DEFAULT '',
  admin_note text NOT NULL DEFAULT '',
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  created_tenant_id uuid REFERENCES public.tenants(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION public.is_owner() RETURNS boolean LANGUAGE sql STABLE AS $fn$
  SELECT coalesce(current_setting('test.is_owner', true), 'false') = 'true'
$fn$;
CREATE OR REPLACE FUNCTION public.has_role(p_user_id uuid, p_role text)
RETURNS boolean LANGUAGE sql STABLE AS $fn$
  SELECT p_role = 'owner'
    AND coalesce(current_setting('test.is_owner', true), 'false') = 'true'
$fn$;
CREATE OR REPLACE FUNCTION public.current_tenant_id() RETURNS uuid LANGUAGE sql STABLE AS $fn$
  SELECT NULL::uuid
$fn$;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
CREATE POLICY customers_selected_tenant_scope ON public.customers
  FOR ALL TO authenticated
  USING (tenant_id = public.current_tenant_id())
  WITH CHECK (tenant_id = public.current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customers TO authenticated;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members can view their tenant" ON public.tenants FOR SELECT TO authenticated
  USING (id = public.current_tenant_id() OR public.is_owner());
CREATE POLICY "users can view their own tenant membership" ON public.tenant_memberships FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner());
GRANT SELECT ON public.tenants, public.tenant_memberships TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tenant_settings TO authenticated;
INSERT INTO auth.users(id) VALUES
 ('10000000-0000-0000-0000-000000000001'),
 ('10000000-0000-0000-0000-000000000002');
INSERT INTO public.tenants(id,name,slug,status) VALUES
 ('20000000-0000-0000-0000-000000000001','اتصالات','etisalat-1','active'),
 ('20000000-0000-0000-0000-000000000002','نشاط تاجر آخر','merchant-2','active');
INSERT INTO public.tenant_memberships(tenant_id,user_id,role,status) VALUES
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','owner','active'),
 ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','owner','active');
INSERT INTO public.tenant_settings(tenant_id,business_name) VALUES
 ('20000000-0000-0000-0000-000000000001','اتصالات'),
 ('20000000-0000-0000-0000-000000000002','نشاط تاجر آخر');
INSERT INTO public.customers(tenant_id,name) VALUES
 ('20000000-0000-0000-0000-000000000001','عميل اتصالات موجود');
INSERT INTO public.assistant_settings(owner_id,model,encrypted_api_key,tenant_id) VALUES
 ('10000000-0000-0000-0000-000000000001','gemini-3.1-flash-lite','ciphertext:keep-exactly','20000000-0000-0000-0000-000000000001');
INSERT INTO public.tenant_whatsapp_sessions(tenant_id,omdaa_session_id,connection_status,connected_phone,connected_name,last_connected_at) VALUES
 ('20000000-0000-0000-0000-000000000001','omdaa-existing-session','connected','201000000000','Existing WhatsApp',now());
