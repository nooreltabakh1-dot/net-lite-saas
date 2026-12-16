-- Dedicated trusted-IP throttling for password recovery.
-- Keep counters isolated from tenant applications and account-support requests.
CREATE TABLE IF NOT EXISTS private.password_recovery_ip_rate_limits (
  ip_fingerprint text PRIMARY KEY CHECK (ip_fingerprint ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE private.password_recovery_ip_rate_limits
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.password_recovery_ip_rate_limits TO service_role;

CREATE TABLE IF NOT EXISTS private.password_recovery_global_rate_limits (
  bucket_key text PRIMARY KEY CHECK (bucket_key = 'all'),
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE private.password_recovery_global_rate_limits
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.password_recovery_global_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.consume_password_recovery_ip_rate_limit(p_ip_fingerprint text)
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
    RAISE EXCEPTION 'Invalid password recovery IP fingerprint' USING ERRCODE = '22023';
  END IF;

  DELETE FROM private.password_recovery_ip_rate_limits
  WHERE updated_at < v_now - interval '24 hours';

  INSERT INTO private.password_recovery_ip_rate_limits AS current_limit (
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

  INSERT INTO private.password_recovery_global_rate_limits AS current_limit (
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

REVOKE ALL ON FUNCTION public.consume_password_recovery_ip_rate_limit(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_password_recovery_ip_rate_limit(text)
  TO service_role;
