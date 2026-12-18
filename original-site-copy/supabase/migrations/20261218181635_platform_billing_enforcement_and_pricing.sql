-- Enforce global free mode and server-side unit pricing/discount snapshots.
-- Historical request amounts and revenue ledger entries are intentionally untouched.

ALTER TABLE public.platform_subscription_requests
  ADD COLUMN IF NOT EXISTS unit_price_snapshot numeric(12,2),
  ADD COLUMN IF NOT EXISTS discount_percent_snapshot numeric(5,2),
  ADD COLUMN IF NOT EXISTS gross_amount_snapshot numeric(12,2),
  ADD COLUMN IF NOT EXISTS discount_amount_snapshot numeric(12,2);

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

  IF public.platform_free_mode_enabled() THEN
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

CREATE OR REPLACE FUNCTION public.prepare_platform_subscription_request()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_sub public.platform_subscriptions%rowtype;
  v_days numeric;
  v_total_days numeric;
  v_active_customer_count bigint;
  v_has_subscription boolean;
  v_method_type text;
  v_unit_price numeric;
  v_discount_percent numeric;
  v_discount_audience text;
  v_discount_started_at timestamptz;
  v_tenant_created_at timestamptz;
  v_billable_units numeric;
  v_gross_amount numeric;
BEGIN
  IF public.is_owner() THEN
    RAISE EXCEPTION 'حساب مالك المنصة لا يمكنه إنشاء طلب اشتراك كتاجر';
  END IF;

  IF public.platform_free_mode_enabled() THEN
    RAISE EXCEPTION 'المنصة مجانية بالكامل حاليًا؛ لا توجد طلبات دفع أو تجديد أثناء هذه الفترة.';
  END IF;

  IF NEW.tenant_id <> public.current_tenant_id() OR NEW.requested_by <> auth.uid() THEN
    RAISE EXCEPTION 'غير مسموح بإنشاء طلب اشتراك لهذا النشاط';
  END IF;

  IF NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'حالة الطلب الأولية يجب أن تكون قيد المراجعة';
  END IF;

  -- Do not trust a client-supplied created_at value for grace-period checks.
  NEW.created_at := now();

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

  -- A renewal during the grace period restores the previous paid capacity.
  -- The merchant cannot reduce the old limit as part of this renewal.
  IF NEW.request_type = 'renew'
     AND v_has_subscription
     AND v_sub.status <> 'free'
     AND v_sub.ends_at IS NOT NULL
     AND v_sub.ends_at > now() - interval '30 days' THEN
    NEW.requested_customer_limit := v_sub.customer_limit;
  END IF;

  SELECT count(*)
  INTO v_active_customer_count
  FROM public.customers
  WHERE tenant_id = NEW.tenant_id
    AND status <> 'archived';

  IF NEW.requested_customer_limit < greatest(10, v_active_customer_count) THEN
    RAISE EXCEPTION 'السعة المطلوبة أقل من عدد العملاء الحاليين. اختر سعة لا تقل عن عدد عملائك غير المؤرشفين.';
  END IF;

  IF NEW.request_type = 'subscribe' THEN
    IF v_has_subscription AND v_sub.status <> 'free' THEN
      IF v_sub.status = 'active' AND v_sub.ends_at > now() THEN
        RAISE EXCEPTION 'لديك اشتراك نشط؛ استخدم طلب زيادة السعة أو التجديد المبكر';
      ELSIF v_sub.ends_at IS NULL OR v_sub.ends_at <= now() - interval '30 days' THEN
        RAISE EXCEPTION 'جارٍ إكمال الرجوع التلقائي للخطة المجانية؛ حاول تقديم طلب اشتراك جديد بعد اكتمال العملية.';
      ELSE
        RAISE EXCEPTION 'اشتراكك داخل مهلة الاحتفاظ؛ استخدم طلب تجديد الاشتراك لاستعادة سعتك السابقة.';
      END IF;
    END IF;
    v_billable_units := NEW.requested_customer_limit;

  ELSIF NEW.request_type = 'renew' THEN
    IF NOT v_has_subscription OR v_sub.status = 'free' THEN
      RAISE EXCEPTION 'لا يوجد اشتراك مدفوع سابق لتجديده';
    END IF;
    IF v_sub.ends_at IS NULL OR v_sub.ends_at <= now() - interval '30 days' THEN
      RAISE EXCEPTION 'انتهت مهلة التجديد البالغة 30 يومًا؛ انتظر الرجوع للخطة المجانية ثم قدم اشتراكًا جديدًا.';
    END IF;
    IF v_sub.status = 'active' AND v_sub.ends_at > now() THEN
      RAISE EXCEPTION 'اشتراكك ما زال نشطًا؛ استخدم قسم التجديد المبكر';
    END IF;
    v_billable_units := v_sub.customer_limit;

  ELSIF NEW.request_type = 'early_renew' THEN
    IF NOT v_has_subscription OR v_sub.status <> 'active' OR v_sub.ends_at IS NULL OR v_sub.ends_at <= now() THEN
      RAISE EXCEPTION 'التجديد المبكر متاح فقط أثناء سريان الاشتراك الحالي';
    END IF;
    IF NEW.requested_customer_limit <> v_sub.customer_limit THEN
      RAISE EXCEPTION 'التجديد المبكر يحافظ على نفس سعة الاشتراك الحالي؛ استخدم طلب زيادة العملاء لتغيير السعة';
    END IF;
    v_billable_units := NEW.requested_customer_limit;

  ELSIF NEW.request_type = 'upgrade' THEN
    IF NOT v_has_subscription OR v_sub.status <> 'active' OR v_sub.ends_at <= now() THEN
      RAISE EXCEPTION 'لا يمكن زيادة السعة بعد انتهاء الاشتراك؛ قدم طلب تجديد';
    END IF;
    IF NEW.requested_customer_limit <= v_sub.customer_limit THEN
      RAISE EXCEPTION 'عدد العملاء الجديد يجب أن يكون أكبر من الحد الحالي';
    END IF;
    v_days := greatest(0, extract(epoch from (v_sub.ends_at - now())) / 86400.0);
    v_total_days := greatest(1, extract(epoch from (v_sub.ends_at - v_sub.starts_at)) / 86400.0);
    v_billable_units := round(((NEW.requested_customer_limit - v_sub.customer_limit) * v_days / v_total_days)::numeric, 2);
  END IF;

  SELECT price_per_customer, discount_percent, discount_audience, discount_started_at
    INTO v_unit_price, v_discount_percent, v_discount_audience, v_discount_started_at
  FROM public.platform_billing_settings
  WHERE id = true;

  SELECT created_at INTO v_tenant_created_at
  FROM public.tenants WHERE id = NEW.tenant_id;

  v_unit_price := coalesce(v_unit_price, 1);
  v_discount_percent := coalesce(v_discount_percent, 0);
  IF v_discount_audience = 'new'
     AND v_tenant_created_at < v_discount_started_at THEN
    v_discount_percent := 0;
  ELSIF v_discount_audience = 'existing'
     AND v_tenant_created_at >= v_discount_started_at THEN
    v_discount_percent := 0;
  ELSIF v_discount_audience NOT IN ('new', 'existing', 'all') THEN
    v_discount_percent := 0;
  END IF;

  v_gross_amount := round(coalesce(v_billable_units, 0) * v_unit_price, 2);
  NEW.amount := round(v_gross_amount * (1 - v_discount_percent / 100), 2);
  NEW.unit_price_snapshot := v_unit_price;
  NEW.discount_percent_snapshot := v_discount_percent;
  NEW.gross_amount_snapshot := v_gross_amount;
  NEW.discount_amount_snapshot := round(v_gross_amount - NEW.amount, 2);

  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.apply_platform_subscription_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'storage'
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
      IF public.platform_free_mode_enabled() THEN
        RAISE EXCEPTION 'لا يمكن اعتماد طلب اشتراك أثناء تفعيل المجانية الشاملة.';
      END IF;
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
        IF v_sub.ends_at IS NULL OR NEW.created_at > v_sub.ends_at + interval '30 days' THEN
          RAISE EXCEPTION 'طلب التجديد تم تقديمه بعد انتهاء مهلة الاحتفاظ البالغة 30 يومًا.';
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

