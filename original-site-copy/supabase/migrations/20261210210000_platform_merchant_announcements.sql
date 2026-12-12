-- Owner-created platform announcements delivered to active merchant owners' in-app notification history.
-- These are inbox announcements only: this migration does not trigger Push, WhatsApp, or email delivery.

ALTER TABLE public.user_notifications
  DROP CONSTRAINT IF EXISTS user_notifications_category_check;

ALTER TABLE public.user_notifications
  ADD CONSTRAINT user_notifications_category_check
  CHECK (category = ANY (ARRAY[
    'invoice_created',
    'subscription_status',
    'subscription_reminder',
    'customer_activity',
    'line_activity',
    'whatsapp_status',
    'merchant_application',
    'subscription_request',
    'capacity_request',
    'problem_report',
    'payment_proof',
    'platform_announcement'
  ]::text[]));

-- Allow each authenticated recipient to update only the read timestamp.
-- Existing RLS policy still restricts updates to that user's own notification rows.
GRANT UPDATE (read_at) ON TABLE public.user_notifications TO authenticated;

CREATE TABLE IF NOT EXISTS public.platform_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 160),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 5 AND 3000),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  recipient_count integer NOT NULL DEFAULT 0 CHECK (recipient_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS platform_announcements_created_at_idx
  ON public.platform_announcements (created_at DESC);

ALTER TABLE public.platform_announcements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_announcements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.platform_announcements TO authenticated;

DROP POLICY IF EXISTS "platform owner reads announcements" ON public.platform_announcements;
CREATE POLICY "platform owner reads announcements"
  ON public.platform_announcements
  FOR SELECT
  TO authenticated
  USING (public.is_owner());

CREATE OR REPLACE FUNCTION public.prevent_platform_announcement_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  RAISE EXCEPTION 'Platform announcements are append-only.'
    USING ERRCODE = '42501';
END;
$function$;

REVOKE ALL ON FUNCTION public.prevent_platform_announcement_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS platform_announcements_append_only ON public.platform_announcements;
CREATE TRIGGER platform_announcements_append_only
  BEFORE UPDATE OR DELETE ON public.platform_announcements
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_platform_announcement_mutation();

CREATE OR REPLACE FUNCTION public.send_platform_announcement(p_title text, p_body text)
RETURNS TABLE(announcement_id uuid, recipient_count integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_announcement_id uuid;
  v_recipient_count integer;
BEGIN
  IF v_actor IS NULL OR NOT public.is_owner() THEN
    RAISE EXCEPTION 'Only the single platform owner may send platform announcements.'
      USING ERRCODE = '42501';
  END IF;

  IF char_length(v_title) < 3 OR char_length(v_title) > 160 THEN
    RAISE EXCEPTION 'Announcement title must contain between 3 and 160 characters.'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(v_body) < 5 OR char_length(v_body) > 3000 THEN
    RAISE EXCEPTION 'Announcement body must contain between 5 and 3000 characters.'
      USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::integer
    INTO v_recipient_count
  FROM (
    SELECT DISTINCT tm.user_id, tm.tenant_id
    FROM public.tenant_memberships tm
    JOIN public.tenants t ON t.id = tm.tenant_id
    WHERE tm.role = 'owner'
      AND tm.status = 'active'
      AND t.status = 'active'
  ) recipients;

  IF v_recipient_count = 0 THEN
    RAISE EXCEPTION 'There are no active merchant owners to receive this announcement.'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.platform_announcements (title, body, created_by, recipient_count)
  VALUES (v_title, v_body, v_actor, v_recipient_count)
  RETURNING id INTO v_announcement_id;

  INSERT INTO public.user_notifications (
    recipient_user_id,
    tenant_id,
    audience,
    category,
    title,
    body,
    payload
  )
  SELECT DISTINCT
    tm.user_id,
    tm.tenant_id,
    'merchant',
    'platform_announcement',
    v_title,
    v_body,
    jsonb_build_object('announcementId', v_announcement_id)
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.role = 'owner'
    AND tm.status = 'active'
    AND t.status = 'active';

  RETURN QUERY SELECT v_announcement_id, v_recipient_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.send_platform_announcement(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_platform_announcement(text, text) TO authenticated;

-- Include campaign creation in the existing append-only owner audit log when that migration is present.
DO $block$
BEGIN
  IF to_regprocedure('public.record_platform_audit_event()') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS platform_announcements_audit ON public.platform_announcements';
    EXECUTE 'CREATE TRIGGER platform_announcements_audit
      AFTER INSERT ON public.platform_announcements
      FOR EACH ROW
      EXECUTE FUNCTION public.record_platform_audit_event()';
  END IF;
END;
$block$;
