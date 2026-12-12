-- Grant a one-time three-day premium-feature trial to newly approved merchant owners.
-- Existing merchants are intentionally not backfilled.
ALTER TABLE public.platform_subscriptions
  ADD COLUMN IF NOT EXISTS trial_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz;

ALTER TABLE public.platform_subscriptions
  DROP CONSTRAINT IF EXISTS platform_subscriptions_trial_window_check;
ALTER TABLE public.platform_subscriptions
  ADD CONSTRAINT platform_subscriptions_trial_window_check
  CHECK (
    (trial_started_at IS NULL AND trial_ends_at IS NULL)
    OR
    (trial_started_at IS NOT NULL AND trial_ends_at IS NOT NULL AND trial_ends_at > trial_started_at)
  );

CREATE OR REPLACE FUNCTION public.start_new_merchant_premium_trial()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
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

  INSERT INTO public.platform_subscriptions (
    tenant_id, customer_limit, status, trial_started_at, trial_ends_at, updated_at
  )
  VALUES (
    NEW.tenant_id, 10, 'free', now(), now() + interval '3 days', now()
  )
  ON CONFLICT (tenant_id) DO NOTHING;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_start_new_merchant_premium_trial ON public.tenant_memberships;
CREATE TRIGGER trg_start_new_merchant_premium_trial
AFTER INSERT ON public.tenant_memberships
FOR EACH ROW
EXECUTE FUNCTION public.start_new_merchant_premium_trial();

REVOKE EXECUTE ON FUNCTION public.start_new_merchant_premium_trial()
FROM PUBLIC, anon, authenticated, service_role;
