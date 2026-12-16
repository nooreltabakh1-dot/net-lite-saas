-- Strengthen tenant application throttling with independent rolling windows
-- and a temporary lockout. The existing HMAC IP fingerprint remains the key;
-- raw client IP addresses are never persisted.

ALTER TABLE private.tenant_application_rate_limits
  ADD COLUMN IF NOT EXISTS daily_window_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS daily_attempts integer,
  ADD COLUMN IF NOT EXISTS blocked_until timestamptz;

-- Preserve existing short-window history when upgrading the table.
UPDATE private.tenant_application_rate_limits
SET
  daily_window_started_at = COALESCE(daily_window_started_at, window_started_at),
  daily_attempts = COALESCE(daily_attempts, LEAST(attempts, 8));

ALTER TABLE private.tenant_application_rate_limits
  ALTER COLUMN daily_window_started_at SET NOT NULL,
  ALTER COLUMN daily_attempts SET NOT NULL,
  ALTER COLUMN daily_attempts SET DEFAULT 1;

ALTER TABLE private.tenant_application_rate_limits
  DROP CONSTRAINT IF EXISTS tenant_application_rate_limits_daily_attempts_check;

ALTER TABLE private.tenant_application_rate_limits
  ADD CONSTRAINT tenant_application_rate_limits_daily_attempts_check
  CHECK (daily_attempts > 0);

CREATE INDEX IF NOT EXISTS tenant_application_rate_limits_updated_at_idx
  ON private.tenant_application_rate_limits (updated_at);

CREATE OR REPLACE FUNCTION public.consume_tenant_application_rate_limit(p_ip_fingerprint text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_attempts integer;
  v_daily_attempts integer;
  v_blocked_until timestamptz;
BEGIN
  IF p_ip_fingerprint IS NULL OR p_ip_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid rate limit fingerprint' USING ERRCODE = '22023';
  END IF;

  -- Remove inactive fingerprints after their full rolling-day retention period.
  DELETE FROM private.tenant_application_rate_limits
  WHERE updated_at < v_now - interval '24 hours'
    AND (blocked_until IS NULL OR blocked_until <= v_now);

  INSERT INTO private.tenant_application_rate_limits AS current_limit (
    ip_fingerprint,
    window_started_at,
    attempts,
    updated_at,
    daily_window_started_at,
    daily_attempts,
    blocked_until
  ) VALUES (
    p_ip_fingerprint,
    v_now,
    1,
    v_now,
    v_now,
    1,
    NULL
  )
  ON CONFLICT (ip_fingerprint) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.window_started_at
      WHEN current_limit.window_started_at <= v_now - interval '30 minutes' THEN v_now
      ELSE current_limit.window_started_at
    END,
    attempts = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.attempts
      WHEN current_limit.window_started_at <= v_now - interval '30 minutes' THEN 1
      ELSE current_limit.attempts + 1
    END,
    daily_window_started_at = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.daily_window_started_at
      WHEN current_limit.daily_window_started_at <= v_now - interval '24 hours' THEN v_now
      ELSE current_limit.daily_window_started_at
    END,
    daily_attempts = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.daily_attempts
      WHEN current_limit.daily_window_started_at <= v_now - interval '24 hours' THEN 1
      ELSE current_limit.daily_attempts + 1
    END,
    blocked_until = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.blocked_until
      WHEN (
        CASE
          WHEN current_limit.window_started_at <= v_now - interval '30 minutes' THEN 1
          ELSE current_limit.attempts + 1
        END
      ) > 3 OR (
        CASE
          WHEN current_limit.daily_window_started_at <= v_now - interval '24 hours' THEN 1
          ELSE current_limit.daily_attempts + 1
        END
      ) > 8 THEN v_now + interval '1 hour'
      ELSE NULL
    END,
    -- Do not extend retention just because a blocked client keeps retrying.
    updated_at = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.updated_at
      ELSE v_now
    END
  RETURNING attempts, daily_attempts, blocked_until
  INTO v_attempts, v_daily_attempts, v_blocked_until;

  RETURN v_blocked_until IS NULL
    AND v_attempts <= 3
    AND v_daily_attempts <= 8;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_tenant_application_rate_limit(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_tenant_application_rate_limit(text)
  TO service_role;
