-- Keep one notification per recipient/category/event, including concurrent requests.
-- Existing production data was checked for duplicate event IDs before adding this index.
CREATE UNIQUE INDEX IF NOT EXISTS user_notifications_event_dedupe_idx
  ON public.user_notifications (
    recipient_user_id,
    category,
    (payload ->> 'eventId')
  )
  WHERE payload ? 'eventId'
    AND jsonb_typeof(payload -> 'eventId') = 'string';
