-- Make platform announcement submission idempotent across client/network retries.
-- Existing campaigns keep request_id = NULL and are not modified or re-sent.

ALTER TABLE public.platform_announcements
  ADD COLUMN request_id uuid;

CREATE UNIQUE INDEX platform_announcements_request_id_uidx
  ON public.platform_announcements (request_id);

CREATE OR REPLACE FUNCTION public.send_platform_announcement(
  p_title text,
  p_body text,
  p_request_id uuid
)
RETURNS TABLE(announcement_id uuid, recipient_count integer, created boolean)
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
  v_existing public.platform_announcements%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR NOT public.is_owner() THEN
    RAISE EXCEPTION 'Only the single platform owner may send platform announcements.'
      USING ERRCODE = '42501';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'An idempotency request ID is required.'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(v_title) < 3 OR char_length(v_title) > 160 THEN
    RAISE EXCEPTION 'Announcement title must contain between 3 and 160 characters.'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(v_body) < 5 OR char_length(v_body) > 3000 THEN
    RAISE EXCEPTION 'Announcement body must contain between 5 and 3000 characters.'
      USING ERRCODE = '22023';
  END IF;

  -- Return an already committed request before checking today's recipient set.
  -- A retry must remain successful even if all target tenants became inactive.
  SELECT *
    INTO v_existing
  FROM public.platform_announcements
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.created_by IS DISTINCT FROM v_actor
      OR v_existing.title IS DISTINCT FROM v_title
      OR v_existing.body IS DISTINCT FROM v_body THEN
      RAISE EXCEPTION 'This request ID was already used for a different announcement.'
        USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    SELECT v_existing.id, v_existing.recipient_count, false;
    RETURN;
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
      AND t.id IS DISTINCT FROM public.platform_owner_tenant_id()
  ) recipients;

  IF v_recipient_count = 0 THEN
    RAISE EXCEPTION 'There are no active merchant owners to receive this announcement.'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.platform_announcements (
    request_id, title, body, created_by, recipient_count
  )
  VALUES (
    p_request_id, v_title, v_body, v_actor, v_recipient_count
  )
  ON CONFLICT (request_id) DO NOTHING
  RETURNING id INTO v_announcement_id;

  IF v_announcement_id IS NULL THEN
    -- A concurrent request with the same key waits for the first transaction.
    -- Once it commits, this returns that campaign instead of creating another.
    SELECT *
      INTO v_existing
    FROM public.platform_announcements
    WHERE request_id = p_request_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'The existing announcement request could not be recovered.';
    END IF;

    IF v_existing.created_by IS DISTINCT FROM v_actor
      OR v_existing.title IS DISTINCT FROM v_title
      OR v_existing.body IS DISTINCT FROM v_body THEN
      RAISE EXCEPTION 'This request ID was already used for a different announcement.'
        USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    SELECT v_existing.id, v_existing.recipient_count, false;
    RETURN;
  END IF;

  INSERT INTO public.user_notifications (
    recipient_user_id,
    tenant_id,
    audience,
    category,
    title,
    body,
    payload,
    push_next_attempt_at
  )
  SELECT DISTINCT
    tm.user_id,
    tm.tenant_id,
    'merchant',
    'platform_announcement',
    v_title,
    v_body,
    jsonb_build_object('announcementId', v_announcement_id),
    now()
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.role = 'owner'
    AND tm.status = 'active'
    AND t.status = 'active'
    AND t.id IS DISTINCT FROM public.platform_owner_tenant_id();

  RETURN QUERY
  SELECT v_announcement_id, v_recipient_count, true;
END;
$function$;

REVOKE ALL ON FUNCTION public.send_platform_announcement(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_platform_announcement(text, text, uuid) TO authenticated;

-- Keep the existing two-argument RPC available while old application bundles
-- are still running. New code always supplies a stable request ID.
CREATE OR REPLACE FUNCTION public.send_platform_announcement(p_title text, p_body text)
RETURNS TABLE(announcement_id uuid, recipient_count integer)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT result.announcement_id, result.recipient_count
  FROM public.send_platform_announcement(p_title, p_body, pg_catalog.gen_random_uuid()) AS result;
$function$;

REVOKE ALL ON FUNCTION public.send_platform_announcement(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_platform_announcement(text, text) TO authenticated;
