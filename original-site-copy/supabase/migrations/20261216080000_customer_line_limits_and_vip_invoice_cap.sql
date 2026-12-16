-- Limit child subscription lines by customer type.
-- Archived lines still count: the cap is on all lines attached to a customer.
CREATE OR REPLACE FUNCTION public.enforce_customer_subscription_line_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_is_vip boolean := false;
  v_limit integer;
  v_existing_count integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id
       AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id THEN
      RETURN NEW;
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.tenant_id::text || ':' || NEW.customer_id::text, 0)
  );

  SELECT COALESCE(c.is_vip, false)
    INTO v_is_vip
  FROM public.customers c
  WHERE c.id = NEW.customer_id
    AND c.tenant_id = NEW.tenant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'العميل المرتبط بالخط غير موجود';
  END IF;

  v_limit := CASE WHEN v_is_vip THEN 20 ELSE 5 END;

  SELECT count(*)::integer
    INTO v_existing_count
  FROM public.subscriptions s
  WHERE s.customer_id = NEW.customer_id
    AND s.tenant_id = NEW.tenant_id
    AND (TG_OP <> 'UPDATE' OR s.id <> NEW.id);

  IF v_existing_count >= v_limit THEN
    IF v_is_vip THEN
      RAISE EXCEPTION 'العميل VIP وصل للحد الأقصى وهو 20 خط. احذف خطًا قبل إضافة خط جديد.';
    ELSE
      RAISE EXCEPTION 'العميل العادي وصل للحد الأقصى وهو 5 خطوط. احذف خطًا قبل إضافة خط جديد.';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prevent_vip_downgrade_over_line_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_line_count integer;
BEGIN
  IF OLD.is_vip AND NOT NEW.is_vip THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended(NEW.tenant_id::text || ':' || NEW.id::text, 0)
    );

    SELECT count(*)::integer
      INTO v_line_count
    FROM public.subscriptions s
    WHERE s.customer_id = NEW.id
      AND s.tenant_id = NEW.tenant_id;

    IF v_line_count > 5 THEN
      RAISE EXCEPTION 'لا يمكن تحويل العميل إلى عادي؛ لديه % خطوط والحد الأقصى للعميل العادي 5. احذف الخطوط الزائدة أولاً.', v_line_count;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_customer_subscription_line_limit() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_vip_downgrade_over_line_limit() FROM PUBLIC;

DROP TRIGGER IF EXISTS subscriptions_enforce_customer_line_limit ON public.subscriptions;
CREATE TRIGGER subscriptions_enforce_customer_line_limit
BEFORE INSERT OR UPDATE OF customer_id, tenant_id
ON public.subscriptions
FOR EACH ROW
EXECUTE FUNCTION public.enforce_customer_subscription_line_limit();

DROP TRIGGER IF EXISTS customers_prevent_vip_downgrade_over_line_limit ON public.customers;
CREATE TRIGGER customers_prevent_vip_downgrade_over_line_limit
BEFORE UPDATE OF is_vip
ON public.customers
FOR EACH ROW
EXECUTE FUNCTION public.prevent_vip_downgrade_over_line_limit();

-- VIP customers keep up to twenty invoices; regular customers keep ten.
-- Preserve the existing trigger/function name and the current image cleanup queue.
CREATE OR REPLACE FUNCTION public.keep_latest_two_customer_invoices()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_is_vip boolean := false;
  v_invoice_limit integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.customer_id::text, 0));

  SELECT COALESCE(c.is_vip, false)
    INTO v_is_vip
  FROM public.customers c
  WHERE c.id = NEW.customer_id
    AND c.tenant_id = NEW.tenant_id;

  v_invoice_limit := CASE WHEN v_is_vip THEN 20 ELSE 10 END;

  PERFORM set_config('app.invoice_retention_cleanup', 'on', true);

  WITH ranked AS (
    SELECT i.id,
           row_number() OVER (
             ORDER BY i.invoice_date DESC NULLS LAST,
                      i.created_at DESC NULLS LAST,
                      i.id DESC
           ) AS row_num
    FROM public.invoices i
    WHERE i.tenant_id = NEW.tenant_id
      AND i.customer_id = NEW.customer_id
  ),
  deleted AS (
    DELETE FROM public.invoices i
    USING ranked r
    WHERE i.id = r.id
      AND r.row_num > v_invoice_limit
    RETURNING i.tenant_id, i.image_path
  )
  INSERT INTO public.invoice_image_cleanup_queue (tenant_id, path)
  SELECT tenant_id, image_path
  FROM deleted
  WHERE image_path IS NOT NULL AND image_path <> '';

  PERFORM set_config('app.invoice_retention_cleanup', 'off', true);
  RETURN NEW;
END;
$function$;

-- Bring any existing customers into compliance without touching rows already
-- within their limit. Images remain queued through the established mechanism.
DO $cleanup$
BEGIN
  PERFORM set_config('app.invoice_retention_cleanup', 'on', true);

  WITH ranked AS (
    SELECT i.id,
           row_number() OVER (
             PARTITION BY i.tenant_id, i.customer_id
             ORDER BY i.invoice_date DESC NULLS LAST,
                      i.created_at DESC NULLS LAST,
                      i.id DESC
           ) AS row_num,
           CASE WHEN COALESCE(c.is_vip, false) THEN 20 ELSE 10 END AS invoice_limit
    FROM public.invoices i
    JOIN public.customers c
      ON c.id = i.customer_id
     AND c.tenant_id = i.tenant_id
  ),
  deleted AS (
    DELETE FROM public.invoices i
    USING ranked r
    WHERE i.id = r.id
      AND r.row_num > r.invoice_limit
    RETURNING i.tenant_id, i.image_path
  )
  INSERT INTO public.invoice_image_cleanup_queue (tenant_id, path)
  SELECT tenant_id, image_path
  FROM deleted
  WHERE image_path IS NOT NULL AND image_path <> '';

  PERFORM set_config('app.invoice_retention_cleanup', 'off', true);
END;
$cleanup$;
