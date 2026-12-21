-- Centralize invoice deadline and overdue calculations in PostgreSQL.
-- Keep these rules aligned with original-site-copy/src/lib/rules.ts.

CREATE OR REPLACE FUNCTION public.nl_cairo_deadline(p_date date)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT (p_date::timestamp + time '16:00') AT TIME ZONE 'Africa/Cairo';
$$;

CREATE OR REPLACE FUNCTION public.nl_invoice_deadline(
  p_payment_deadline_at timestamptz,
  p_billing_period date,
  p_renewal_day int,
  p_due_date date
)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_payment_deadline_at IS NOT NULL THEN p_payment_deadline_at
    WHEN p_billing_period IS NOT NULL THEN
      public.nl_cairo_deadline(
        CASE
          WHEN EXTRACT(DAY FROM p_billing_period)::int = 15 THEN
            make_date(
              EXTRACT(YEAR FROM p_billing_period)::int,
              EXTRACT(MONTH FROM p_billing_period)::int,
              14
            )
          ELSE
            (
              date_trunc(
                'month',
                CASE
                  WHEN EXTRACT(DAY FROM p_billing_period)::int = 15 THEN
                    make_date(
                      EXTRACT(YEAR FROM p_billing_period)::int,
                      EXTRACT(MONTH FROM p_billing_period)::int,
                      12
                    )
                  ELSE
                    (date_trunc('month', p_billing_period)::date - interval '1 month' + interval '27 days')::date
                END
              )::date
              + interval '1 month'
              - interval '1 day'
            )::date
        END
      )
    WHEN p_renewal_day IS NOT NULL THEN
      public.nl_cairo_deadline(
        CASE
          WHEN p_renewal_day = 15 THEN
            (date_trunc('month', p_due_date)::date + 13)
          ELSE
            (date_trunc('month', p_due_date)::date + interval '1 month' - interval '1 day')::date
        END
      )
    ELSE
      public.nl_cairo_deadline(p_due_date)
  END;
$$;

COMMENT ON FUNCTION public.nl_invoice_deadline(timestamptz, date, int, date) IS
  'Mirrors rules.ts invoiceDeadline; must stay in step with that TypeScript rule.';

CREATE OR REPLACE FUNCTION public.nl_invoice_is_overdue(
  p_status text,
  p_payment_deadline_at timestamptz,
  p_billing_period date,
  p_renewal_day int,
  p_due_date date,
  p_now timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT p_status = 'pending'
    AND p_now > public.nl_invoice_deadline(
      p_payment_deadline_at,
      p_billing_period,
      p_renewal_day,
      p_due_date
    );
$$;

REVOKE ALL ON FUNCTION public.nl_cairo_deadline(date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.nl_invoice_deadline(timestamptz, date, int, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.nl_invoice_is_overdue(text, timestamptz, date, int, date, timestamptz) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.nl_cairo_deadline(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.nl_invoice_deadline(timestamptz, date, int, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.nl_invoice_is_overdue(text, timestamptz, date, int, date, timestamptz) TO authenticated;
