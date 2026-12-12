-- Keep payment evidence and review history for the platform ledger.
-- The former retention trigger deleted older request rows without deleting
-- their private Storage objects, creating orphaned proof files and erasing
-- financial audit history. Merchant UI may still show only the latest two.
DROP TRIGGER IF EXISTS trg_keep_latest_two_platform_subscription_requests
ON public.platform_subscription_requests;

DROP FUNCTION IF EXISTS private.keep_latest_two_platform_subscription_requests();
