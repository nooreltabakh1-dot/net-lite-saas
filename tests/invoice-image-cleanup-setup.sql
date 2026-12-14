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
create trigger invoices_remember_delete_trg
after delete on public.invoices
for each row execute function public.invoices_remember_delete();
