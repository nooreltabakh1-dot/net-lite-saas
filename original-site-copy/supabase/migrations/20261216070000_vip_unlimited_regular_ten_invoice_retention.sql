-- VIP customers keep every invoice.
-- Regular customers keep only their ten most recent invoices.
-- Deleted invoice images continue through the existing cleanup queue.
CREATE OR REPLACE FUNCTION public.keep_latest_two_customer_invoices()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_is_vip boolean := false;
BEGIN
  -- Serialize invoice retention for this customer.
  PERFORM pg_advisory_xact_lock(hashtextextended(new.customer_id::text, 0));

  SELECT COALESCE(c.is_vip, false)
    INTO v_is_vip
  FROM public.customers c
  WHERE c.id = new.customer_id
    AND c.tenant_id = new.tenant_id;

  -- VIP customers have unlimited invoice history.
  IF v_is_vip THEN
    RETURN new;
  END IF;

  PERFORM set_config('app.invoice_retention_cleanup', 'on', true);

  WITH ranked AS (
    SELECT i.id,
           row_number() OVER (
             ORDER BY i.invoice_date DESC NULLS LAST,
                      i.created_at DESC NULLS LAST,
                      i.id DESC
           ) AS row_num
    FROM public.invoices i
    WHERE i.tenant_id = new.tenant_id
      AND i.customer_id = new.customer_id
  ),
  deleted AS (
    DELETE FROM public.invoices i
    USING ranked r
    WHERE i.id = r.id
      AND r.row_num > 10
    RETURNING i.tenant_id, i.image_path
  )
  INSERT INTO public.invoice_image_cleanup_queue (tenant_id, path)
  SELECT tenant_id, image_path
  FROM deleted
  WHERE image_path IS NOT NULL AND image_path <> '';

  PERFORM set_config('app.invoice_retention_cleanup', 'off', true);
  RETURN new;
END;
$function$;

-- Apply the new limit to existing regular customers while preserving their
-- ten most recent invoices. VIP invoice history is never pruned.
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
         ) AS row_num
  FROM public.invoices i
  JOIN public.customers c
    ON c.id = i.customer_id
   AND c.tenant_id = i.tenant_id
  WHERE COALESCE(c.is_vip, false) = false
),
deleted AS (
  DELETE FROM public.invoices i
  USING ranked r
  WHERE i.id = r.id
    AND r.row_num > 10
  RETURNING i.tenant_id, i.image_path
)
INSERT INTO public.invoice_image_cleanup_queue (tenant_id, path)
SELECT tenant_id, image_path
FROM deleted
WHERE image_path IS NOT NULL AND image_path <> '';

  PERFORM set_config('app.invoice_retention_cleanup', 'off', true);
END;
$cleanup$;
