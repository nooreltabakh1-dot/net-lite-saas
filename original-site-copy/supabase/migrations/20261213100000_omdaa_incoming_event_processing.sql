-- Include Omdaa's current message.incoming event in durable deduplication and queue scans.
drop index if exists public.omdaa_webhook_events_v2_session_message_uidx;
create unique index omdaa_webhook_events_v2_session_message_uidx
  on public.omdaa_webhook_events_v2 (session_id, provider_message_id)
  where event in ('message.incoming', 'message.received')
    and session_id is not null and provider_message_id is not null;

drop index if exists public.omdaa_webhook_events_v2_pending_idx;
create index omdaa_webhook_events_v2_pending_idx
  on public.omdaa_webhook_events_v2 (received_at)
  where event in ('message.incoming', 'message.received')
    and processing_status in ('received','queued','failed');
