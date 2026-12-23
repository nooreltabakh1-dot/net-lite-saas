-- Three fixed platform plans: 250, 500 and 1000 customers, monthly or annual.
-- Prices live only in public.platform_plans so the owner can change a number
-- without a code change. The write guard still reads platform_subscriptions
-- .customer_limit, so enforcement is unchanged.
--
-- Annual terms are paid for 12 months and served for 13.
-- Merchants who subscribe above their plan's cap pay the plan's own
-- per-customer rate for each extra customer (100/250 = 0.40, 175/500 = 0.35,
-- 300/1000 = 0.30 EGP per customer per month).
-- Subscriptions created before this migration keep their customer_limit and
-- their per-customer price until the merchant moves to a plan.

CREATE TABLE IF NOT EXISTS public.platform_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  customer_limit integer NOT NULL CHECK (customer_limit >= 10),
  monthly_price numeric(12,2) NOT NULL CHECK (monthly_price >= 0),
  annual_paid_months integer NOT NULL DEFAULT 12 CHECK (annual_paid_months >= 1),
  annual_bonus_months integer NOT NULL DEFAULT 1 CHECK (annual_bonus_months >= 0),
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.platform_plans (code, name, customer_limit, monthly_price, sort_order)
VALUES
  ('starter', 'الباقة الأساسية', 250, 100.00, 1),
  ('growth',  'الباقة المتوسطة', 500, 175.00, 2),
  ('scale',   'الباقة الكبيرة',  1000, 300.00, 3)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.platform_plans ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.platform_plans TO authenticated;

DROP POLICY IF EXISTS platform_plans_read_authenticated ON public.platform_plans;
CREATE POLICY platform_plans_read_authenticated
  ON public.platform_plans FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS platform_plans_owner_write ON public.platform_plans;
CREATE POLICY platform_plans_owner_write
  ON public.platform_plans FOR ALL TO authenticated
  USING (public.is_owner()) WITH CHECK (public.is_owner());

ALTER TABLE public.platform_subscription_requests
  ADD COLUMN IF NOT EXISTS plan_id uuid REFERENCES public.platform_plans(id),
  ADD COLUMN IF NOT EXISTS term text NOT NULL DEFAULT 'monthly';

ALTER TABLE public.platform_subscriptions
  ADD COLUMN IF NOT EXISTS plan_id uuid REFERENCES public.platform_plans(id),
  ADD COLUMN IF NOT EXISTS term text NOT NULL DEFAULT 'monthly';

