-- While the platform is free, a merchant who joins must not get a subscription
-- row at all: no plan, no trial, no counter. When free mode ends, the merchants
-- who joined during it get the same five-day trial every new merchant gets,
-- starting from that moment.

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

  -- Free mode: the trial is deferred, not cancelled. The trigger on
  -- platform_billing_settings starts it when free mode is turned off.
  IF public.platform_free_mode_enabled() THEN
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

REVOKE EXECUTE ON FUNCTION public.start_new_merchant_premium_trial() FROM PUBLIC;

-- Starts the deferred trial for every merchant who joined during free mode and
-- therefore has no subscription row yet. Runs once, when free mode is turned off.
CREATE OR REPLACE FUNCTION public.start_deferred_free_mode_trials()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT (OLD.free_mode AND NOT NEW.free_mode) THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.platform_subscriptions (
    tenant_id, customer_limit, status, trial_started_at, trial_ends_at, updated_at
  )
  SELECT DISTINCT ON (m.tenant_id)
    m.tenant_id, 10, 'free', now(), now() + interval '5 days', now()
  FROM public.tenant_memberships m
  JOIN public.tenants t ON t.id = m.tenant_id AND t.status = 'active'
  WHERE m.role = 'owner'
    AND m.status = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = m.user_id AND ur.role = 'owner'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.platform_subscriptions s
      WHERE s.tenant_id = m.tenant_id
    )
  ON CONFLICT (tenant_id) DO NOTHING;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS platform_billing_start_deferred_trials ON public.platform_billing_settings;
CREATE TRIGGER platform_billing_start_deferred_trials
AFTER UPDATE ON public.platform_billing_settings
FOR EACH ROW
WHEN (OLD.free_mode IS DISTINCT FROM NEW.free_mode)
EXECUTE FUNCTION public.start_deferred_free_mode_trials();
