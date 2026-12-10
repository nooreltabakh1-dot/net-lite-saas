-- Keep only the two most recent package-change records for each customer.
create or replace function public.keep_latest_two_customer_package_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  -- Serialize concurrent history writes for the same customer.
  perform pg_advisory_xact_lock(hashtextextended(new.customer_id::text, 1));

  delete from public.package_history h
  where h.tenant_id = new.tenant_id
    and h.customer_id = new.customer_id
    and h.id in (
      select older.id
      from public.package_history older
      where older.tenant_id = new.tenant_id
        and older.customer_id = new.customer_id
      order by older.created_at desc, older.id desc
      offset 2
    );

  return new;
end;
$function$;

drop trigger if exists package_history_keep_latest_two on public.package_history;
create trigger package_history_keep_latest_two
after insert or update of created_at
on public.package_history
for each row
execute function public.keep_latest_two_customer_package_history();

-- Apply the same retention rule to records that already exist.
with ranked as (
  select id,
         row_number() over (
           partition by tenant_id, customer_id
           order by created_at desc, id desc
         ) as row_num
  from public.package_history
)
delete from public.package_history h
using ranked r
where h.id = r.id
  and r.row_num > 2;

revoke all on function public.keep_latest_two_customer_package_history() from public, anon, authenticated;
