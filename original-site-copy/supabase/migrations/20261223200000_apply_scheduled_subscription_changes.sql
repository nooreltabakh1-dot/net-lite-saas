-- A scheduled plan/term change is paid when the merchant requests it. When the
-- current paid period ends, the change starts the new period: the plan, the term
-- and the limit move to the target, and the new period runs for the target term.
-- A change that is still waiting for approval never applies on its own.

CREATE OR REPLACE FUNCTION public.apply_scheduled_subscription_changes()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_change public.platform_subscription_changes%rowtype;
  v_sub public.platform_subscriptions%rowtype;
  v_plan public.platform_plans%rowtype;
  v_served_months integer;
  v_applied integer := 0;
BEGIN
  FOR v_change IN
    SELECT * FROM public.platform_subscription_changes
    WHERE status = 'approved' AND effective_at <= now()
    ORDER BY effective_at
    LIMIT 100
  LOOP
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended(v_change.tenant_id::text, 0));

      SELECT * INTO v_sub FROM public.platform_subscriptions
      WHERE tenant_id = v_change.tenant_id FOR UPDATE;
      IF NOT FOUND OR v_sub.ends_at IS NULL OR v_sub.ends_at > now() THEN
        CONTINUE;
      END IF;

      SELECT * INTO v_plan FROM public.platform_plans WHERE id = v_change.target_plan_id;
      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      v_served_months := CASE WHEN v_change.target_term = 'annual'
        THEN coalesce(v_plan.annual_paid_months, 12) + coalesce(v_plan.annual_bonus_months, 1)
        ELSE 1 END;

      UPDATE public.platform_subscriptions
      SET plan_id = v_change.target_plan_id,
          term = v_change.target_term,
          customer_limit = greatest(v_plan.customer_limit, v_sub.customer_limit),
          status = 'active',
          starts_at = v_sub.ends_at,
          ends_at = v_sub.ends_at + make_interval(months => v_served_months),
          scheduled_change_id = NULL,
          scheduled_plan_id = NULL,
          scheduled_term = NULL,
          scheduled_effective_at = NULL,
          updated_at = now()
      WHERE tenant_id = v_change.tenant_id;

      UPDATE public.platform_subscription_changes
      SET status = 'applied', applied_at = now(), updated_at = now()
      WHERE id = v_change.id;

      v_applied := v_applied + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Scheduled change % could not be applied: %', v_change.id, SQLERRM;
    END;
  END LOOP;

  RETURN v_applied;
END;
$function$;

REVOKE ALL ON FUNCTION public.apply_scheduled_subscription_changes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_scheduled_subscription_changes() TO service_role;

CREATE OR REPLACE FUNCTION public.sync_scheduled_change_pointer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.status = 'approved' THEN
    UPDATE public.platform_subscriptions
    SET scheduled_change_id = NEW.id,
        scheduled_plan_id = NEW.target_plan_id,
        scheduled_term = NEW.target_term,
        scheduled_effective_at = NEW.effective_at,
        updated_at = now()
    WHERE tenant_id = NEW.tenant_id;
  ELSIF NEW.status IN ('cancelled', 'rejected', 'applied') THEN
    UPDATE public.platform_subscriptions
    SET scheduled_change_id = NULL,
        scheduled_plan_id = NULL,
        scheduled_term = NULL,
        scheduled_effective_at = NULL,
        updated_at = now()
    WHERE tenant_id = NEW.tenant_id AND scheduled_change_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS platform_subscription_changes_pointer ON public.platform_subscription_changes;
CREATE TRIGGER platform_subscription_changes_pointer
  AFTER UPDATE OF status ON public.platform_subscription_changes
  FOR EACH ROW EXECUTE FUNCTION public.sync_scheduled_change_pointer();

REVOKE ALL ON FUNCTION public.sync_scheduled_change_pointer() FROM PUBLIC, anon, authenticated;

-- Run the apply step on the same quarter-hourly job, before the expiry pass, so a
-- change that is due starts the new period instead of the subscription expiring.
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('expire-platform-subscriptions')
      WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'expire-platform-subscriptions');
    PERFORM cron.schedule(
      'expire-platform-subscriptions',
      '*/15 * * * *',
      'SELECT public.apply_scheduled_subscription_changes(); SELECT public.process_expired_platform_subscriptions();'
    );
  END IF;
END
$cron$;
