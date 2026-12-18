-- Owner-controlled platform billing settings and reversible global free mode.
-- Free mode pauses subscription clocks without changing subscription status,
-- customer limits, customer records, or historical financial records.

CREATE TABLE IF NOT EXISTS public.platform_billing_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  price_per_customer numeric(12,2) NOT NULL DEFAULT 1 CHECK (price_per_customer >= 0),
  discount_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
  discount_audience text NOT NULL DEFAULT 'none' CHECK (discount_audience IN ('none','new','existing','all')),
  discount_started_at timestamptz NOT NULL DEFAULT now(),
  free_mode boolean NOT NULL DEFAULT false,
  free_mode_started_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_billing_free_mode_timestamp_check
    CHECK ((free_mode AND free_mode_started_at IS NOT NULL) OR (NOT free_mode AND free_mode_started_at IS NULL))
);

INSERT INTO public.platform_billing_settings (id)
VALUES (true)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.platform_billing_settings ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON public.platform_billing_settings TO authenticated;

DROP POLICY IF EXISTS platform_billing_settings_read_authenticated ON public.platform_billing_settings;
CREATE POLICY platform_billing_settings_read_authenticated
  ON public.platform_billing_settings FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS platform_billing_settings_owner_update ON public.platform_billing_settings;
CREATE POLICY platform_billing_settings_owner_update
  ON public.platform_billing_settings FOR UPDATE TO authenticated
  USING (public.is_owner()) WITH CHECK (public.is_owner());

CREATE OR REPLACE FUNCTION public.manage_platform_billing_settings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  NEW.updated_at := now();

  IF NEW.discount_percent IS DISTINCT FROM OLD.discount_percent
     OR NEW.discount_audience IS DISTINCT FROM OLD.discount_audience THEN
    NEW.discount_started_at := now();
  ELSE
    NEW.discount_started_at := OLD.discount_started_at;
  END IF;

  IF NOT OLD.free_mode AND NEW.free_mode THEN
    NEW.free_mode_started_at := now();

    -- A paid subscription that had already ended before free mode began must
    -- remain expired after free mode is turned off.
    UPDATE public.platform_subscriptions
    SET status = 'expired', updated_at = now()
    WHERE status = 'active'
      AND ends_at IS NOT NULL
      AND ends_at <= NEW.free_mode_started_at
      AND NOT EXISTS (
        SELECT 1 FROM public.tenant_account_deletion_jobs j
        WHERE j.tenant_id = platform_subscriptions.tenant_id
          AND j.status <> 'completed'
      );
  ELSIF OLD.free_mode AND NOT NEW.free_mode THEN
    IF OLD.free_mode_started_at IS NULL THEN
      RAISE EXCEPTION 'تاريخ بدء وضع المجانية غير موجود؛ تم إيقاف التغيير لحماية مدد الاشتراكات.';
    END IF;

    UPDATE public.platform_subscriptions
    SET starts_at = CASE
          WHEN status = 'active' AND ends_at > OLD.free_mode_started_at AND starts_at IS NOT NULL
            THEN starts_at + (now() - greatest(OLD.free_mode_started_at, starts_at))
          ELSE starts_at END,
        ends_at = CASE
          WHEN status = 'active' AND ends_at > OLD.free_mode_started_at
            THEN ends_at + (now() - greatest(OLD.free_mode_started_at, coalesce(starts_at, OLD.free_mode_started_at)))
          ELSE ends_at END,
        trial_started_at = CASE
          WHEN status = 'free' AND trial_ends_at > OLD.free_mode_started_at AND trial_started_at IS NOT NULL
            THEN trial_started_at + (now() - greatest(OLD.free_mode_started_at, trial_started_at))
          ELSE trial_started_at END,
        trial_ends_at = CASE
          WHEN status = 'free' AND trial_ends_at > OLD.free_mode_started_at
            THEN trial_ends_at + (now() - greatest(OLD.free_mode_started_at, coalesce(trial_started_at, OLD.free_mode_started_at)))
          ELSE trial_ends_at END,
        updated_at = now()
    WHERE (
        (status = 'active' AND ends_at > OLD.free_mode_started_at)
        OR (status = 'free' AND trial_ends_at > OLD.free_mode_started_at)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.tenant_account_deletion_jobs j
        WHERE j.tenant_id = platform_subscriptions.tenant_id
          AND j.status <> 'completed'
      );

    NEW.free_mode_started_at := NULL;
  ELSE
    NEW.free_mode_started_at := OLD.free_mode_started_at;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.manage_platform_billing_settings() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_manage_platform_billing_settings ON public.platform_billing_settings;
CREATE TRIGGER trg_manage_platform_billing_settings
BEFORE UPDATE ON public.platform_billing_settings
FOR EACH ROW EXECUTE FUNCTION public.manage_platform_billing_settings();

CREATE OR REPLACE FUNCTION public.platform_free_mode_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
  SELECT coalesce((SELECT free_mode FROM public.platform_billing_settings WHERE id = true), false);
$function$;

REVOKE ALL ON FUNCTION public.platform_free_mode_enabled() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_free_mode_enabled() TO authenticated, service_role;
