-- Server-only, leased claims for invoice image cleanup.
-- A failed Storage deletion leaves queue rows intact; the lease expires for retry.
ALTER TABLE public.invoice_image_cleanup_queue
  ADD COLUMN IF NOT EXISTS claimed_until timestamptz,
  ADD COLUMN IF NOT EXISTS claim_token uuid;

CREATE OR REPLACE FUNCTION public.claim_invoice_image_cleanup_batch(p_limit integer DEFAULT 100)
RETURNS TABLE (id uuid, path text, claim_token uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_token uuid := gen_random_uuid();
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT q.id
    FROM public.invoice_image_cleanup_queue q
    WHERE q.claimed_until IS NULL OR q.claimed_until <= now()
    ORDER BY q.created_at, q.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500)
    FOR UPDATE SKIP LOCKED
  ),
  claimed AS (
    UPDATE public.invoice_image_cleanup_queue q
    SET claimed_until = now() + interval '10 minutes',
        claim_token = v_token
    FROM candidates c
    WHERE q.id = c.id
    RETURNING q.id, q.path
  )
  SELECT c.id, c.path, v_token FROM claimed c;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_invoice_image_cleanup(
  p_ids uuid[],
  p_claim_token uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.invoice_image_cleanup_queue q
  WHERE q.id = ANY(COALESCE(p_ids, '{}'::uuid[]))
    AND q.claim_token = p_claim_token;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_invoice_image_cleanup_batch(integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_invoice_image_cleanup(uuid[], uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_invoice_image_cleanup_batch(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_invoice_image_cleanup(uuid[], uuid) TO service_role;

DROP POLICY IF EXISTS "tenant admins read invoice image cleanup queue"
  ON public.invoice_image_cleanup_queue;
DROP POLICY IF EXISTS "tenant admins delete invoice image cleanup queue"
  ON public.invoice_image_cleanup_queue;
REVOKE ALL ON TABLE public.invoice_image_cleanup_queue
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_invoice_image_cleanup_batch()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_invoice_image_cleanup(uuid[])
  FROM PUBLIC, anon, authenticated;
