create table if not exists public.invoice_image_cleanup_queue (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  path text not null,
  created_at timestamptz not null default now()
);

create index if not exists invoice_image_cleanup_queue_tenant_created_idx
  on public.invoice_image_cleanup_queue (tenant_id, created_at);

alter table public.invoice_image_cleanup_queue enable row level security;

drop policy if exists "tenant admins read invoice image cleanup queue" on public.invoice_image_cleanup_queue;
create policy "tenant admins read invoice image cleanup queue"
  on public.invoice_image_cleanup_queue for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.is_tenant_admin());

drop policy if exists "tenant admins delete invoice image cleanup queue" on public.invoice_image_cleanup_queue;
create policy "tenant admins delete invoice image cleanup queue"
  on public.invoice_image_cleanup_queue for delete to authenticated
  using (tenant_id = public.current_tenant_id() and public.is_tenant_admin());

grant select, delete on public.invoice_image_cleanup_queue to authenticated;

create or replace function public.invoices_remember_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  -- Retention cleanup is not a user-requested invoice cancellation, so it
  -- must not create an invoice_skips entry that blocks future generation.
  if current_setting('app.invoice_retention_cleanup', true) is distinct from 'on'
     and old.subscription_id is not null
     and old.billing_period is not null
     and exists (select 1 from public.subscriptions where id = old.subscription_id) then
    insert into public.invoice_skips(subscription_id, billing_period)
    values (old.subscription_id, old.billing_period)
    on conflict do nothing;
  end if;

  return old;
end;
$function$;

create or replace function public.keep_latest_two_customer_invoices()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  -- Serialize concurrent invoice creation for the same customer.
  perform pg_advisory_xact_lock(hashtextextended(new.customer_id::text, 0));
  perform set_config('app.invoice_retention_cleanup', 'on', true);

  with ranked as (
    select id,
           row_number() over (
             order by invoice_date desc, created_at desc, id desc
           ) as row_num
    from public.invoices
    where customer_id = new.customer_id
  ),
  deleted as (
    delete from public.invoices i
    using ranked r
    where i.id = r.id
      and r.row_num > 2
    returning i.tenant_id, i.image_path
  )
  insert into public.invoice_image_cleanup_queue (tenant_id, path)
  select tenant_id, image_path
  from deleted
  where image_path is not null and image_path <> '';

  perform set_config('app.invoice_retention_cleanup', 'off', true);
  return new;
end;
$function$;

drop trigger if exists invoices_keep_latest_two_customer_invoices on public.invoices;
create trigger invoices_keep_latest_two_customer_invoices
after insert or update of invoice_date, created_at
on public.invoices
for each row
execute function public.keep_latest_two_customer_invoices();

revoke all on function public.keep_latest_two_customer_invoices() from public, anon, authenticated;
