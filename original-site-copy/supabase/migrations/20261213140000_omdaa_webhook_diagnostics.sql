-- Minimal, secret-free delivery diagnostics for the account-wide Omdaa webhook.
-- Rows are written only by the service role and are never directly readable by clients.
create table if not exists public.omdaa_webhook_diagnostics (
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  body_bytes integer,
  signature_status text not null default 'not_checked',
  event_name text,
  payload_status text not null default 'not_checked',
  has_session_id boolean not null default false,
  session_match_status text not null default 'not_checked',
  session_tenant_id uuid,
  persistence_status text not null default 'not_attempted',
  queue_status text not null default 'not_attempted',
  response_status integer,
  error_code text,
  is_test_event boolean not null default false
);

create index if not exists omdaa_webhook_diagnostics_received_idx
  on public.omdaa_webhook_diagnostics (received_at desc);
create index if not exists omdaa_webhook_diagnostics_tenant_received_idx
  on public.omdaa_webhook_diagnostics (session_tenant_id, received_at desc);

alter table public.omdaa_webhook_diagnostics enable row level security;
revoke all on table public.omdaa_webhook_diagnostics from public, anon, authenticated;
grant select, insert, update, delete on table public.omdaa_webhook_diagnostics to service_role;
grant usage, select on sequence public.omdaa_webhook_diagnostics_id_seq to service_role;
