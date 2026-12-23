-- Card payments through Paymob's Intention API.
--
-- The payment row is created by the server, never by the browser, and the amount
-- always comes from the plan row on the server side. The subscription is activated
-- by the verified webhook, never by the browser redirect.
--
-- Test mode is a server-side property of the row: a row created in test mode can only
-- be marked paid by the simulator, and the simulator refuses to run at all once live
-- Paymob keys are configured. A row created in live mode can only be marked paid by a
-- webhook whose HMAC verifies against the live HMAC secret.

CREATE TABLE IF NOT EXISTS public.platform_card_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('subscribe', 'upgrade', 'renew', 'early_renew', 'change')),
  plan_id uuid REFERENCES public.platform_plans(id),
  term text NOT NULL CHECK (term IN ('monthly', 'annual')),
  customer_limit integer NOT NULL CHECK (customer_limit > 0),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL DEFAULT 'EGP',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'abandoned')),
  mode text NOT NULL CHECK (mode IN ('test', 'live')),
  paymob_intention_id text,
  paymob_order_id bigint,
  paymob_transaction_id bigint,
  paid_at timestamptz,
  applied_at timestamptz,
  failure_reason text NOT NULL DEFAULT '',
  raw_callback jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS platform_card_payments_intention_idx
  ON public.platform_card_payments(paymob_intention_id)
  WHERE paymob_intention_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS platform_card_payments_tenant_idx
  ON public.platform_card_payments(tenant_id, created_at DESC);

ALTER TABLE public.platform_card_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "merchant reads own card payments" ON public.platform_card_payments;
CREATE POLICY "merchant reads own card payments"
  ON public.platform_card_payments FOR SELECT TO authenticated
  USING (requested_by = auth.uid() OR public.is_owner());

-- Only the server (service role) writes these rows; there is no client insert or update
-- policy on purpose, so a browser can never create a payment or mark one paid.

-- Applies a paid card payment to the subscription. Idempotent: a payment is applied once.
CREATE OR REPLACE FUNCTION public.apply_card_payment(p_payment_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_pay public.platform_card_payments%rowtype;
  v_sub public.platform_subscriptions%rowtype;
  v_months integer;
  v_new_ends timestamptz;
  v_change_id uuid;
BEGIN
  SELECT * INTO v_pay FROM public.platform_card_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF v_pay.status <> 'paid' THEN
    RETURN 'not_paid';
  END IF;
  IF v_pay.applied_at IS NOT NULL THEN
    RETURN 'already_applied';
  END IF;

  SELECT * INTO v_sub FROM public.platform_subscriptions WHERE tenant_id = v_pay.tenant_id FOR UPDATE;

  IF v_pay.purpose = 'change' THEN
    -- A paid change is scheduled: it starts when the current paid period ends, exactly
    -- like an owner-approved change. No approval is needed because it is already paid.
    IF FOUND AND v_sub.ends_at IS NOT NULL AND v_sub.ends_at > now() THEN
      INSERT INTO public.platform_subscription_changes (
        tenant_id, requested_by, target_plan_id, target_term, effective_at, status,
        amount, payment_method_id, transfer_from, proof_path, reviewed_at
      ) VALUES (
        v_pay.tenant_id, v_pay.requested_by, v_pay.plan_id, v_pay.term, v_sub.ends_at, 'approved',
        round(v_pay.amount_cents / 100.0, 2), NULL, 'بطاقة (Paymob)', '', now()
      ) RETURNING id INTO v_change_id;

      UPDATE public.platform_subscriptions
      SET scheduled_change_id = v_change_id,
          scheduled_plan_id = v_pay.plan_id,
          scheduled_term = v_pay.term,
          scheduled_effective_at = v_sub.ends_at,
          updated_at = now()
      WHERE tenant_id = v_pay.tenant_id;
    ELSE
      RETURN 'no_active_period';
    END IF;
  ELSIF v_pay.purpose = 'upgrade' THEN
    IF NOT FOUND OR v_sub.status <> 'active' OR v_sub.ends_at IS NULL OR v_sub.ends_at <= now() THEN
      RETURN 'no_active_period';
    END IF;
    UPDATE public.platform_subscriptions
    SET customer_limit = greatest(customer_limit, v_pay.customer_limit), updated_at = now()
    WHERE tenant_id = v_pay.tenant_id;
  ELSE
    v_months := CASE WHEN v_pay.term = 'annual' THEN 12 ELSE 1 END;
    IF v_pay.term = 'annual' THEN
      v_months := v_months + coalesce((SELECT annual_bonus_months FROM public.platform_plans WHERE id = v_pay.plan_id), 1);
    END IF;
    IF FOUND AND v_sub.ends_at IS NOT NULL AND v_sub.ends_at > now() THEN
      v_new_ends := v_sub.ends_at + (v_months || ' months')::interval;
    ELSE
      v_new_ends := now() + (v_months || ' months')::interval;
    END IF;
    INSERT INTO public.platform_subscriptions (tenant_id, plan_id, term, customer_limit, status, starts_at, ends_at, updated_at)
    VALUES (v_pay.tenant_id, v_pay.plan_id, v_pay.term, v_pay.customer_limit, 'active',
            coalesce(v_sub.starts_at, now()), v_new_ends, now())
    ON CONFLICT (tenant_id) DO UPDATE
    SET plan_id = EXCLUDED.plan_id,
        term = EXCLUDED.term,
        customer_limit = EXCLUDED.customer_limit,
        status = 'active',
        ends_at = v_new_ends,
        updated_at = now();
  END IF;

  UPDATE public.platform_card_payments
  SET applied_at = now(), updated_at = now()
  WHERE id = p_payment_id;

  RETURN 'applied';
END;
$function$;

REVOKE ALL ON FUNCTION public.apply_card_payment(uuid) FROM PUBLIC, anon, authenticated;
