-- Fresh Omdaa webhook receiver (v2). Stores verified full request bodies.
create table if not exists public.omdaa_webhook_events_v2 (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  event text not null,
  event_timestamp timestamptz not null,
  user_id text not null,
  session_id text not null,
  event_data jsonb not null,
  raw_body text not null,
  received_at timestamptz not null default now()
);

create index if not exists omdaa_webhook_events_v2_event_received_idx
  on public.omdaa_webhook_events_v2 (event, received_at desc);
create index if not exists omdaa_webhook_events_v2_session_received_idx
  on public.omdaa_webhook_events_v2 (session_id, received_at desc);

alter table public.omdaa_webhook_events_v2 enable row level security;
revoke all on table public.omdaa_webhook_events_v2 from public, anon, authenticated;
grant select, insert on table public.omdaa_webhook_events_v2 to service_role;
