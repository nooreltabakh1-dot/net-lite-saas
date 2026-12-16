-- New merchant trials: exactly 30 days from the original registration request,
-- with 100 customer slots during the trial. Existing subscriptions are not backfilled.
-- After the trial, the effective free-tier customer cap returns to 10 without
-- deleting or modifying any existing customer records.

CREATE OR REPLACE FUNCTION public.start_new_merchant_premium_trial()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_trial_started_at timestamptz;
BEGIN
  IF NEW.role <> 'owner' OR NEW.status <> 'active' THEN
    RETURN NEW;
  END IF;

  -- The platform owner is never a merchant and must never receive a trial.
  IF EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = NEW.user_id AND ur.role = 'owner'
  ) THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tenants t
    WHERE t.id = NEW.tenant_id AND t.status = 'active'
  ) THEN
    RETURN NEW;
  END IF;

  -- Merchant applications are submitted before the owner approves them.
  -- Start the trial at the original registration request timestamp, not at
  -- the later approval/invitation timestamp.
  SELECT a.created_at
  INTO v_trial_started_at
  FROM public.tenant_application_onboarding o
  JOIN public.tenant_applications a ON a.id = o.application_id
  WHERE o.tenant_id = NEW.tenant_id
  ORDER BY o.created_at DESC
  LIMIT 1;

  v_trial_started_at := COALESCE(v_trial_started_at, now());

  INSERT INTO public.platform_subscriptions (
    tenant_id, customer_limit, status, trial_started_at, trial_ends_at, updated_at
  )
  VALUES (
    NEW.tenant_id,
    100,
    'free',
    v_trial_started_at,
    v_trial_started_at + interval '30 days',
    now()
  )
  ON CONFLICT (tenant_id) DO NOTHING;

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.start_new_merchant_premium_trial()
FROM PUBLIC, anon, authenticated, service_role;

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
  v_customer_limit integer := 10;
  v_has_subscription boolean := false;
  v_consumes_capacity boolean := false;
BEGIN
  IF public.is_owner() THEN
    RETURN coalesce(NEW, OLD);
  END IF;

  v_tenant := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  IF v_tenant IS NULL THEN
    RETURN coalesce(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'customers' THEN
    IF TG_OP = 'INSERT' THEN
      v_consumes_capacity := NEW.status <> 'archived';
    ELSIF TG_OP = 'UPDATE' THEN
      v_consumes_capacity := OLD.status = 'archived' AND NEW.status <> 'archived';
    END IF;

    IF v_consumes_capacity THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::text, 0));
    END IF;
  END IF;

  IF public.current_tenant_id() = v_tenant
     AND EXISTS (
       SELECT 1
       FROM public.platform_release_settings s
       WHERE s.id = true
         AND s.test_tenant_id = v_tenant
     ) THEN
    RETURN coalesce(NEW, OLD);
  END IF;

  SELECT *
  INTO v_sub
  FROM public.platform_subscriptions
  WHERE tenant_id = v_tenant;
  v_has_subscription := FOUND;

  IF v_has_subscription THEN
    v_customer_limit := coalesce(v_sub.customer_limit, 10);

    -- A 100-customer trial falls back to the regular free-plan limit after
    -- its expiry. Existing customers are retained; this only blocks new
    -- activations/restorations once the free-tier capacity is reached.
    IF v_sub.status = 'free'
       AND v_sub.trial_ends_at IS NOT NULL
       AND v_sub.trial_ends_at <= now() THEN
      v_customer_limit := 10;
    END IF;
  END IF;

  IF v_has_subscription AND v_sub.status = 'active' AND v_sub.ends_at <= now() THEN
    UPDATE public.platform_subscriptions
    SET status = 'expired', updated_at = now()
    WHERE tenant_id = v_tenant;
    RAISE EXCEPTION 'انتهى اشتراك المنصة. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  END IF;

  IF v_has_subscription AND v_sub.status = 'expired' THEN
    RAISE EXCEPTION 'اشتراك المنصة منتهي. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  END IF;

  IF v_consumes_capacity THEN
    SELECT count(*)
    INTO v_count
    FROM public.customers
    WHERE tenant_id = v_tenant
      AND status <> 'archived';

    IF v_count >= v_customer_limit THEN
      RAISE EXCEPTION 'وصلت للحد الأقصى للعملاء في خطتك. اختر اشتراكًا أكبر لإضافة عملاء جدد.';
    END IF;
  END IF;

  RETURN coalesce(NEW, OLD);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.guard_tenant_writes_for_platform_subscription()
FROM PUBLIC, anon, authenticated;
