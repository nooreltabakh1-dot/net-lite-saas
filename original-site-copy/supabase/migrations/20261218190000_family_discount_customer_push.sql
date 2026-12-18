-- Customer-owned Web Push subscriptions for family discount expiry reminders.
-- This migration is committed to the feature branch only; it is not applied to production.

alter table public.tenant_settings
  add column if not exists family_discount_push_enabled boolean not null default false;

create table if not exists public.family_discount_push_tokens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  customer_id uuid not null,
  group_number text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint family_discount_push_tokens_tenant_customer_fkey
    foreign key (tenant_id, customer_id)
    references public.customers(tenant_id, id) on delete cascade
);

create index if not exists family_discount_push_tokens_lookup_idx
  on public.family_discount_push_tokens (tenant_id, customer_id, group_number)
  where revoked_at is null;

create table if not exists public.family_discount_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  customer_id uuid not null,
  group_number text not null,
  endpoint text not null,
  p256dh text not null,
  auth_secret text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint family_discount_push_subscriptions_endpoint_scope_unique
    unique (tenant_id, customer_id, group_number, endpoint),
  constraint family_discount_push_subscriptions_tenant_customer_fkey
    foreign key (tenant_id, customer_id)
    references public.customers(tenant_id, id) on delete cascade
);

create index if not exists family_discount_push_subscriptions_scope_idx
  on public.family_discount_push_subscriptions (tenant_id, group_number, customer_id)
  where enabled = true;

create table if not exists public.family_discount_push_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  customer_id uuid not null,
  group_number text not null,
  expiry_date date not null,
  reminder_date date not null,
  state text not null default 'pending'
    check (state in ('pending', 'sending', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint family_discount_push_deliveries_tenant_customer_fkey
    foreign key (tenant_id, customer_id)
    references public.customers(tenant_id, id) on delete cascade,
  constraint family_discount_push_deliveries_once_per_day
    unique (tenant_id, customer_id, group_number, expiry_date, reminder_date)
);

create index if not exists family_discount_push_deliveries_due_idx
  on public.family_discount_push_deliveries (next_attempt_at, created_at)
  where state in ('pending', 'failed');

-- These tables contain bearer-token hashes and browser endpoint credentials.
-- Only trusted server code using the service role may access them.
alter table public.family_discount_push_tokens enable row level security;
alter table public.family_discount_push_subscriptions enable row level security;
alter table public.family_discount_push_deliveries enable row level security;

revoke all on public.family_discount_push_tokens from anon, authenticated;
revoke all on public.family_discount_push_subscriptions from anon, authenticated;
revoke all on public.family_discount_push_deliveries from anon, authenticated;
grant all on public.family_discount_push_tokens to service_role;
grant all on public.family_discount_push_subscriptions to service_role;
grant all on public.family_discount_push_deliveries to service_role;
