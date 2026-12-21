-- Return a compact, tenant-scoped payment summary per visible customer.
-- SECURITY INVOKER is intentional: customers/invoices RLS must remain authoritative.
create or replace function public.customer_payment_summary()
returns table (
  customer_id uuid,
  has_any_invoice boolean,
  pending_deadlines timestamptz[]
)
language sql
stable
security invoker
set search_path = ''
as $function$
  select
    c.id as customer_id,
    coalesce(payment.has_any_invoice, false) as has_any_invoice,
    coalesce(payment.pending_deadlines, array[]::timestamptz[]) as pending_deadlines
  from public.customers as c
  left join lateral (
    select
      count(i.id) > 0 as has_any_invoice,
      array_agg(
        coalesce(
          i.payment_deadline_at,
          case
            when i.billing_period is not null then
              (
                case
                  when extract(day from i.billing_period) = 15
                    then date_trunc('month', i.billing_period)::date + 13
                  else i.billing_period - 1
                end
                + time '16:00'
              ) at time zone 'Africa/Cairo'
            when s.renewal_day is not null then
              (
                case
                  when s.renewal_day = 15
                    then date_trunc('month', i.due_date)::date + 13
                  else (date_trunc('month', i.due_date) + interval '1 month - 1 day')::date
                end
                + time '16:00'
              ) at time zone 'Africa/Cairo'
            else (i.due_date + time '16:00') at time zone 'Africa/Cairo'
          end
        )
        order by i.due_date, i.id
      ) filter (where i.status = 'pending') as pending_deadlines
    from public.invoices as i
    left join public.subscriptions as s
      on s.id = i.subscription_id
     and s.tenant_id = i.tenant_id
    where i.customer_id = c.id
      and i.tenant_id = c.tenant_id
  ) as payment on true
  where c.tenant_id = (select public.current_tenant_id());
$function$;

revoke all on function public.customer_payment_summary() from public;
revoke all on function public.customer_payment_summary() from anon;
grant execute on function public.customer_payment_summary() to authenticated;
