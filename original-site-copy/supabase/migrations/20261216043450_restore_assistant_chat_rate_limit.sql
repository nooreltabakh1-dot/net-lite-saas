-- Reconcile the durable assistant chat limiter with the production schema.
-- The table/function are already present in production, but their original
-- migration file was omitted from the repository history. IF NOT EXISTS and
-- CREATE OR REPLACE keep this safe for the already-provisioned database.

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO service_role;

CREATE TABLE IF NOT EXISTS private.assistant_chat_rate_limits (
  user_id uuid PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  updated_at timestamptz NOT NULL
);

REVOKE ALL ON TABLE private.assistant_chat_rate_limits
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.assistant_chat_rate_limits TO service_role;
ALTER TABLE private.assistant_chat_rate_limits ENABLE ROW LEVEL SECURITY;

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
