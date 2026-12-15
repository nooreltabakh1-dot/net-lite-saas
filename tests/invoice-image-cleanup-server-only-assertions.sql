\set ON_ERROR_STOP on

DO $$
DECLARE
  v_claim record;
  v_second_count integer;
  v_deleted integer;
  v_remaining integer;
BEGIN
  IF has_table_privilege('authenticated', 'public.invoice_image_cleanup_queue', 'SELECT')
     OR has_table_privilege('authenticated', 'public.invoice_image_cleanup_queue', 'DELETE') THEN
    RAISE EXCEPTION 'Authenticated role still has direct access to the invoice cleanup queue';
  END IF;

  IF has_function_privilege('authenticated', 'public.get_invoice_image_cleanup_batch()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.complete_invoice_image_cleanup(uuid[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.claim_invoice_image_cleanup_batch(integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.complete_invoice_image_cleanup(uuid[],uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.claim_invoice_image_cleanup_batch(integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.complete_invoice_image_cleanup(uuid[],uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'A public client role can execute an invoice cleanup RPC';
  END IF;

  IF NOT has_function_privilege('service_role', 'public.claim_invoice_image_cleanup_batch(integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.complete_invoice_image_cleanup(uuid[],uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role cannot execute the server cleanup RPCs';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'invoice_image_cleanup_queue'
      AND policyname IN (
        'tenant admins read invoice image cleanup queue',
        'tenant admins delete invoice image cleanup queue'
      )
  ) THEN
    RAISE EXCEPTION 'Legacy tenant policies remain on the invoice cleanup queue';
  END IF;

  DELETE FROM public.invoice_image_cleanup_queue;
  INSERT INTO public.invoice_image_cleanup_queue (tenant_id, path)
  VALUES ('90000000-0000-0000-0000-000000000001', 'test/invoice-cleanup.png');

  SELECT * INTO v_claim
  FROM public.claim_invoice_image_cleanup_batch(10)
  WHERE path = 'test/invoice-cleanup.png';

  IF v_claim.id IS NULL OR v_claim.claim_token IS NULL THEN
    RAISE EXCEPTION 'Server cleanup did not claim the queued image';
  END IF;

  SELECT count(*) INTO v_second_count
  FROM public.claim_invoice_image_cleanup_batch(10)
  WHERE path = 'test/invoice-cleanup.png';

  IF v_second_count <> 0 THEN
    RAISE EXCEPTION 'A live lease was claimed more than once';
  END IF;

  SELECT public.complete_invoice_image_cleanup(ARRAY[v_claim.id], gen_random_uuid())
  INTO v_deleted;
  IF v_deleted <> 0 THEN
    RAISE EXCEPTION 'A mismatched claim token deleted a queue row';
  END IF;

  SELECT count(*) INTO v_remaining
  FROM public.invoice_image_cleanup_queue
  WHERE id = v_claim.id;
  IF v_remaining <> 1 THEN
    RAISE EXCEPTION 'Queue row disappeared before successful Storage completion';
  END IF;

  SELECT public.complete_invoice_image_cleanup(ARRAY[v_claim.id], v_claim.claim_token)
  INTO v_deleted;
  IF v_deleted <> 1 THEN
    RAISE EXCEPTION 'Matching claim token did not complete the queue row';
  END IF;

  SELECT count(*) INTO v_remaining
  FROM public.invoice_image_cleanup_queue
  WHERE id = v_claim.id;
  IF v_remaining <> 0 THEN
    RAISE EXCEPTION 'Completed queue row was not removed';
  END IF;
END;
$$;
