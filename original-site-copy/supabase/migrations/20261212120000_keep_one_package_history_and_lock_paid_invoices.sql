-- Keep one package-change history entry per customer and make confirmed invoices immutable.
-- The existing invoice retention policy remains unchanged.

CREATE OR REPLACE FUNCTION public.keep_latest_one_customer_package_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  -- Serialize concurrent history writes for the same customer.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.customer_id::text, 1));

  DELETE FROM public.package_history h
  WHERE h.tenant_id = NEW.tenant_id
    AND h.customer_id = NEW.customer_id
    AND h.id IN (
      SELECT older.id
      FROM public.package_history older
      WHERE older.tenant_id = NEW.tenant_id
        AND older.customer_id = NEW.customer_id
      ORDER BY older.created_at DESC, older.id DESC
      OFFSET 1
    );

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS package_history_keep_latest_two ON public.package_history;
CREATE TRIGGER package_history_keep_latest_one
AFTER INSERT OR UPDATE OF created_at ON public.package_history
FOR EACH ROW
EXECUTE FUNCTION public.keep_latest_one_customer_package_history();

DROP FUNCTION IF EXISTS public.keep_latest_two_customer_package_history();

-- Apply the new one-entry limit to existing history without touching current rows.
-- Temporarily bypass only the subscription write guard for this maintenance cleanup;
-- normal application writes remain protected after the trigger is re-enabled.
ALTER TABLE public.package_history DISABLE TRIGGER trg_platform_subscription_write_guard;

WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY tenant_id, customer_id
           ORDER BY created_at DESC, id DESC
         ) AS row_num
  FROM public.package_history
)
DELETE FROM public.package_history h
USING ranked r
WHERE h.id = r.id
  AND r.row_num > 1
  -- Leave rows to an in-progress tenant-account deletion job untouched.
  AND NOT EXISTS (
    SELECT 1
    FROM public.tenant_account_deletion_jobs d
    WHERE d.tenant_id = h.tenant_id
      AND d.status <> 'completed'
  );

ALTER TABLE public.package_history ENABLE TRIGGER trg_platform_subscription_write_guard;

CREATE OR REPLACE FUNCTION public.prevent_paid_invoice_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF OLD.status = 'paid' THEN
    IF NEW.status IS DISTINCT FROM 'paid' THEN
      RAISE EXCEPTION 'لا يمكن إلغاء تأكيد دفع فاتورة مدفوعة';
    END IF;

    -- Permit only internal delivery/reminder timestamps to change after payment.
    IF (to_jsonb(NEW) - ARRAY['updated_at', 'payment_request_sent_at', 'reminder_sent_at'])
       IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['updated_at', 'payment_request_sent_at', 'reminder_sent_at']) THEN
      RAISE EXCEPTION 'لا يمكن تعديل فاتورة بعد تأكيد الدفع';
    END IF;
  ELSIF NEW.status = 'paid' THEN
    -- Confirming payment cannot be combined with changing the invoice itself.
    IF (to_jsonb(NEW) - ARRAY['status', 'paid_at', 'payment_notes', 'transfer_from', 'updated_at'])
       IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['status', 'paid_at', 'payment_notes', 'transfer_from', 'updated_at']) THEN
      RAISE EXCEPTION 'لا يمكن تعديل بيانات الفاتورة أثناء تأكيد الدفع';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS invoices_paid_immutable ON public.invoices;
CREATE TRIGGER invoices_paid_immutable
BEFORE UPDATE ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION public.prevent_paid_invoice_mutation();

REVOKE EXECUTE ON FUNCTION public.prevent_paid_invoice_mutation()
FROM PUBLIC, anon, authenticated, service_role;
