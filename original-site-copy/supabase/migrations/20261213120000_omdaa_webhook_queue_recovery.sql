-- Persist the last queue enqueue attempt so scheduled recovery can safely
-- re-enqueue durable Omdaa events after Cloudflare queue retries are exhausted.
alter table public.omdaa_webhook_events_v2
  add column if not exists queue_last_enqueued_at timestamptz;

create index if not exists omdaa_webhook_events_v2_queue_recovery_idx
  on public.omdaa_webhook_events_v2 (received_at, queue_last_enqueued_at)
  where event in ('message.incoming', 'message.received', 'session.connected', 'session.disconnected')
    and processing_status in ('received', 'queued', 'failed', 'processing');

grant select, update on table public.omdaa_webhook_events_v2 to service_role;
