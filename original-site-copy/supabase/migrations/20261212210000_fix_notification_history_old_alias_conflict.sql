-- Avoid colliding with PL/pgSQL's special OLD trigger record.
-- Keep the existing retention behavior and pending-Push safeguards unchanged.

CREATE OR REPLACE FUNCTION public.trim_user_notification_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.user_notifications AS notification_to_delete
  WHERE notification_to_delete.id IN (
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
          OR n.created_at < now() - interval '24 hours'
        )
    ) AS ranked
    WHERE ranked.position > 5
  );

  RETURN NEW;
END;
$$;
