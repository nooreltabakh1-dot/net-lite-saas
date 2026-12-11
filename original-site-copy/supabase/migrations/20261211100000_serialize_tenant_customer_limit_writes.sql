-- Serialize customer creation per tenant before enforcing the platform customer limit.
-- Without a stable per-tenant lock, concurrent inserts can both observe the same
-- count and exceed the configured customer_limit.
CREATE OR REPLACE FUNCTION public.guard_tenant_writes_for_platform_subscription()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_tenant uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_count bigint;
BEGIN
  IF public.is_owner() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_tenant := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  IF v_tenant IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- The tenant row exists even when the merchant is on the free tier and has
  -- no platform_subscriptions row. Locking it serializes all customer inserts
  -- for this tenant, including the first ten free customers.
  IF TG_TABLE_NAME = 'customers' AND TG_OP = 'INSERT' THEN
    PERFORM 1
    FROM public.tenants
    WHERE id = v_tenant
    FOR UPDATE;
  END IF;

  SELECT *
  INTO v_sub
  FROM public.platform_subscriptions
  WHERE tenant_id = v_tenant;

  IF FOUND AND v_sub.status = 'active' AND v_sub.ends_at <= now() THEN
    UPDATE public.platform_subscriptions
    SET status = 'expired', updated_at = now()
    WHERE tenant_id = v_tenant;
    RAISE EXCEPTION 'انتهى اشتراك المنصة. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  END IF;

  IF FOUND AND v_sub.status = 'expired' THEN
    RAISE EXCEPTION 'اشتراك المنصة منتهي. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  END IF;

  IF TG_TABLE_NAME = 'customers' AND TG_OP = 'INSERT' THEN
    SELECT count(*)
    INTO v_count
    FROM public.customers
    WHERE tenant_id = v_tenant
      AND status <> 'archived';

    IF v_count >= COALESCE(v_sub.customer_limit, 10) THEN
      RAISE EXCEPTION 'وصلت للحد الأقصى للعملاء في خطتك. اختر اشتراكًا أكبر لإضافة عملاء جدد.';
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.guard_tenant_writes_for_platform_subscription()
FROM PUBLIC, anon, authenticated;
