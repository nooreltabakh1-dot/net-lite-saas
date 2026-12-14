-- Queue invoice images inside the same transaction as every invoice deletion.
-- This covers explicit invoice deletes and customer-delete cascades. Retention
-- deletes already enqueue their images in keep_latest_two_customer_invoices(),
-- so skip this insert while that retention trigger is active.
create or replace function public.invoices_remember_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  -- A user-requested deletion of a period invoice must prevent automatic
  -- regeneration for that same period while the subscription still exists.
  if current_setting('app.invoice_retention_cleanup', true) is distinct from 'on'
     and old.subscription_id is not null
     and old.billing_period is not null
     and exists (select 1 from public.subscriptions where id = old.subscription_id) then
    insert into public.invoice_skips(subscription_id, billing_period)
    values (old.subscription_id, old.billing_period)
    on conflict do nothing;
  end if;

  -- Retention cleanup has its own queue insert. All other deletion paths
  -- enqueue here so Storage failures never orphan an image permanently.
  if current_setting('app.invoice_retention_cleanup', true) is distinct from 'on'
     and old.image_path is not null
     and old.image_path <> '' then
    insert into public.invoice_image_cleanup_queue (tenant_id, path)
    values (old.tenant_id, old.image_path);
  end if;

  return old;
end;
$function$;
