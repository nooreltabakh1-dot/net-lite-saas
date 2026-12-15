-- Add a platform-wide ceiling in addition to the existing per-IP application limit.
-- The existing per-IP table and RPC are preserved; only a new migration replaces
-- the RPC implementation so existing callers continue to work unchanged.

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
      ELSE current_limit.attempts + 1
    END,
    updated_at = v_now
  RETURNING attempts INTO v_ip_attempts;

  -- Do not let an already-blocked single IP consume the platform-wide budget.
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
      ELSE current_limit.attempts + 1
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

-- Durable per-user assistant chat rate limit. Calls are service-role-only and
-- occur after JWT/user validation but before the request body is read.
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
      ELSE current_limit.attempts + 1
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
