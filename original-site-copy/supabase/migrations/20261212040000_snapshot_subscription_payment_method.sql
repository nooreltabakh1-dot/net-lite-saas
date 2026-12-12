-- Preserve the exact payment instructions shown to the merchant when a request is submitted.
-- Later edits or deactivation of a payment method must not rewrite the historical ledger.
ALTER TABLE public.platform_subscription_requests
  ADD COLUMN IF NOT EXISTS payment_method_name_snapshot text,
  ADD COLUMN IF NOT EXISTS payment_method_type_snapshot text,
  ADD COLUMN IF NOT EXISTS payment_account_snapshot text,
  ADD COLUMN IF NOT EXISTS payment_instructions_snapshot text;

CREATE OR REPLACE FUNCTION public.capture_platform_payment_method_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $function$
DECLARE
  v_method public.platform_payment_methods%rowtype;
BEGIN
  SELECT *
  INTO v_method
  FROM public.platform_payment_methods
  WHERE id = NEW.payment_method_id
    AND is_active;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'طريقة الدفع غير متاحة';
  END IF;

  NEW.payment_method_name_snapshot := v_method.name;
  NEW.payment_method_type_snapshot := v_method.method_type;
  NEW.payment_account_snapshot := v_method.account_number;
  NEW.payment_instructions_snapshot := v_method.instructions;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.capture_platform_payment_method_snapshot()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_capture_platform_payment_method_snapshot
ON public.platform_subscription_requests;

CREATE TRIGGER trg_capture_platform_payment_method_snapshot
BEFORE INSERT ON public.platform_subscription_requests
FOR EACH ROW
EXECUTE FUNCTION public.capture_platform_payment_method_snapshot();
