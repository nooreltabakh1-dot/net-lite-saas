-- A join attempt is limited per person (hashed email + hashed phone), not per
-- IP: one Egyptian carrier IP can carry hundreds of merchants. The IP limit
-- stays as a backstop, but only a genuine flood (50 failed attempts in 30
-- minutes from one address) reaches it.
-- Only failed submissions are recorded; a successful application never counts.

CREATE TABLE IF NOT EXISTS private.tenant_application_subject_limits (
  subject_key text PRIMARY KEY,
  failures timestamptz[] NOT NULL DEFAULT ARRAY[]::timestamptz[],
  blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE private.tenant_application_subject_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.tenant_application_blocked_seconds(
  p_subject_key text,
  p_ip_fingerprint text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $blocked$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_subject integer := 0;
  v_ip integer := 0;
BEGIN
  SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM (blocked_until - v_now))))::integer
  INTO v_subject
  FROM private.tenant_application_subject_limits
  WHERE subject_key = p_subject_key AND blocked_until > v_now;

  SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM (blocked_until - v_now))))::integer
  INTO v_ip
  FROM private.tenant_application_rate_limits
  WHERE ip_fingerprint = p_ip_fingerprint AND blocked_until > v_now;

  RETURN GREATEST(COALESCE(v_subject, 0), COALESCE(v_ip, 0));
END;
$blocked$;

CREATE OR REPLACE FUNCTION public.record_tenant_application_failure(
  p_subject_key text,
  p_ip_fingerprint text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $record$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_subject_failures integer;
  v_ip_failures integer;
  v_blocked integer;
BEGIN
  IF p_subject_key IS NULL OR p_subject_key = '' OR p_ip_fingerprint IS NULL OR p_ip_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid rate limit key' USING ERRCODE = '22023';
  END IF;

  DELETE FROM private.tenant_application_subject_limits
  WHERE updated_at < v_now - interval '24 hours'
    AND (blocked_until IS NULL OR blocked_until <= v_now);

  INSERT INTO private.tenant_application_subject_limits AS current_subject (subject_key, failures, updated_at)
  VALUES (p_subject_key, ARRAY[v_now], v_now)
  ON CONFLICT (subject_key) DO UPDATE
  SET failures = (
        SELECT COALESCE(array_agg(prior.at), ARRAY[]::timestamptz[])
        FROM unnest(current_subject.failures) AS prior(at)
        WHERE prior.at > v_now - interval '24 hours'
      ) || ARRAY[v_now],
      updated_at = v_now
  RETURNING cardinality(failures) INTO v_subject_failures;

  UPDATE private.tenant_application_subject_limits
  SET blocked_until = v_now + interval '1 hour'
  WHERE subject_key = p_subject_key
    AND (blocked_until IS NULL OR blocked_until <= v_now)
    AND (
      SELECT count(*) FROM unnest(failures) AS f(at) WHERE f.at > v_now - interval '30 minutes'
    ) >= 5;

  INSERT INTO private.tenant_application_rate_limits AS current_limit (
    ip_fingerprint, window_started_at, attempts, updated_at, attempt_timestamps, blocked_until
  ) VALUES (p_ip_fingerprint, v_now, 1, v_now, ARRAY[v_now], NULL)
  ON CONFLICT (ip_fingerprint) DO UPDATE
  SET attempt_timestamps = (
        SELECT COALESCE(array_agg(prior.at), ARRAY[]::timestamptz[])
        FROM unnest(current_limit.attempt_timestamps) AS prior(at)
        WHERE prior.at > v_now - interval '24 hours'
      ) || ARRAY[v_now],
      updated_at = v_now;

  UPDATE private.tenant_application_rate_limits
  SET attempts = (
        SELECT count(*)::integer FROM unnest(attempt_timestamps) AS f(at) WHERE f.at > v_now - interval '30 minutes'
      ),
      blocked_until = v_now + interval '1 hour'
  WHERE ip_fingerprint = p_ip_fingerprint
    AND (blocked_until IS NULL OR blocked_until <= v_now)
    AND (
      SELECT count(*) FROM unnest(attempt_timestamps) AS f(at) WHERE f.at > v_now - interval '30 minutes'
    ) >= 50
  RETURNING attempts INTO v_ip_failures;

  v_blocked := public.tenant_application_blocked_seconds(p_subject_key, p_ip_fingerprint);

  RETURN jsonb_build_object(
    'allowed', v_blocked = 0,
    'retry_after_seconds', v_blocked
  );
END;
$record$;

REVOKE ALL ON FUNCTION public.tenant_application_blocked_seconds(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_tenant_application_failure(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tenant_application_blocked_seconds(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_tenant_application_failure(text, text) TO service_role;
