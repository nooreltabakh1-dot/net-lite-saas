-- Noor does not want the whole conversation kept. Three messages per customer
-- conversation is enough to follow one thing after another, and a day is long
-- enough to answer a provider retry, so the nightly job trims every conversation
-- to its newest three and then removes anything past the window.
--
-- The trim is one statement on purpose: with many merchants, walking the table
-- conversation by conversation would be thousands of round trips a night.
--
-- A conversation is the pair (tenant_id, from_number): a number shared between
-- two of the merchant's sections therefore keeps up to three per section, and a
-- customer who messages two different merchants keeps three with each of them.
CREATE OR REPLACE FUNCTION public.prune_whatsapp_messages(
  p_hours integer DEFAULT 24,
  p_keep integer DEFAULT 3,
  p_now timestamptz DEFAULT NULL
)
RETURNS TABLE (removed integer, remaining integer, handovers_removed integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_removed integer := 0;
  v_handovers integer := 0;
  v_remaining integer := 0;
  v_now timestamptz := coalesce(p_now, now());
  v_cutoff timestamptz;
BEGIN
  v_cutoff := v_now - make_interval(hours => greatest(coalesce(p_hours, 24), 1));

  WITH ranked AS (
    SELECT id,
           row_number() OVER (
             PARTITION BY tenant_id, from_number
             ORDER BY created_at DESC, id DESC
           ) AS position,
           created_at
    FROM public.whatsapp_incoming_messages
  )
  DELETE FROM public.whatsapp_incoming_messages AS message
  USING ranked
  WHERE message.id = ranked.id
    AND (ranked.position > greatest(coalesce(p_keep, 3), 1) OR ranked.created_at < v_cutoff);
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  DELETE FROM public.whatsapp_ai_handovers WHERE paused_until < v_cutoff;
  GET DIAGNOSTICS v_handovers = ROW_COUNT;

  SELECT count(*) INTO v_remaining FROM public.whatsapp_incoming_messages;

  RETURN QUERY SELECT v_removed, v_remaining, v_handovers;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_whatsapp_messages(integer, integer, timestamptz) FROM PUBLIC;
DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.prune_whatsapp_messages(integer, integer, timestamptz) FROM anon, authenticated';
EXCEPTION WHEN undefined_object THEN NULL;
END $$;
