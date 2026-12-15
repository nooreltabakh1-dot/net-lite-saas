-- Security hardening: owner-only subscription request deletion, durable API limits,
-- and bounded retention for temporary assistant actions.
-- Existing migrations and review triggers are intentionally left untouched.

DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'platform_subscription_requests'
      AND policyname = 'platform owner deletes reviewed subscription requests'
  ) THEN
    CREATE POLICY "platform owner deletes reviewed subscription requests"
      ON public.platform_subscription_requests
      FOR DELETE TO authenticated
      USING (public.is_owner() AND status IN ('approved', 'rejected'));
  END IF;
END
$policy$;

-- Add a platform-wide hourly cap while preserving the existing 5/IP/15-minute cap.
CREATE TABLE IF NOT EXISTS private.tenant_application_global_rate_limits (
  limiter_key text PRIMARY KEY CHECK (limiter_key = 'global'),
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE private.tenant_application_global_rate_limits FROM PUBLIC, anon, authenticated;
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

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tenant-application-global-rate-limit', 0));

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

  INSERT INTO private.tenant_application_global_rate_limits AS current_global (
    limiter_key, window_started_at, attempts, updated_at
  ) VALUES ('global', date_trunc('hour', v_now), 1, v_now)
  ON CONFLICT (limiter_key) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_global.window_started_at < date_trunc('hour', v_now) THEN date_trunc('hour', v_now)
      ELSE current_global.window_started_at
    END,
    attempts = CASE
      WHEN current_global.window_started_at < date_trunc('hour', v_now) THEN 1
      ELSE current_global.attempts + 1
    END,
    updated_at = v_now
  RETURNING attempts INTO v_global_attempts;

  RETURN v_ip_attempts <= 5 AND v_global_attempts <= 60;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_tenant_application_rate_limit(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_tenant_application_rate_limit(text)
  TO service_role;

-- Authenticated assistant chat requests: at most 60 messages per user per 10 minutes.
CREATE TABLE IF NOT EXISTS private.assistant_chat_rate_limits (
  user_id uuid PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE private.assistant_chat_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.assistant_chat_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.consume_assistant_chat_rate_limit()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, auth
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := pg_catalog.now();
  v_attempts integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text, 0));

  DELETE FROM private.assistant_chat_rate_limits
  WHERE window_started_at < v_now - interval '1 day';

  INSERT INTO private.assistant_chat_rate_limits AS current_limit (
    user_id, window_started_at, attempts, updated_at
  ) VALUES (v_user_id, v_now, 1, v_now)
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

REVOKE ALL ON FUNCTION public.consume_assistant_chat_rate_limit() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_assistant_chat_rate_limit() TO authenticated;

-- Temporary action records are retained only while actionable or within expiry.
DO $cron$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-expired-assistant-actions') THEN
    PERFORM cron.schedule(
      'purge-expired-assistant-actions',
      '17 3 * * *',
      $job$DELETE FROM public.assistant_actions
        WHERE expires_at < now()
          AND state IN ('pending', 'cancelled', 'failed', 'completed')$job$
    );
  END IF;
END
$cron$;
