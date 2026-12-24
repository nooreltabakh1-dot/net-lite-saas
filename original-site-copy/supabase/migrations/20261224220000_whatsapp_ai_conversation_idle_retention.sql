-- Retention is now per conversation, not per message. While a customer is
-- talking, the whole conversation stays, however long it runs, because the bot
-- collects a booking over several messages and has nowhere else to remember it.
-- Once the customer has been quiet for the window, the whole conversation is
-- deleted in one go.
--
-- The window is a setting, so it can be changed without a deploy.
ALTER TABLE public.whatsapp_ai_limits
  ADD COLUMN IF NOT EXISTS conversation_idle_minutes integer NOT NULL DEFAULT 15
  CHECK (conversation_idle_minutes BETWEEN 1 AND 10080);

CREATE OR REPLACE FUNCTION public.prune_whatsapp_conversations(
  p_idle_minutes integer DEFAULT 15,
  p_now timestamptz DEFAULT NULL
)
RETURNS TABLE (conversations integer, removed integer, remaining integer, handovers_removed integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, now());
  v_cutoff timestamptz;
  v_conversations integer := 0;
  v_removed integer := 0;
  v_handovers integer := 0;
  v_remaining integer := 0;
BEGIN
  v_cutoff := v_now - make_interval(mins => greatest(coalesce(p_idle_minutes, 15), 1));

  -- A conversation is the pair (tenant_id, from_number): the number the customer
  -- wrote from, in one merchant section. It is finished when its newest message
  -- is older than the window.
  WITH quiet AS (
    SELECT tenant_id, from_number
    FROM public.whatsapp_incoming_messages
    GROUP BY tenant_id, from_number
    HAVING max(created_at) < v_cutoff
  ), gone AS (
    DELETE FROM public.whatsapp_incoming_messages AS message
    USING quiet
    WHERE message.tenant_id = quiet.tenant_id
      AND message.from_number = quiet.from_number
    RETURNING message.tenant_id, message.from_number
  )
  SELECT count(DISTINCT (tenant_id, from_number)), count(*) INTO v_conversations, v_removed FROM gone;

  DELETE FROM public.whatsapp_ai_handovers WHERE paused_until < v_now;
  GET DIAGNOSTICS v_handovers = ROW_COUNT;

  SELECT count(*) INTO v_remaining FROM public.whatsapp_incoming_messages;

  RETURN QUERY SELECT v_conversations, v_removed, v_remaining, v_handovers;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_whatsapp_conversations(integer, timestamptz) FROM PUBLIC;
DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.prune_whatsapp_conversations(integer, timestamptz) FROM anon, authenticated';
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

-- The trim-to-three function is gone with the rule that produced it.
DROP FUNCTION IF EXISTS public.prune_whatsapp_messages(integer, integer, timestamptz);
