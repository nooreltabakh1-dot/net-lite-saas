create extension if not exists pgcrypto;

create table public.invoice_image_cleanup_queue (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  path text not null,
  created_at timestamptz not null default now()
);
create table public.invoice_skips (
  subscription_id uuid not null,
  billing_period text not null,
  unique (subscription_id, billing_period)
);
create table public.customers (
  id uuid primary key,
  tenant_id uuid not null
);
create table public.subscriptions (
  id uuid primary key,
  tenant_id uuid not null,
  customer_id uuid not null references public.customers(id) on delete cascade
);
create table public.invoices (
  id uuid primary key,
  tenant_id uuid not null,
  customer_id uuid not null references public.customers(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  billing_period text,
  image_path text
);

-- Minimal Supabase roles and legacy client RPCs needed to test the server-only migration.
DO $roles$
BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$roles$;
DO $roles$
BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$roles$;
DO $roles$
BEGIN
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$roles$;

CREATE SCHEMA IF NOT EXISTS private;
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '90000000-0000-0000-0000-000000000001'::uuid $$;

ALTER TABLE public.invoice_image_cleanup_queue ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant admins read invoice image cleanup queue"
  ON public.invoice_image_cleanup_queue FOR SELECT TO authenticated USING (true);
CREATE POLICY "tenant admins delete invoice image cleanup queue"
  ON public.invoice_image_cleanup_queue FOR DELETE TO authenticated USING (true);
GRANT SELECT, DELETE ON public.invoice_image_cleanup_queue TO authenticated;
