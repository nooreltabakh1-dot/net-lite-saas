-- The newer prune trigger keeps the single latest visible notification
-- while preserving in-flight Push retries. The earlier five-row trigger is
-- redundant and performs a second history scan/deletion on the same writes.
DROP TRIGGER IF EXISTS trim_user_notification_history_after_write
  ON public.user_notifications;
DROP FUNCTION IF EXISTS public.trim_user_notification_history();
