create or replace function public.force_customer_auto_invoice()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.auto_invoice := true;
  return new;
end;
$$;

drop trigger if exists customers_force_auto_invoice on public.customers;
create trigger customers_force_auto_invoice
before insert or update of auto_invoice on public.customers
for each row
execute function public.force_customer_auto_invoice();

update public.customers
set auto_invoice = true
where auto_invoice is distinct from true;

revoke all on function public.force_customer_auto_invoice() from public, anon, authenticated;
