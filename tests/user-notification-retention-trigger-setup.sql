CREATE TABLE public.user_notifications (
  id uuid PRIMARY KEY,
  push_sent_at timestamptz,
  push_attempt_count integer NOT NULL DEFAULT 0,
  push_next_attempt_at timestamptz
);

CREATE FUNCTION public.trim_user_notification_history()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;
CREATE FUNCTION public.prune_user_notification_history()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;
CREATE FUNCTION public.preserve_user_notification_event_key()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN COALESCE(NEW, OLD); END; $$;

CREATE TRIGGER trim_user_notification_history_after_write
AFTER UPDATE OF push_sent_at ON public.user_notifications
FOR EACH ROW EXECUTE FUNCTION public.trim_user_notification_history();
CREATE TRIGGER user_notifications_prune_history
AFTER INSERT OR UPDATE OF push_sent_at, push_attempt_count, push_next_attempt_at
ON public.user_notifications
FOR EACH ROW EXECUTE FUNCTION public.prune_user_notification_history();
CREATE TRIGGER user_notifications_preserve_event_key
BEFORE INSERT OR DELETE ON public.user_notifications
FOR EACH ROW EXECUTE FUNCTION public.preserve_user_notification_event_key();
