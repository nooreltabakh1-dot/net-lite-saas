-- Persist invoice deadlines while keeping the invoices table and existing embeds.
-- The calculation itself remains centralized in public.nl_invoice_deadline.

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS deadline_at timestamptz;

CREATE OR REPLACE FUNCTION public.nl_invoices_set_deadline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  NEW.deadline_at := public.nl_invoice_deadline(
    NEW.payment_deadline_at,
    NEW.billing_period,
    (SELECT s.renewal_day
       FROM public.subscriptions s
      WHERE s.id = NEW.subscription_id),
    NEW.due_date
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nl_invoices_set_deadline ON public.invoices;
CREATE TRIGGER trg_nl_invoices_set_deadline
BEFORE INSERT OR UPDATE OF payment_deadline_at, billing_period, due_date, subscription_id
ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION public.nl_invoices_set_deadline();

CREATE OR REPLACE FUNCTION public.nl_subscriptions_refresh_invoice_deadline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  UPDATE public.invoices i
     SET deadline_at = public.nl_invoice_deadline(
       i.payment_deadline_at,
       i.billing_period,
       (SELECT s.renewal_day
          FROM public.subscriptions s
         WHERE s.id = NEW.id),
       i.due_date
     )
   WHERE i.subscription_id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nl_subscriptions_refresh_invoice_deadline ON public.subscriptions;
CREATE TRIGGER trg_nl_subscriptions_refresh_invoice_deadline
AFTER UPDATE OF renewal_day
ON public.subscriptions
FOR EACH ROW
WHEN (OLD.renewal_day IS DISTINCT FROM NEW.renewal_day)
EXECUTE FUNCTION public.nl_subscriptions_refresh_invoice_deadline();

UPDATE public.invoices i
   SET deadline_at = public.nl_invoice_deadline(
     i.payment_deadline_at,
     i.billing_period,
     (SELECT s.renewal_day
        FROM public.subscriptions s
       WHERE s.id = i.subscription_id),
     i.due_date
   );
