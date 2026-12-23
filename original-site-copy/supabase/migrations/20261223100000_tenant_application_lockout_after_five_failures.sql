-- A single failed join attempt must never lock a real person out, and a lockout
-- has to say how long is left. The per-IP threshold moves from the fourth
-- attempt in 30 minutes to the fifth, and a helper exposes the remaining
-- seconds so the form can tell the applicant when to try again. A script that
-- keeps failing still hits the same ceiling.

CREATE OR REPLACE FUNCTION public.consume_tenant_application_rate_limit(p_ip_fingerprint text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_attempts_30m integer;
  v_attempts_24h integer;
  v_global_attempts integer;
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
    attempt_timestamps,
    blocked_until
  ) VALUES (
    p_ip_fingerprint,
    v_now,
    1,
    v_now,
    ARRAY[v_now],
    NULL
  )
  ON CONFLICT (ip_fingerprint) DO UPDATE
  SET
    attempt_timestamps = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.attempt_timestamps
      ELSE array_append(
        ARRAY(
          SELECT prior_attempt.at
          FROM unnest(current_limit.attempt_timestamps) AS prior_attempt(at)
          WHERE prior_attempt.at > v_now - interval '24 hours'
        ),
        v_now
      )
    END,
    attempts = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.attempts
      ELSE (
        SELECT count(*)::integer
        FROM unnest(
          array_append(
            ARRAY(
              SELECT prior_attempt.at
              FROM unnest(current_limit.attempt_timestamps) AS prior_attempt(at)
              WHERE prior_attempt.at > v_now - interval '24 hours'
            ),
            v_now
          )
        ) AS recent_attempt(at)
        WHERE recent_attempt.at > v_now - interval '30 minutes'
      )
    END,
    window_started_at = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.window_started_at
      ELSE v_now
    END,
    blocked_until = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.blocked_until
      WHEN (
        SELECT count(*)::integer
        FROM unnest(
          array_append(
            ARRAY(
              SELECT prior_attempt.at
              FROM unnest(current_limit.attempt_timestamps) AS prior_attempt(at)
              WHERE prior_attempt.at > v_now - interval '24 hours'
            ),
            v_now
          )
        ) AS recent_attempt(at)
        WHERE recent_attempt.at > v_now - interval '30 minutes'
      ) >= 5
      OR cardinality(
        array_append(
          ARRAY(
            SELECT prior_attempt.at
            FROM unnest(current_limit.attempt_timestamps) AS prior_attempt(at)
            WHERE prior_attempt.at > v_now - interval '24 hours'
          ),
          v_now
        )
      ) > 8
      THEN v_now + interval '1 hour'
      ELSE NULL
    END,
    -- Do not extend retention just because a blocked client keeps retrying.
    updated_at = CASE
      WHEN current_limit.blocked_until > v_now THEN current_limit.updated_at
      ELSE v_now
    END
  RETURNING attempts, cardinality(attempt_timestamps), blocked_until
  INTO v_attempts_30m, v_attempts_24h, v_blocked_until;

  -- Keep the existing platform-wide emergency ceiling (60/hour) intact.
  -- Per-IP violations do not consume the global bucket.
  IF v_blocked_until IS NOT NULL
    OR v_attempts_30m >= 5
    OR v_attempts_24h > 8 THEN
    RETURN false;
  END IF;

  INSERT INTO private.tenant_application_global_rate_limits AS current_global (
    bucket_key, window_started_at, attempts, updated_at
  ) VALUES ('all', v_now, 1, v_now)
  ON CONFLICT (bucket_key) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_global.window_started_at <= v_now - interval '1 hour' THEN v_now
      ELSE current_global.window_started_at
    END,
    attempts = CASE
      WHEN current_global.window_started_at <= v_now - interval '1 hour' THEN 1
      ELSE LEAST(current_global.attempts + 1, 61)
    END,
    updated_at = v_now
  RETURNING attempts INTO v_global_attempts;

  RETURN v_global_attempts <= 60;
END;
$function$;
CREATE OR REPLACE FUNCTION public.tenant_application_lockout_seconds(p_ip_fingerprint text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $helper$
DECLARE
  v_seconds integer;
BEGIN
  SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM (blocked_until - pg_catalog.now()))))::integer
  INTO v_seconds
  FROM private.tenant_application_rate_limits
  WHERE ip_fingerprint = p_ip_fingerprint;

  RETURN COALESCE(v_seconds, 0);
END;
$helper$;

REVOKE ALL ON FUNCTION public.tenant_application_lockout_seconds(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tenant_application_lockout_seconds(text) TO service_role;
