-- Platform owner MFA enforcement and durable abuse controls.
-- The self-only has_role() RPC is needed by the browser to identify the
-- current owner before TOTP. Its implementation rejects every user_id other
-- than auth.uid(), so restoring authenticated execution does not expose role lookups.
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated;

-- This migration adds new objects and replaces only the owner-check/rate-limit
-- functions; existing migrations and triggers remain untouched.

CREATE OR REPLACE FUNCTION public.is_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT public.has_role(auth.uid(), 'owner')
    AND (auth.jwt() ->> 'aal') = 'aal2'
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(auth.jwt() -> 'amr', '[]'::jsonb)) AS auth_methods(method_claim)
      WHERE method_claim ->> 'method' = 'totp'
    )
    AND EXISTS (
      SELECT 1
      FROM auth.mfa_factors AS factor
      WHERE factor.user_id = auth.uid()
        AND factor.factor_type = 'totp'
        AND factor.status = 'verified'
    )
$function$;

-- A platform owner must never fall back into merchant scope when the
-- owner session is missing AAL2 or a verified TOTP factor.
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT tm.tenant_id
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.user_id = auth.uid()
    AND NOT public.has_role(auth.uid(), 'owner')
    AND tm.status = 'active'
    AND t.status = 'active'
  LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.current_user_tenant_status()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT t.status
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.user_id = auth.uid()
    AND NOT public.has_role(auth.uid(), 'owner')
    AND tm.status = 'active'
  LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.is_tenant_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.tenant_memberships tm
    JOIN public.tenants t ON t.id = tm.tenant_id
    WHERE tm.user_id = auth.uid()
      AND tm.status = 'active'
      AND tm.role IN ('owner', 'admin')
      AND t.status IN ('active', 'trial')
      AND NOT public.has_role(auth.uid(), 'owner')
  )
$function$;

-- Account-link listing is a SECURITY DEFINER RPC that can expose linked
-- account emails. Keep it unavailable to an owner session until AAL2 is met.
CREATE OR REPLACE FUNCTION public.list_linked_accounts()
RETURNS TABLE(
  user_id uuid,
  email text,
  display_name text,
  account_type text,
  business_name text,
  can_switch boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  WITH RECURSIVE linked_users(user_id) AS (
    SELECT CASE
      WHEN l.user_a_id = auth.uid() THEN l.user_b_id
      ELSE l.user_a_id
    END
    FROM public.platform_account_links l
    WHERE auth.uid() IS NOT NULL
      AND (l.user_a_id = auth.uid() OR l.user_b_id = auth.uid())

    UNION

    SELECT CASE
      WHEN l.user_a_id = linked.user_id THEN l.user_b_id
      ELSE l.user_a_id
    END
    FROM public.platform_account_links l
    JOIN linked_users linked
      ON l.user_a_id = linked.user_id OR l.user_b_id = linked.user_id
  )
  SELECT
    linked.user_id,
    u.email::text,
    coalesce(
      nullif(u.raw_user_meta_data ->> 'full_name', ''),
      nullif(u.raw_user_meta_data ->> 'name', ''),
      u.email
    )::text AS display_name,
    CASE WHEN EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = u.id AND ur.role = 'owner'
    ) THEN 'platform_owner' ELSE 'merchant' END::text AS account_type,
    (
      SELECT ts.business_name
      FROM public.tenant_memberships tm
      JOIN public.tenant_settings ts ON ts.tenant_id = tm.tenant_id
      WHERE tm.user_id = u.id AND tm.status = 'active'
      LIMIT 1
    )::text AS business_name,
    public.user_can_use_linked_accounts(u.id) AS can_switch
  FROM linked_users linked
  JOIN auth.users u ON u.id = linked.user_id
  WHERE linked.user_id <> auth.uid()
    AND (
      NOT EXISTS (
        SELECT 1 FROM public.user_roles caller_role
        WHERE caller_role.user_id = auth.uid() AND caller_role.role = 'owner'
      )
      OR (
        (auth.jwt() ->> 'aal') = 'aal2'
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(auth.jwt() -> 'amr', '[]'::jsonb)) AS auth_methods(method_claim)
      WHERE method_claim ->> 'method' = 'totp'
    )
        AND EXISTS (
          SELECT 1 FROM auth.mfa_factors factor
          WHERE factor.user_id = auth.uid()
            AND factor.factor_type = 'totp'
            AND factor.status = 'verified'
        )
      )
    )
  ORDER BY display_name, u.email;
$function$;

-- Do not disclose the platform owner's tenant identifier to an AAL1 session.
CREATE OR REPLACE FUNCTION public.platform_owner_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT tm.tenant_id
  FROM public.user_roles ur
  JOIN public.tenant_memberships tm ON tm.user_id = ur.user_id
  WHERE ur.user_id = auth.uid()
    AND ur.role = 'owner'
    AND tm.role = 'owner'
    AND tm.status = 'active'
    AND (auth.jwt() ->> 'aal') = 'aal2'
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(auth.jwt() -> 'amr', '[]'::jsonb)) AS auth_methods(method_claim)
      WHERE method_claim ->> 'method' = 'totp'
    )
    AND EXISTS (
      SELECT 1 FROM auth.mfa_factors factor
      WHERE factor.user_id = auth.uid()
        AND factor.factor_type = 'totp'
        AND factor.status = 'verified'
    )
  LIMIT 1
