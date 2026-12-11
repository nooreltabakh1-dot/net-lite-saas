-- The platform owner is not a merchant: never record its legacy tenant as online,
-- and never include it in merchant announcement audiences.
CREATE OR REPLACE FUNCTION public.record_tenant_presence()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_tenant_id uuid;
BEGIN
  IF auth.uid() IS NULL OR public.is_owner() THEN
    RETURN;
  END IF;

  v_tenant_id := public.current_tenant_id();
  IF v_tenant_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.tenants t
    WHERE t.id = v_tenant_id AND t.status IN ('active', 'trial')
      AND t.id <> public.platform_owner_tenant_id()
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.platform_tenant_presence (tenant_id, last_seen_at)
  VALUES (v_tenant_id, now())
  ON CONFLICT (tenant_id)
  DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;
END;
$function$;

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
      AND t.id <> public.platform_owner_tenant_id()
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
    AND t.status = 'active'
    AND t.id <> public.platform_owner_tenant_id();

  RETURN QUERY SELECT v_announcement_id, v_recipient_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.send_platform_announcement(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_platform_announcement(text, text) TO authenticated;
