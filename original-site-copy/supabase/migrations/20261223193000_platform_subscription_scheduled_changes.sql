-- A subscriber can schedule a change of plan and term that starts when the
-- current paid period ends. Nothing about the current plan, limit or price
-- changes until then; the change is stored here and applied at that moment.

ALTER TABLE public.platform_subscriptions
  ADD COLUMN IF NOT EXISTS scheduled_change_id uuid,
  ADD COLUMN IF NOT EXISTS scheduled_plan_id uuid,
  ADD COLUMN IF NOT EXISTS scheduled_term text,
  ADD COLUMN IF NOT EXISTS scheduled_effective_at timestamptz;

CREATE TABLE IF NOT EXISTS public.platform_subscription_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  current_plan_id uuid REFERENCES public.platform_plans(id),
  target_plan_id uuid NOT NULL REFERENCES public.platform_plans(id),
  target_term text NOT NULL CHECK (target_term IN ('monthly', 'annual')),
  effective_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'applied', 'cancelled')),
  payment_method_id uuid,
  transfer_from text NOT NULL DEFAULT '',
  proof_path text NOT NULL DEFAULT '',
  amount numeric(12,2) NOT NULL DEFAULT 0,
  admin_note text NOT NULL DEFAULT '',
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  applied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS platform_subscription_changes_one_open_idx
  ON public.platform_subscription_changes(tenant_id)
  WHERE status IN ('pending', 'approved');

ALTER TABLE public.platform_subscription_changes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "merchant reads own scheduled changes" ON public.platform_subscription_changes;
CREATE POLICY "merchant reads own scheduled changes"
  ON public.platform_subscription_changes FOR SELECT TO authenticated
  USING (requested_by = auth.uid() OR public.is_owner());

DROP POLICY IF EXISTS "merchant cancels own scheduled change" ON public.platform_subscription_changes;
CREATE POLICY "merchant cancels own scheduled change"
  ON public.platform_subscription_changes FOR UPDATE TO authenticated
  USING (requested_by = auth.uid() AND status IN ('pending', 'approved'))
  WITH CHECK (requested_by = auth.uid() AND status = 'cancelled');

CREATE OR REPLACE FUNCTION public.guard_platform_subscription_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_active_customers bigint;
  v_target_limit integer;
  v_sub public.platform_subscriptions%rowtype;
BEGIN
  IF NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;

  SELECT customer_limit INTO v_target_limit
  FROM public.platform_plans
  WHERE id = NEW.target_plan_id AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الباقة المطلوبة غير متاحة';
  END IF;

  SELECT count(*) INTO v_active_customers
  FROM public.customers
  WHERE tenant_id = NEW.tenant_id AND status <> 'archived';

  IF v_target_limit < v_active_customers THEN
    RAISE EXCEPTION 'لا يمكن جدولة باقة أقل من عدد عملائك الحالي (%)', v_active_customers;
  END IF;

  SELECT * INTO v_sub FROM public.platform_subscriptions WHERE tenant_id = NEW.tenant_id;
  IF NOT FOUND OR v_sub.status <> 'active' OR v_sub.ends_at IS NULL OR v_sub.ends_at <= now() THEN
    RAISE EXCEPTION 'تغيير الباقة متاح فقط أثناء اشتراك مدفوع ساري';
  END IF;

  NEW.effective_at := v_sub.ends_at;
  NEW.current_plan_id := v_sub.plan_id;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS platform_subscription_changes_guard ON public.platform_subscription_changes;
CREATE TRIGGER platform_subscription_changes_guard
  BEFORE INSERT ON public.platform_subscription_changes
  FOR EACH ROW EXECUTE FUNCTION public.guard_platform_subscription_change();

REVOKE ALL ON FUNCTION public.guard_platform_subscription_change() FROM PUBLIC, anon, authenticated;