$function$;

-- Platform-wide ceiling for public merchant applications, in addition to the
-- existing trusted-IP limit of 5 requests per 15 minutes.
CREATE TABLE IF NOT EXISTS private.tenant_application_global_rate_limits (
  bucket_key text PRIMARY KEY CHECK (bucket_key = 'all'),
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE private.tenant_application_global_rate_limits
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.tenant_application_global_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.consume_tenant_application_rate_limit(p_ip_fingerprint text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_ip_attempts integer;
  v_global_attempts integer;
BEGIN
  IF p_ip_fingerprint IS NULL OR p_ip_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid rate limit fingerprint' USING ERRCODE = '22023';
  END IF;

  DELETE FROM private.tenant_application_rate_limits
  WHERE window_started_at < v_now - interval '24 hours';

  INSERT INTO private.tenant_application_rate_limits AS current_limit (
    ip_fingerprint, window_started_at, attempts, updated_at
  ) VALUES (p_ip_fingerprint, v_now, 1, v_now)
  ON CONFLICT (ip_fingerprint) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_limit.window_started_at <= v_now - interval '15 minutes' THEN v_now
      ELSE current_limit.window_started_at
    END,
    attempts = CASE
      WHEN current_limit.window_started_at <= v_now - interval '15 minutes' THEN 1
      ELSE LEAST(current_limit.attempts + 1, 6)
    END,
    updated_at = v_now
  RETURNING attempts INTO v_ip_attempts;

  IF v_ip_attempts > 5 THEN
    RETURN false;
  END IF;

  INSERT INTO private.tenant_application_global_rate_limits AS current_limit (
    bucket_key, window_started_at, attempts, updated_at
  ) VALUES ('all', v_now, 1, v_now)
  ON CONFLICT (bucket_key) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_limit.window_started_at <= v_now - interval '1 hour' THEN v_now
      ELSE current_limit.window_started_at
    END,
    attempts = CASE
      WHEN current_limit.window_started_at <= v_now - interval '1 hour' THEN 1
      ELSE LEAST(current_limit.attempts + 1, 61)
    END,
    updated_at = v_now
  RETURNING attempts INTO v_global_attempts;

  RETURN v_global_attempts <= 60;
END;
$function$;
REVOKE ALL ON FUNCTION public.consume_tenant_application_rate_limit(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_tenant_application_rate_limit(text)
  TO service_role;

-- Per-user assistant limit: 60 requests per rolling 10-minute window.
CREATE TABLE IF NOT EXISTS private.assistant_chat_rate_limits (
  user_id uuid PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE private.assistant_chat_rate_limits
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.assistant_chat_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.consume_assistant_chat_rate_limit(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_attempts integer;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User id is required' USING ERRCODE = '22023';
  END IF;

  DELETE FROM private.assistant_chat_rate_limits
  WHERE updated_at < v_now - interval '24 hours';

  INSERT INTO private.assistant_chat_rate_limits AS current_limit (
    user_id, window_started_at, attempts, updated_at
  ) VALUES (p_user_id, v_now, 1, v_now)
  ON CONFLICT (user_id) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_limit.window_started_at <= v_now - interval '10 minutes' THEN v_now
      ELSE current_limit.window_started_at
    END,
    attempts = CASE
      WHEN current_limit.window_started_at <= v_now - interval '10 minutes' THEN 1
      ELSE LEAST(current_limit.attempts + 1, 61)
    END,
    updated_at = v_now
  RETURNING attempts INTO v_attempts;

  RETURN v_attempts <= 60;
END;
$function$;
REVOKE ALL ON FUNCTION public.consume_assistant_chat_rate_limit(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_assistant_chat_rate_limit(uuid)
  TO service_role;

-- Limit privileged owner-triggered invitation emails to 5 per owner per hour.
CREATE TABLE IF NOT EXISTS private.owner_email_invite_rate_limits (
  owner_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE private.owner_email_invite_rate_limits
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.owner_email_invite_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.consume_owner_email_invite_rate_limit(p_owner_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_attempts integer;
BEGIN
  IF p_owner_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_owner_id AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'A valid platform owner is required' USING ERRCODE = '42501';
  END IF;

  DELETE FROM private.owner_email_invite_rate_limits
  WHERE updated_at < v_now - interval '24 hours';

  INSERT INTO private.owner_email_invite_rate_limits AS current_limit (
    owner_user_id, window_started_at, attempts, updated_at
  ) VALUES (p_owner_id, v_now, 1, v_now)
  ON CONFLICT (owner_user_id) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_limit.window_started_at <= v_now - interval '1 hour' THEN v_now
      ELSE current_limit.window_started_at
    END,
    attempts = CASE
      WHEN current_limit.window_started_at <= v_now - interval '1 hour' THEN 1
      ELSE LEAST(current_limit.attempts + 1, 6)
    END,
    updated_at = v_now
  RETURNING attempts INTO v_attempts;

  RETURN v_attempts <= 5;
END;
$function$;
REVOKE ALL ON FUNCTION public.consume_owner_email_invite_rate_limit(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_owner_email_invite_rate_limit(uuid)
  TO service_role;

-- Keep the existing per-email cap and add a durable platform-wide ceiling for
-- deleted-account support submissions: 20 messages per hour across all emails.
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

  IF v_global_attempts >= 20 THEN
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
