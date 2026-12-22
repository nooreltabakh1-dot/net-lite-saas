-- Every hit on the FCM token registration route, for diagnosing app registration.
-- Never stores a token, cookie value or bearer value: names and booleans only.
create table if not exists public.push_registration_attempts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  http_status integer not null,
  outcome text not null,
  has_cookie boolean not null default false,
  cookie_names text[] not null default '{}',
  has_bearer boolean not null default false,
  user_agent text,
  error_message text
);

create index if not exists push_registration_attempts_created_at_idx
  on public.push_registration_attempts (created_at desc);

alter table public.push_registration_attempts enable row level security;
revoke all on public.push_registration_attempts from anon, authenticated;
grant all on public.push_registration_attempts to service_role;
