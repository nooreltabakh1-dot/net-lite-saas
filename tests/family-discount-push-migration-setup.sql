\set ON_ERROR_STOP on
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE public.tenants (id uuid PRIMARY KEY);
CREATE TABLE public.customers (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active',
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE public.tenant_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
  business_name text
);

-- Seed an existing merchant before migrations to verify the new default migration backfills it.
INSERT INTO public.tenants(id) VALUES ('10000000-0000-0000-0000-000000000001');
INSERT INTO public.tenant_settings(tenant_id,business_name)
VALUES ('10000000-0000-0000-0000-000000000001','Existing merchant');
