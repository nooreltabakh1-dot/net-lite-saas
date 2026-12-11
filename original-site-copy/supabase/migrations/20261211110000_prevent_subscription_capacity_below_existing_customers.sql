-- A renewal after expiry may lower the old subscription limit, but never
-- below the merchant's current non-archived customer count.
CREATE OR REPLACE FUNCTION public.prepare_platform_subscription_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, auth
AS $function$
DECLARE
  v_sub public.platform_subscriptions%rowtype;
  v_days numeric;
  v_total_days numeric;
  v_active_customer_count bigint;
  v_has_subscription boolean;
BEGIN
  IF NEW.tenant_id <> public.current_tenant_id() OR NEW.requested_by <> auth.uid() THEN
    RAISE EXCEPTION 'غير مسموح بإنشاء طلب اشتراك لهذا النشاط';
  END IF;

  IF NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'حالة الطلب الأولية يجب أن تكون قيد المراجعة';
  END IF;

  IF NEW.payment_method_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.platform_payment_methods m
    WHERE m.id = NEW.payment_method_id AND m.is_active
  ) THEN
    RAISE EXCEPTION 'طريقة الدفع غير متاحة';
  END IF;

  -- Share the same transaction lock used by customer inserts/restores so
  -- the capacity check cannot race with a customer being activated.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text, 0));

  SELECT *
  INTO v_sub
  FROM public.platform_subscriptions
  WHERE tenant_id = NEW.tenant_id;
  v_has_subscription := FOUND;

  SELECT count(*)
  INTO v_active_customer_count
  FROM public.customers
  WHERE tenant_id = NEW.tenant_id
    AND status <> 'archived';

  IF NEW.requested_customer_limit < greatest(10, v_active_customer_count) THEN
    RAISE EXCEPTION 'السعة المطلوبة أقل من عدد العملاء الحاليين. اختر سعة لا تقل عن عدد عملائك غير المؤرشفين.';
  END IF;

  IF NEW.request_type = 'subscribe' THEN
    IF v_has_subscription AND v_sub.status = 'active' AND v_sub.ends_at > now() THEN
      RAISE EXCEPTION 'لديك اشتراك نشط؛ استخدم طلب زيادة السعة أو التجديد';
    END IF;
    NEW.amount := NEW.requested_customer_limit;
  ELSIF NEW.request_type = 'renew' THEN
    IF NOT v_has_subscription THEN
      RAISE EXCEPTION 'لا يوجد اشتراك سابق لتجديده';
    END IF;
    IF v_sub.status = 'active' AND v_sub.ends_at > now()
      AND NEW.requested_customer_limit <> v_sub.customer_limit THEN
      RAISE EXCEPTION 'أثناء الاشتراك النشط استخدم طلب زيادة السعة، ولا يمكن تخفيض الحد قبل انتهاء الدورة';
    END IF;
    NEW.amount := NEW.requested_customer_limit;
  ELSIF NEW.request_type = 'upgrade' THEN
    IF NOT v_has_subscription OR v_sub.status <> 'active' OR v_sub.ends_at <= now() THEN
      RAISE EXCEPTION 'لا يمكن زيادة السعة بعد انتهاء الاشتراك؛ قدم طلب تجديد';
    END IF;
    IF NEW.requested_customer_limit <= v_sub.customer_limit THEN
      RAISE EXCEPTION 'عدد العملاء الجديد يجب أن يكون أكبر من الحد الحالي';
    END IF;
    v_days := greatest(0, extract(epoch from (v_sub.ends_at - now())) / 86400.0);
    v_total_days := greatest(1, extract(epoch from (v_sub.ends_at - v_sub.starts_at)) / 86400.0);
    NEW.amount := round(((NEW.requested_customer_limit - v_sub.customer_limit) * v_days / v_total_days)::numeric, 2);
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.prepare_platform_subscription_request()
FROM PUBLIC, anon, authenticated;
