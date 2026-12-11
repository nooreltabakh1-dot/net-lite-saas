-- The platform owner is a platform identity, not a merchant tenant.
-- Enforce this in the existing request trigger, avoiding a second trigger and
-- an additional SECURITY DEFINER function in the exposed public schema.

CREATE OR REPLACE FUNCTION public.prepare_platform_subscription_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_sub public.platform_subscriptions%rowtype;
  v_days numeric;
  v_total_days numeric;
BEGIN
  IF public.is_owner() THEN
    RAISE EXCEPTION 'حساب مالك المنصة لا يمكنه إنشاء طلب اشتراك كتاجر';
  END IF;

  IF NEW.tenant_id <> public.current_tenant_id()
    OR NEW.requested_by <> auth.uid() THEN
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

  SELECT * INTO v_sub
  FROM public.platform_subscriptions
  WHERE tenant_id = NEW.tenant_id;

  IF NEW.request_type = 'subscribe' THEN
    IF FOUND AND v_sub.status = 'active' AND v_sub.ends_at > now() THEN
      RAISE EXCEPTION 'لديك اشتراك نشط؛ استخدم طلب زيادة السعة أو التجديد';
    END IF;
    NEW.amount := NEW.requested_customer_limit;
  ELSIF NEW.request_type = 'renew' THEN
    IF NOT FOUND THEN
      RAISE EXCEPTION 'لا يوجد اشتراك سابق لتجديده';
    END IF;
    NEW.amount := NEW.requested_customer_limit;
  ELSIF NEW.request_type = 'upgrade' THEN
    IF NOT FOUND OR v_sub.status <> 'active' OR v_sub.ends_at <= now() THEN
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
