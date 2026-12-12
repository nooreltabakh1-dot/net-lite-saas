-- Store a new merchant's browser push subscription until their application is approved.
create table if not exists public.pending_application_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null unique references public.tenant_applications(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_secret text not null,
  expiration_time bigint,
  user_agent text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days')
);

create index if not exists pending_application_push_subscriptions_expiry_idx
  on public.pending_application_push_subscriptions (expires_at);

alter table public.pending_application_push_subscriptions enable row level security;
revoke all on public.pending_application_push_subscriptions from public, anon, authenticated;
grant all on public.pending_application_push_subscriptions to service_role;