DO $do$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.platform_subscription_requests'::regclass
      AND conname = 'platform_subscription_requests_term_check'
  ) THEN
    ALTER TABLE public.platform_subscription_requests
      ADD CONSTRAINT platform_subscription_requests_term_check
      CHECK (term IN ('monthly', 'annual'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.platform_subscriptions'::regclass
      AND conname = 'platform_subscriptions_term_check'
  ) THEN
    ALTER TABLE public.platform_subscriptions
      ADD CONSTRAINT platform_subscriptions_term_check
      CHECK (term IN ('monthly', 'annual'));
  END IF;
END
$do$;

CREATE OR REPLACE FUNCTION public.prepare_platform_subscription_request()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_sub public.platform_subscriptions%rowtype;
  v_plan public.platform_plans%rowtype;
  v_has_plan boolean := false;
  v_term text;
  v_paid_months integer := 1;
  v_plan_limit integer;
  v_rate numeric;
  v_extra integer;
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

  v_term := coalesce(NEW.term, 'monthly');
  IF v_term NOT IN ('monthly', 'annual') THEN
    RAISE EXCEPTION 'مدة الاشتراك غير معروفة';
  END IF;
  NEW.term := v_term;

  SELECT *
  INTO v_sub
  FROM public.platform_subscriptions
  WHERE tenant_id = NEW.tenant_id;
  v_has_subscription := FOUND;

  -- The plan is either the one the merchant picked or the one he already has.
  IF NEW.plan_id IS NOT NULL THEN
    SELECT * INTO v_plan
    FROM public.platform_plans
    WHERE id = NEW.plan_id AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الباقة المختارة غير متاحة';
    END IF;
    v_has_plan := true;
  ELSIF v_has_subscription AND v_sub.plan_id IS NOT NULL THEN
    SELECT * INTO v_plan FROM public.platform_plans WHERE id = v_sub.plan_id;
    v_has_plan := FOUND;
    IF v_has_plan THEN
      NEW.plan_id := v_plan.id;
    END IF;
  END IF;

  -- A renewal during the grace period restores the previous paid capacity.
  -- The merchant cannot reduce the old limit as part of this renewal.
  IF NEW.request_type = 'renew'
     AND v_has_subscription
     AND v_sub.status <> 'free'
     AND v_sub.ends_at IS NOT NULL
     AND v_sub.ends_at > now() - interval '30 days' THEN
    NEW.requested_customer_limit := v_sub.customer_limit;
  END IF;

  -- An early renewal keeps the capacity the merchant already paid for.
  IF NEW.request_type = 'early_renew' AND v_has_subscription THEN
    NEW.requested_customer_limit := v_sub.customer_limit;
  END IF;

  SELECT count(*)
  INTO v_active_customer_count
  FROM public.customers
  WHERE tenant_id = NEW.tenant_id
    AND status <> 'archived';

  IF v_has_plan THEN
    -- A merchant is never pushed below his plan's capacity or below the
    -- customers he already has; the extra customers are billed at the plan rate.
    IF NEW.request_type IN ('subscribe', 'renew', 'early_renew') THEN
      NEW.requested_customer_limit := greatest(
        coalesce(NEW.requested_customer_limit, v_plan.customer_limit),
        v_plan.customer_limit,
        v_active_customer_count
      );
    END IF;
    IF NEW.requested_customer_limit < greatest(v_plan.customer_limit, v_active_customer_count) THEN
      RAISE EXCEPTION 'السعة المطلوبة أقل من سعة الباقة أو من عدد عملائك الحاليين.';
    END IF;
  ELSE
    IF NEW.requested_customer_limit < greatest(10, v_active_customer_count) THEN
      RAISE EXCEPTION 'السعة المطلوبة أقل من عدد العملاء الحاليين. اختر سعة لا تقل عن عدد عملائك غير المؤرشفين.';
    END IF;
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

  IF v_has_plan THEN
    -- Plan pricing: the plan's own price plus any customers above its cap,
    -- each priced at the plan's per-customer rate. Annual terms are paid for
    -- the plan's paid months and served for paid + bonus months.
    v_plan_limit := v_plan.customer_limit;
    v_rate := CASE WHEN v_plan_limit > 0 THEN round(v_plan.monthly_price / v_plan_limit, 6) ELSE 0 END;
    v_paid_months := CASE WHEN v_term = 'annual' THEN coalesce(v_plan.annual_paid_months, 12) ELSE 1 END;

    IF NEW.request_type = 'upgrade' THEN
      v_gross_amount := round(
        (NEW.requested_customer_limit - v_sub.customer_limit)
        * v_rate
        * (CASE WHEN coalesce(v_sub.term, 'monthly') = 'annual' THEN coalesce(v_plan.annual_paid_months, 12) ELSE 1 END)
        * v_days / v_total_days,
        2
      );
    ELSE
      v_extra := greatest(0, NEW.requested_customer_limit - v_plan_limit);
      v_gross_amount := round((v_plan.monthly_price + v_extra * v_rate) * v_paid_months, 2);
    END IF;

    -- Keep the per-customer rate in the snapshot so the request explains itself.
    v_unit_price := v_rate;
  ELSE
    -- Subscriptions created before the plans keep the per-customer price they
    -- were sold on until the merchant moves to a plan.
    v_paid_months := CASE WHEN v_term = 'annual' THEN 12 ELSE 1 END;
    v_gross_amount := round(coalesce(v_billable_units, 0) * v_unit_price * v_paid_months, 2);
  END IF;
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
  v_term text;
  v_months integer := 1;
  v_plan_paid_months integer := 12;
  v_plan_bonus_months integer := 1;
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

      -- The term decides how long the paid period runs. An annual term is paid
      -- for the plan's paid months and served for its paid + bonus months.
      v_term := coalesce(NEW.term, 'monthly');
      IF NEW.plan_id IS NOT NULL THEN
        SELECT coalesce(p.annual_paid_months, 12), coalesce(p.annual_bonus_months, 1)
        INTO v_plan_paid_months, v_plan_bonus_months
        FROM public.platform_plans p WHERE p.id = NEW.plan_id;
      ELSIF v_has_subscription AND v_sub.plan_id IS NOT NULL THEN
        SELECT coalesce(p.annual_paid_months, 12), coalesce(p.annual_bonus_months, 1)
        INTO v_plan_paid_months, v_plan_bonus_months
        FROM public.platform_plans p WHERE p.id = v_sub.plan_id;
      END IF;
      v_months := CASE WHEN v_term = 'annual' THEN v_plan_paid_months + v_plan_bonus_months ELSE 1 END;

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
          tenant_id, customer_limit, starts_at, ends_at, status, plan_id, term, updated_at
        )
        VALUES (
          NEW.tenant_id,
          NEW.requested_customer_limit,
          v_start,
          v_start + (v_months || ' months')::interval,
          'active',
          NEW.plan_id,
          v_term,
          now()
        )
        ON CONFLICT (tenant_id) DO UPDATE SET
          customer_limit = EXCLUDED.customer_limit,
          starts_at = EXCLUDED.starts_at,
          ends_at = EXCLUDED.ends_at,
          status = 'active',
          plan_id = coalesce(EXCLUDED.plan_id, public.platform_subscriptions.plan_id),
          term = EXCLUDED.term,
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
    10,
    'free',
    v_trial_started_at,
    v_trial_started_at + interval '5 days',
    now()
  )
  ON CONFLICT (tenant_id) DO NOTHING;

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.start_new_merchant_premium_trial()
FROM PUBLIC, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
