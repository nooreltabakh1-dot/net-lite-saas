-- Distinguish a renewal requested before expiry from a renewal after expiry.
-- Early renewal extends the same subscription after its current end date.
-- Expired renewal starts a new monthly cycle from approval time.

ALTER TABLE public.platform_subscription_requests
  DROP CONSTRAINT IF EXISTS platform_subscription_requests_request_type_check;

ALTER TABLE public.platform_subscription_requests
  ADD CONSTRAINT platform_subscription_requests_request_type_check
  CHECK (request_type IN ('subscribe', 'renew', 'early_renew', 'upgrade'));

-- Preserve the meaning of requests already submitted as renewals while
-- the merchant's paid subscription was still active: those were early renewals.
UPDATE public.platform_subscription_requests r
SET request_type = 'early_renew'
FROM public.platform_subscriptions s
WHERE s.tenant_id = r.tenant_id
  AND r.request_type = 'renew'
  AND r.status = 'pending'
  AND s.status = 'active'
  AND s.ends_at > now();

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
  v_method_type text;
BEGIN
  IF public.is_owner() THEN
    RAISE EXCEPTION 'حساب مالك المنصة لا يمكنه إنشاء طلب اشتراك كتاجر';
  END IF;

  IF NEW.tenant_id <> public.current_tenant_id() OR NEW.requested_by <> auth.uid() THEN
    RAISE EXCEPTION 'غير مسموح بإنشاء طلب اشتراك لهذا النشاط';
  END IF;

  IF NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'حالة الطلب الأولية يجب أن تكون قيد المراجعة';
  END IF;

  SELECT m.method_type
  INTO v_method_type
  FROM public.platform_payment_methods m
  WHERE m.id = NEW.payment_method_id
    AND m.is_active;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'طريقة الدفع غير متاحة';
  END IF;

  IF NEW.is_bank_transfer IS DISTINCT FROM (v_method_type = 'bank') THEN
    RAISE EXCEPTION 'نوع التحويل لا يتوافق مع طريقة الدفع المختارة';
  END IF;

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
      RAISE EXCEPTION 'لديك اشتراك نشط؛ استخدم طلب زيادة السعة أو التجديد المبكر';
    END IF;
    NEW.amount := NEW.requested_customer_limit;

  ELSIF NEW.request_type = 'renew' THEN
    IF NOT v_has_subscription OR v_sub.status = 'free' THEN
      RAISE EXCEPTION 'لا يوجد اشتراك سابق لتجديده';
    END IF;
    IF v_sub.status = 'active' AND v_sub.ends_at > now() THEN
      RAISE EXCEPTION 'اشتراكك ما زال نشطًا؛ استخدم قسم التجديد المبكر';
    END IF;
    NEW.amount := NEW.requested_customer_limit;

  ELSIF NEW.request_type = 'early_renew' THEN
    IF NOT v_has_subscription OR v_sub.status <> 'active' OR v_sub.ends_at IS NULL OR v_sub.ends_at <= now() THEN
      RAISE EXCEPTION 'التجديد المبكر متاح فقط أثناء سريان الاشتراك الحالي';
    END IF;
    IF NEW.requested_customer_limit <> v_sub.customer_limit THEN
      RAISE EXCEPTION 'التجديد المبكر يحافظ على نفس سعة الاشتراك الحالي؛ استخدم طلب زيادة العملاء لتغيير السعة';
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

