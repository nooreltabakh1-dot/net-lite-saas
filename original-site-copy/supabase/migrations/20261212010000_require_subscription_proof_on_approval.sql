-- Enforce payment-proof integrity and one-way review transitions at the
-- database boundary, not only in the owner's browser UI.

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

      -- Serialize with customer inserts/restorations and request creation.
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

      -- Recheck request assumptions because the subscription may have changed
      -- after the merchant submitted this request.
      IF NEW.request_type = 'subscribe'
        AND v_has_subscription
        AND v_sub.status = 'active'
        AND v_sub.ends_at > now() THEN
        RAISE EXCEPTION 'يوجد اشتراك نشط بالفعل؛ لا يمكن اعتماد اشتراك جديد قبل انتهاء الدورة الحالية.';
      ELSIF NEW.request_type = 'renew' THEN
        IF NOT v_has_subscription OR v_sub.status = 'free' THEN
          RAISE EXCEPTION 'لا يوجد اشتراك مدفوع سابق لتجديده';
        END IF;
        IF v_sub.status = 'active'
          AND v_sub.ends_at > now()
          AND NEW.requested_customer_limit <> v_sub.customer_limit THEN
          RAISE EXCEPTION 'لا يمكن تخفيض السعة أثناء الاشتراك النشط. ارفض الطلب واطلب من التاجر تقديم طلب مناسب.';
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
          WHEN NEW.request_type = 'renew' AND v_has_subscription AND v_sub.ends_at > now()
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
