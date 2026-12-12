-- Keep only the five newest completed/in-app notification history rows per
-- recipient and audience scope. In-flight Push rows are retained until delivery
-- finishes so bounded retry processing is never broken by history cleanup.

CREATE OR REPLACE FUNCTION public.trim_user_notification_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.user_notifications AS old
  WHERE old.id IN (
    SELECT ranked.id
    FROM (
      SELECT n.id,
             row_number() OVER (ORDER BY n.created_at DESC, n.id DESC) AS position
      FROM public.user_notifications AS n
      WHERE n.recipient_user_id = NEW.recipient_user_id
        AND n.tenant_id IS NOT DISTINCT FROM NEW.tenant_id
        AND n.audience = NEW.audience
        AND (
          n.push_sent_at IS NOT NULL
          OR n.category IN ('invoice_created', 'customer_activity', 'line_activity')
          -- The Push retry worker never retries notifications older than 24 hours.
          OR n.created_at < now() - interval '24 hours'
        )
    ) AS ranked
    WHERE ranked.position > 5
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trim_user_notification_history() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trim_user_notification_history_after_write
  ON public.user_notifications;

CREATE TRIGGER trim_user_notification_history_after_write
AFTER INSERT OR UPDATE OF push_sent_at
ON public.user_notifications
FOR EACH ROW
EXECUTE FUNCTION public.trim_user_notification_history();

-- Apply the same retention rule to existing completed/in-app history.
-- Pending Push rows are deliberately preserved for reliable delivery retries.
DELETE FROM public.user_notifications AS old
WHERE old.id IN (
  SELECT ranked.id
  FROM (
    SELECT n.id,
           row_number() OVER (
             PARTITION BY n.recipient_user_id, n.tenant_id, n.audience
             ORDER BY n.created_at DESC, n.id DESC
           ) AS position
    FROM public.user_notifications AS n
    WHERE n.push_sent_at IS NOT NULL
       OR n.category IN ('invoice_created', 'customer_activity', 'line_activity')
       OR n.created_at < now() - interval '24 hours'
  ) AS ranked
  WHERE ranked.position > 5
);
