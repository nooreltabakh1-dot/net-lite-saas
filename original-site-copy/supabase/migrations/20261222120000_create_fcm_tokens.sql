-- Android push tokens for the native app (FCM HTTP v1).
create table if not exists public.fcm_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token text not null,
  platform text not null default 'android',
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fcm_tokens_token_key unique (token)
);

create index if not exists fcm_tokens_user_id_idx on public.fcm_tokens (user_id);

alter table public.fcm_tokens enable row level security;
revoke all on public.fcm_tokens from anon, authenticated;
grant all on public.fcm_tokens to service_role;
