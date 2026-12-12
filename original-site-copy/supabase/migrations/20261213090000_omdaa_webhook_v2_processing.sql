-- Durable, tenant-scoped processing state for the isolated Omdaa v2 receiver.
alter table public.omdaa_webhook_events_v2
  add column if not exists provider_message_id text,
  add column if not exists processing_status text not null default 'received',
  add column if not exists processing_attempts integer not null default 0,
  add column if not exists processing_started_at timestamptz,
  add column if not exists processed_at timestamptz,
  add column if not exists last_error text;

alter table public.omdaa_webhook_events_v2
  drop constraint if exists omdaa_webhook_events_v2_processing_status_check;
alter table public.omdaa_webhook_events_v2
  add constraint omdaa_webhook_events_v2_processing_status_check
  check (processing_status in ('received','queued','processing','sending','replied','ignored','failed','send_uncertain'));

create unique index if not exists omdaa_webhook_events_v2_session_message_uidx
  on public.omdaa_webhook_events_v2 (session_id, provider_message_id)
  where event = 'message.received' and session_id is not null and provider_message_id is not null;

create index if not exists omdaa_webhook_events_v2_pending_idx
  on public.omdaa_webhook_events_v2 (received_at)
  where event = 'message.received' and processing_status in ('received','queued','failed');

grant select, insert, update on table public.omdaa_webhook_events_v2 to service_role;
