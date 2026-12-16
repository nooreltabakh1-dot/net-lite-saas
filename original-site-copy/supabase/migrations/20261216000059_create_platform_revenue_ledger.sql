-- Preserve approved platform subscription payments independently from request cards.
-- The ledger intentionally has no FK to tenants or auth.users so financial history
-- survives merchant-account cleanup.

CREATE TABLE public.platform_revenue_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_request_id uuid NOT NULL UNIQUE,
  tenant_id uuid NOT NULL,
  request_type text NOT NULL
    CHECK (request_type IN ('subscribe', 'renew', 'early_renew', 'upgrade')),
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  approved_at timestamptz NOT NULL,
  approved_by uuid,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX platform_revenue_entries_monthly_idx
  ON public.platform_revenue_entries (approved_at, tenant_id);

ALTER TABLE public.platform_revenue_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_revenue_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.platform_revenue_entries TO authenticated;

CREATE POLICY "platform owner reads platform revenue"
  ON public.platform_revenue_entries
  FOR SELECT
  TO authenticated
  USING (public.is_owner());

COMMENT ON TABLE public.platform_revenue_entries IS
  'Append-only ledger of approved platform subscription payments.';

CREATE OR REPLACE FUNCTION public.record_platform_subscription_revenue()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM 'approved'
     AND NEW.status = 'approved' THEN
    INSERT INTO public.platform_revenue_entries (
      source_request_id,
      tenant_id,
      request_type,
      amount,
      approved_at,
      approved_by
    )
    VALUES (
      NEW.id,
      NEW.tenant_id,
      NEW.request_type,
      NEW.amount,
      COALESCE(NEW.reviewed_at, now()),
      NEW.reviewed_by
    )
    ON CONFLICT (source_request_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_platform_subscription_revenue()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_record_platform_subscription_revenue
  AFTER UPDATE OF status ON public.platform_subscription_requests
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'approved')
  EXECUTE FUNCTION public.record_platform_subscription_revenue();

-- Recover approved payments that are still present in the request table.
-- Requests already deleted before this migration cannot be reconstructed.
INSERT INTO public.platform_revenue_entries (
  source_request_id,
  tenant_id,
  request_type,
  amount,
  approved_at,
  approved_by
)
SELECT
  id,
  tenant_id,
  request_type,
  amount,
  COALESCE(reviewed_at, created_at),
  reviewed_by
FROM public.platform_subscription_requests
WHERE status = 'approved'
ON CONFLICT (source_request_id) DO NOTHING;
