-- Add trusted-IP throttling for deleted-account support and lower its global cap.
-- The fingerprint reuses the existing private tenant-application counter table with
-- a distinct HMAC input namespace, so the two endpoints never share IP buckets.

CREATE OR REPLACE FUNCTION public.consume_account_access_support_ip_rate_limit(p_ip_fingerprint text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_attempts integer;
BEGIN
  IF p_ip_fingerprint IS NULL OR p_ip_fingerprint !~ '^[0-9a-f]{64} AS current_limit (
    ip_fingerprint, window_started_at, attempts, updated_at
  ) VALUES (p_ip_fingerprint, v_now, 1, v_now)
  ON CONFLICT (ip_fingerprint) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_limit.window_started_at <= v_now - interval '1 hour' THEN v_now
      ELSE current_limit.window_started_at
    END,
    attempts = CASE
      WHEN current_limit.window_started_at <= v_now - interval '1 hour' THEN 1
      ELSE current_limit.attempts + 1
    END,
    updated_at = v_now
  RETURNING attempts INTO v_attempts;

  RETURN v_attempts <= 4;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_account_access_support_ip_rate_limit(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_account_access_support_ip_rate_limit(text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.submit_account_access_support(
  p_name text,
  p_email text,
  p_message text,
  p_account_status text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_name text := btrim(coalesce(p_name, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_message text := btrim(coalesce(p_message, ''));
  v_id uuid;
  v_global_attempts bigint;
BEGIN
  IF char_length(v_name) < 2 OR char_length(v_name) > 100 THEN
    RAISE EXCEPTION 'اكتب اسمًا صحيحًا من حرفين إلى 100 حرف.';
  END IF;
  IF char_length(v_email) < 5 OR char_length(v_email) > 254
     OR v_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' THEN
    RAISE EXCEPTION 'اكتب بريدًا إلكترونيًا صحيحًا.';
  END IF;
  IF char_length(v_message) < 5 OR char_length(v_message) > 3000 THEN
    RAISE EXCEPTION 'اكتب رسالة من 5 إلى 3000 حرف.';
  END IF;
  IF p_account_status IS NULL OR p_account_status <> 'deleted' THEN
    RAISE EXCEPTION 'حالة الحساب غير صحيحة.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_email, 0));

  IF (
    SELECT count(*)
    FROM public.account_access_support_messages m
    WHERE lower(m.contact_email) = v_email
      AND m.created_at > now() - interval '1 hour'
  ) >= 3 THEN
    RAISE EXCEPTION 'تم إرسال عدة رسائل من هذا البريد مؤخرًا. حاول مرة أخرى بعد قليل.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('account-access-support-global', 0));
  SELECT count(*) INTO v_global_attempts
  FROM public.account_access_support_messages m
  WHERE m.created_at > now() - interval '1 hour';

  IF v_global_attempts >= 12 THEN
    RAISE EXCEPTION 'تم تجاوز الحد الإجمالي لرسائل الدعم مؤخرًا. حاول مرة أخرى بعد قليل.';
  END IF;

  INSERT INTO public.account_access_support_messages (
    contact_name, contact_email, account_status, message
  ) VALUES (
    v_name, v_email, p_account_status, v_message
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_account_access_support(text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_account_access_support(text, text, text, text)
  TO service_role;
 THEN
    RAISE EXCEPTION 'Invalid support rate limit fingerprint' USING ERRCODE = '22023';
  END IF;

  DELETE FROM private.tenant_application_rate_limits
  WHERE window_started_at < v_now - interval '24 hours';

  INSERT INTO private.tenant_application_rate_limits AS current_limit (
    ip_fingerprint, window_started_at, attempts, updated_at
  ) VALUES (p_ip_fingerprint, v_now, 1, v_now)
  ON CONFLICT (ip_fingerprint) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_limit.window_started_at <= v_now - interval '1 hour' THEN v_now
      ELSE current_limit.window_started_at
    END,
    attempts = CASE
      WHEN current_limit.window_started_at <= v_now - interval '1 hour' THEN 1
      ELSE current_limit.attempts + 1
    END,
    updated_at = v_now
  RETURNING attempts INTO v_attempts;

  RETURN v_attempts <= 4;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_account_access_support_ip_rate_limit(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_account_access_support_ip_rate_limit(text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.submit_account_access_support(
  p_name text,
  p_email text,
  p_message text,
  p_account_status text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_name text := btrim(coalesce(p_name, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_message text := btrim(coalesce(p_message, ''));
  v_id uuid;
  v_global_attempts bigint;
BEGIN
  IF char_length(v_name) < 2 OR char_length(v_name) > 100 THEN
    RAISE EXCEPTION 'اكتب اسمًا صحيحًا من حرفين إلى 100 حرف.';
  END IF;
  IF char_length(v_email) < 5 OR char_length(v_email) > 254
     OR v_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' THEN
    RAISE EXCEPTION 'اكتب بريدًا إلكترونيًا صحيحًا.';
  END IF;
  IF char_length(v_message) < 5 OR char_length(v_message) > 3000 THEN
    RAISE EXCEPTION 'اكتب رسالة من 5 إلى 3000 حرف.';
  END IF;
  IF p_account_status IS NULL OR p_account_status <> 'deleted' THEN
    RAISE EXCEPTION 'حالة الحساب غير صحيحة.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_email, 0));

  IF (
    SELECT count(*)
    FROM public.account_access_support_messages m
    WHERE lower(m.contact_email) = v_email
      AND m.created_at > now() - interval '1 hour'
  ) >= 3 THEN
    RAISE EXCEPTION 'تم إرسال عدة رسائل من هذا البريد مؤخرًا. حاول مرة أخرى بعد قليل.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('account-access-support-global', 0));
  SELECT count(*) INTO v_global_attempts
  FROM public.account_access_support_messages m
  WHERE m.created_at > now() - interval '1 hour';

  IF v_global_attempts >= 12 THEN
    RAISE EXCEPTION 'تم تجاوز الحد الإجمالي لرسائل الدعم مؤخرًا. حاول مرة أخرى بعد قليل.';
  END IF;

  INSERT INTO public.account_access_support_messages (
    contact_name, contact_email, account_status, message
  ) VALUES (
    v_name, v_email, p_account_status, v_message
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_account_access_support(text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_account_access_support(text, text, text, text)
  TO service_role;