CREATE OR REPLACE FUNCTION public.user_can_use_linked_accounts(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_tenant_id uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = p_user_id AND ur.role = 'owner'
  ) THEN
    RETURN true;
  END IF;

  SELECT tm.tenant_id
    INTO v_tenant_id
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.user_id = p_user_id
    AND tm.status = 'active'
    AND tm.role IN ('owner', 'admin')
    AND t.status IN ('active', 'trial')
  LIMIT 1;

  IF v_tenant_id IS NULL THEN
    RETURN false;
  END IF;

  IF public.platform_free_mode_enabled() THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.platform_release_settings prs
    WHERE prs.id = true AND prs.test_tenant_id = v_tenant_id
  ) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.platform_subscriptions ps
    WHERE ps.tenant_id = v_tenant_id
      AND (
        (ps.status = 'active' AND ps.ends_at IS NOT NULL AND ps.ends_at > now())
        OR (ps.status = 'free' AND ps.trial_ends_at IS NOT NULL AND ps.trial_ends_at > now())
      )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_expired_platform_subscriptions()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_tenant_id uuid;
  v_sub public.platform_subscriptions%rowtype;
BEGIN
  IF public.platform_free_mode_enabled() THEN
    RETURN;
  END IF;

  -- First mark newly expired paid subscriptions. The grace clock is anchored
  -- to ends_at, never to updated_at or the time this scheduled job last ran.
  UPDATE public.platform_subscriptions ps
  SET status = 'expired', updated_at = now()
  WHERE ps.status = 'active'
    AND ps.ends_at IS NOT NULL
    AND ps.ends_at <= now()
    AND NOT EXISTS (
      SELECT 1
      FROM public.tenant_memberships owner_membership
      JOIN public.user_roles owner_role
        ON owner_role.user_id = owner_membership.user_id
       AND owner_role.role = 'owner'
      WHERE owner_membership.tenant_id = ps.tenant_id
        AND owner_membership.role = 'owner'
        AND owner_membership.status = 'active'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.platform_release_settings prs
      WHERE prs.id = true
        AND prs.test_tenant_id = ps.tenant_id
    );

  -- Process in small batches. Use the same tenant advisory lock as renewal
  -- submission/approval, then re-read the subscription under a row lock.
  FOR v_tenant_id IN
    SELECT ps.tenant_id
    FROM public.platform_subscriptions ps
    WHERE ps.status = 'expired'
      AND ps.ends_at IS NOT NULL
      AND ps.ends_at <= now() - interval '30 days'
      AND NOT EXISTS (
      SELECT 1
      FROM public.tenant_memberships owner_membership
      JOIN public.user_roles owner_role
        ON owner_role.user_id = owner_membership.user_id
       AND owner_role.role = 'owner'
      WHERE owner_membership.tenant_id = ps.tenant_id
        AND owner_membership.role = 'owner'
        AND owner_membership.status = 'active'
    )
      AND NOT EXISTS (
        SELECT 1
        FROM public.platform_release_settings prs
        WHERE prs.id = true
          AND prs.test_tenant_id = ps.tenant_id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.platform_subscription_requests r
        WHERE r.tenant_id = ps.tenant_id
          AND r.status = 'pending'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.tenant_account_deletion_jobs j
        WHERE j.tenant_id = ps.tenant_id
          AND j.status <> 'completed'
      )
    ORDER BY ps.ends_at, ps.tenant_id
    LIMIT 100
  LOOP
    -- Isolate each merchant in its own subtransaction. A failure for one
    -- tenant must not roll back or block cleanup for any other tenant.
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant_id::text, 0));

    SELECT *
    INTO v_sub
    FROM public.platform_subscriptions
    WHERE tenant_id = v_tenant_id
    FOR UPDATE;

    IF NOT FOUND
       OR v_sub.status <> 'expired'
       OR v_sub.ends_at IS NULL
       OR v_sub.ends_at > now() - interval '30 days' THEN
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.platform_subscription_requests r
      WHERE r.tenant_id = v_tenant_id
        AND r.status = 'pending'
    ) OR EXISTS (
      SELECT 1
      FROM public.tenant_account_deletion_jobs j
      WHERE j.tenant_id = v_tenant_id
        AND j.status <> 'completed'
    ) THEN
      CONTINUE;
    END IF;

    -- Change this tenant's subscription to free first, inside the same
    -- transaction. The existing write-guard then permits only this tenant's
    -- customer cascades. If any child trigger/FK fails, the entire transaction
    -- rolls back, including this status change.
    UPDATE public.platform_subscriptions
    SET status = 'free',
        customer_limit = 10,
        trial_started_at = NULL,
        trial_ends_at = NULL,
        updated_at = now()
    WHERE tenant_id = v_tenant_id
      AND status = 'expired'
      AND ends_at <= now() - interval '30 days';

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    -- Preserve exactly the 10 oldest customer records for this tenant.
    -- Composite (tenant_id, customer_id) foreign keys and tenant-scoped DELETE
    -- ensure customer-owned rows of other merchants cannot be cascaded.
    -- Invoice deletion triggers enqueue this tenant's image paths for the
    -- existing invoice-image cleanup consumer.
    DELETE FROM public.customers c
    WHERE c.tenant_id = v_tenant_id
      AND c.id IN (
        SELECT customer.id
        FROM public.customers customer
        WHERE customer.tenant_id = v_tenant_id
        ORDER BY customer.created_at ASC, customer.id ASC
        OFFSET 10
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Expired subscription cleanup skipped for tenant %: %',
        v_tenant_id, SQLERRM;
    END;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.user_can_use_linked_accounts(uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.user_can_use_linked_accounts(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.process_expired_platform_subscriptions()
FROM PUBLIC, anon, authenticated, service_role;