CREATE OR REPLACE FUNCTION public.apply_platform_subscription_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, storage
AS $function$
DECLARE
  v_sub public.platform_subscriptions%rowtype;
  v_start timestamptz;
  v_has_subscription boolean;
  v_active_customer_count bigint;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'لا يمكن تغيير حالة طلب تمت مراجعته بالفعل';
    END IF;

    IF NEW.status = 'approved' THEN
      IF NEW.proof_path IS NULL OR NOT EXISTS (
        SELECT 1
        FROM storage.objects o
        WHERE o.bucket_id = 'platform-subscription-proofs'
          AND o.name = NEW.proof_path
      ) THEN
        RAISE EXCEPTION 'لا يمكن اعتماد الطلب دون وجود إثبات تحويل صالح';
      END IF;

      PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text, 0));

      SELECT count(*)
      INTO v_active_customer_count
      FROM public.customers
      WHERE tenant_id = NEW.tenant_id
        AND status <> 'archived';

      IF NEW.requested_customer_limit < greatest(10, v_active_customer_count) THEN
        RAISE EXCEPTION 'لا يمكن اعتماد سعة أقل من عدد العملاء الحاليين غير المؤرشفين. ارفض الطلب واطلب من التاجر تقديم طلب بسعة مناسبة.';
      END IF;

      SELECT *
      INTO v_sub
      FROM public.platform_subscriptions
      WHERE tenant_id = NEW.tenant_id
      FOR UPDATE;
      v_has_subscription := FOUND;

      IF NEW.request_type = 'subscribe'
        AND v_has_subscription
        AND v_sub.status = 'active'
        AND v_sub.ends_at > now() THEN
        RAISE EXCEPTION 'يوجد اشتراك نشط بالفعل؛ لا يمكن اعتماد اشتراك جديد قبل انتهاء الدورة الحالية.';

      ELSIF NEW.request_type = 'renew' THEN
        IF NOT v_has_subscription OR v_sub.status = 'free' THEN
          RAISE EXCEPTION 'لا يوجد اشتراك مدفوع سابق لتجديده';
        END IF;
        IF v_sub.status = 'active' AND v_sub.ends_at > now() THEN
          RAISE EXCEPTION 'الاشتراك ما زال نشطًا؛ لا يمكن اعتماد تجديد عادي قبل انتهاء الدورة.';
        END IF;

      ELSIF NEW.request_type = 'early_renew' THEN
        IF NOT v_has_subscription OR v_sub.status = 'free' THEN
          RAISE EXCEPTION 'لا يوجد اشتراك مدفوع لتجديده مبكرًا';
        END IF;
        IF v_sub.status = 'active' AND v_sub.ends_at > now()
          AND NEW.requested_customer_limit <> v_sub.customer_limit THEN
          RAISE EXCEPTION 'التجديد المبكر يجب أن يحافظ على سعة الاشتراك الحالي';
        END IF;
      END IF;

      IF NEW.request_type = 'upgrade' THEN
        IF NOT v_has_subscription
          OR v_sub.status <> 'active'
          OR v_sub.ends_at IS NULL
          OR v_sub.ends_at <= now() THEN
          RAISE EXCEPTION 'انتهى الاشتراك قبل اعتماد الزيادة';
        END IF;
        IF NEW.requested_customer_limit <= v_sub.customer_limit THEN
          RAISE EXCEPTION 'سعة الزيادة يجب أن تكون أكبر من الحد الحالي';
        END IF;

        UPDATE public.platform_subscriptions
        SET customer_limit = NEW.requested_customer_limit, updated_at = now()
        WHERE tenant_id = NEW.tenant_id;
      ELSE
        v_start := CASE
          WHEN NEW.request_type = 'early_renew' AND v_has_subscription AND v_sub.ends_at > now()
            THEN v_sub.ends_at
          ELSE now()
        END;

        INSERT INTO public.platform_subscriptions(
          tenant_id, customer_limit, starts_at, ends_at, status, updated_at
        )
        VALUES (
          NEW.tenant_id,
          NEW.requested_customer_limit,
          v_start,
          v_start + interval '1 month',
          'active',
          now()
        )
        ON CONFLICT (tenant_id) DO UPDATE SET
          customer_limit = EXCLUDED.customer_limit,
          starts_at = EXCLUDED.starts_at,
          ends_at = EXCLUDED.ends_at,
          status = 'active',
          updated_at = now();
      END IF;

      NEW.reviewed_at := now();
    ELSIF NEW.status = 'rejected' THEN
      NEW.reviewed_at := now();
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.apply_platform_subscription_request()
FROM PUBLIC, anon, authenticated;
