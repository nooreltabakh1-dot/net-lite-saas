DO $$
DECLARE
  prune_definition text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.user_notifications'::regclass
      AND tgname = 'trim_user_notification_history_after_write'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Obsolete five-row notification cleanup trigger still exists';
  END IF;

  IF to_regprocedure('public.trim_user_notification_history()') IS NOT NULL THEN
    RAISE EXCEPTION 'Obsolete five-row notification cleanup function still exists';
  END IF;

  SELECT pg_get_triggerdef(t.oid)
    INTO prune_definition
  FROM pg_trigger t
  WHERE t.tgrelid = 'public.user_notifications'::regclass
    AND t.tgname = 'user_notifications_prune_history'
    AND NOT t.tgisinternal;

  IF prune_definition IS NULL
     OR prune_definition NOT ILIKE '%push_sent_at%'
     OR prune_definition NOT ILIKE '%push_attempt_count%'
     OR prune_definition NOT ILIKE '%push_next_attempt_at%' THEN
    RAISE EXCEPTION 'Latest notification cleanup trigger is missing or does not cover delivery state changes';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.user_notifications'::regclass
      AND tgname = 'user_notifications_preserve_event_key'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Notification event idempotency trigger must remain enabled';
  END IF;
END;
$$;
