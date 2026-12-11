-- The platform owner is a platform identity, not a merchant tenant.
-- Defense in depth: reject owner-originated merchant billing requests in both
-- RLS and a database trigger, even if the owner has tenant-admin membership.

DROP POLICY IF EXISTS "tenant admins create own subscription requests"
  ON public.platform_subscription_requests;

CREATE POLICY "tenant admins create own subscription requests"
ON public.platform_subscription_requests
FOR INSERT
TO authenticated
WITH CHECK (
  NOT public.is_owner()
  AND tenant_id = public.current_tenant_id()
  AND requested_by = auth.uid()
  AND public.is_tenant_admin()
  AND status = 'pending'
);

CREATE OR REPLACE FUNCTION public.reject_platform_owner_subscription_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
BEGIN
  IF public.is_owner() THEN
    RAISE EXCEPTION 'حساب مالك المنصة لا يمكنه إنشاء طلب اشتراك كتاجر';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.reject_platform_owner_subscription_request()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reject_platform_owner_subscription_request
  ON public.platform_subscription_requests;

CREATE TRIGGER trg_reject_platform_owner_subscription_request
BEFORE INSERT ON public.platform_subscription_requests
FOR EACH ROW
EXECUTE FUNCTION public.reject_platform_owner_subscription_request();
