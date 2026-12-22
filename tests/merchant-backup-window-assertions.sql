\set ON_ERROR_STOP on

-- 1. Shape, privileges and policy: the limit must not be writable from a browser.
DO $$
DECLARE
  v_columns integer;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.tenant_backup_state'::regclass) THEN
    RAISE EXCEPTION 'tenant_backup_state must have RLS enabled';
  END IF;

  IF has_table_privilege('authenticated', 'public.tenant_backup_state', 'INSERT')
     OR has_table_privilege('authenticated', 'public.tenant_backup_state', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.tenant_backup_state', 'DELETE') THEN
    RAISE EXCEPTION 'authenticated must not write tenant_backup_state directly';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.tenant_backup_state', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated must be able to read its own backup state';
  END IF;
  IF has_table_privilege('anon', 'public.tenant_backup_state', 'SELECT') THEN
    RAISE EXCEPTION 'anon must not read tenant_backup_state';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_backup_state' AND cmd <> 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_backup_state must have no write policy';
  END IF;

  -- Only the timestamp is stored: no PDF, no payload, no history table.
  SELECT count(*) INTO v_columns
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'tenant_backup_state';
  IF v_columns <> 3 THEN
    RAISE EXCEPTION 'tenant_backup_state must hold exactly tenant_id, last_backup_at, updated_at (found %)', v_columns;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tenant_backup_state'
      AND column_name NOT IN ('tenant_id', 'last_backup_at', 'updated_at')
  ) THEN
    RAISE EXCEPTION 'tenant_backup_state holds an unexpected column';
  END IF;

  IF has_function_privilege('anon', 'public.merchant_backup_status()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.claim_merchant_backup()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.release_merchant_backup(timestamptz,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute a merchant backup RPC';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.merchant_backup_status()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.claim_merchant_backup()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.release_merchant_backup(timestamptz,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated is missing a merchant backup RPC';
  END IF;
END $$;

-- 2. First merchant: one backup per rolling 24 hours, and a failed attempt is not recorded.
SET request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET ROLE authenticated;

DO $$
DECLARE
  v_last timestamptz;
  v_next timestamptz;
  v_granted boolean;
  v_prev timestamptz;
  v_claimed timestamptz;
  v_claimed_next timestamptz;
  v_released boolean;
BEGIN
  SELECT s.last_backup_at, s.next_available_at INTO v_last, v_next FROM public.merchant_backup_status() s;
  IF v_last IS NOT NULL OR v_next IS NOT NULL THEN
    RAISE EXCEPTION 'A fresh merchant must have no previous backup';
  END IF;

  SELECT c.granted, c.last_backup_at, c.next_available_at, c.previous_last_backup_at
    INTO v_granted, v_claimed, v_claimed_next, v_prev
  FROM public.claim_merchant_backup() c;
  IF v_granted IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'First backup was not granted';
  END IF;
  IF v_prev IS NOT NULL THEN
    RAISE EXCEPTION 'First claim reported a previous backup';
  END IF;
  IF v_claimed_next - v_claimed <> interval '24 hours' THEN
    RAISE EXCEPTION 'Next available time is not exactly 24 hours after the claim';
  END IF;

  -- A second click, or a second device, must be refused and must not move the stamp.
  SELECT c.granted, c.last_backup_at, c.next_available_at INTO v_granted, v_last, v_next
  FROM public.claim_merchant_backup() c;
  IF v_granted IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'A second backup inside 24 hours was granted';
  END IF;
  IF v_last IS DISTINCT FROM v_claimed THEN
    RAISE EXCEPTION 'The refused claim moved the recorded timestamp';
  END IF;
  IF v_next - v_last <> interval '24 hours' THEN
    RAISE EXCEPTION 'The refused claim reported a wrong next available time';
  END IF;

  -- The browser cannot clear the stamp by writing the table.
  BEGIN
    UPDATE public.tenant_backup_state SET last_backup_at = now() - interval '30 days';
    RAISE EXCEPTION 'authenticated was able to update tenant_backup_state directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- A failed PDF gives the window back and leaves no backup recorded.
  SELECT public.release_merchant_backup(v_claimed, v_prev) INTO v_released;
  IF v_released IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Releasing a failed attempt did not restore the window';
  END IF;
  SELECT s.last_backup_at INTO v_last FROM public.merchant_backup_status() s;
  IF v_last IS NOT NULL THEN
    RAISE EXCEPTION 'A failed attempt stayed recorded as a successful backup';
  END IF;

  SELECT c.granted INTO v_granted FROM public.claim_merchant_backup() c;
  IF v_granted IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'The window was not available again after a failed attempt';
  END IF;
END $$;

RESET ROLE;

-- 3. A later window: releasing restores the previous timestamp, and a stale
--    release cannot clobber a newer claim.
UPDATE public.tenant_backup_state
SET last_backup_at = now() - interval '25 hours'
WHERE tenant_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

SET request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET ROLE authenticated;

DO $$
DECLARE
  v_granted boolean;
  v_prev timestamptz;
  v_claimed timestamptz;
  v_released boolean;
  v_last timestamptz;
  v_old timestamptz;
BEGIN
  SELECT last_backup_at INTO v_old FROM public.merchant_backup_status() s;

  SELECT c.granted, c.previous_last_backup_at, c.last_backup_at INTO v_granted, v_prev, v_claimed
  FROM public.claim_merchant_backup() c;
  IF v_granted IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'A window older than 24 hours was not granted';
  END IF;
  IF v_prev IS DISTINCT FROM v_old THEN
    RAISE EXCEPTION 'The claim did not report the previous backup time';
  END IF;

  SELECT public.release_merchant_backup(v_claimed, v_prev) INTO v_released;
  IF v_released IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Releasing a claim with a previous backup failed';
  END IF;
  SELECT last_backup_at INTO v_last FROM public.merchant_backup_status() s;
  IF v_last IS DISTINCT FROM v_old THEN
    RAISE EXCEPTION 'Releasing did not restore the previous backup time';
  END IF;

  SELECT public.release_merchant_backup(v_claimed, v_prev) INTO v_released;
  IF v_released IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'A stale release was accepted';
  END IF;
END $$;

RESET ROLE;

-- 4. The second member of the same merchant shares the merchant's window,
--    and another merchant is completely independent.
SET request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET ROLE authenticated;
DO $$
DECLARE
  v_granted boolean;
BEGIN
  SELECT c.granted INTO v_granted FROM public.claim_merchant_backup() c;
  IF v_granted IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'The open window was not granted to the first member';
  END IF;
END $$;
RESET ROLE;

SET request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
SET ROLE authenticated;
DO $$
DECLARE
  v_granted boolean;
BEGIN
  SELECT c.granted INTO v_granted FROM public.claim_merchant_backup() c;
  IF v_granted IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'A second member of the same merchant got an independent window';
  END IF;
END $$;
RESET ROLE;

SET request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
SET ROLE authenticated;
DO $$
DECLARE
  v_granted boolean;
  v_last timestamptz;
BEGIN
  SELECT s.last_backup_at INTO v_last FROM public.merchant_backup_status() s;
  IF v_last IS NOT NULL THEN
    RAISE EXCEPTION 'The second merchant saw the first merchant backup state';
  END IF;
  SELECT c.granted INTO v_granted FROM public.claim_merchant_backup() c;
  IF v_granted IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'The second merchant was blocked by the first merchant backup';
  END IF;
END $$;
RESET ROLE;

-- 5. A merchant with no active membership cannot claim anything.
SET request.jwt.claim.sub = '';
SET ROLE authenticated;
DO $$
BEGIN
  PERFORM public.claim_merchant_backup();
  RAISE EXCEPTION 'A user without a tenant claimed a backup';
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL; -- expected: no tenant context
END $$;
RESET ROLE;
