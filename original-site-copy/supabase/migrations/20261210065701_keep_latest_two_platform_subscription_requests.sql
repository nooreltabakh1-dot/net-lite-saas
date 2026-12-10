create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.keep_latest_two_platform_subscription_requests()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.platform_subscription_requests r
  where r.tenant_id = new.tenant_id
    and r.id in (
      select old_request.id
      from public.platform_subscription_requests old_request
      where old_request.tenant_id = new.tenant_id
      order by old_request.created_at desc, old_request.id desc
      offset 2
    );
  return new;
end;
$$;

revoke all on function private.keep_latest_two_platform_subscription_requests() from public, anon, authenticated;

drop trigger if exists trg_keep_latest_two_platform_subscription_requests on public.platform_subscription_requests;
create trigger trg_keep_latest_two_platform_subscription_requests
after insert on public.platform_subscription_requests
for each row execute function private.keep_latest_two_platform_subscription_requests();

with ranked as (
  select id, row_number() over (partition by tenant_id order by created_at desc, id desc) as position
  from public.platform_subscription_requests
)
delete from public.platform_subscription_requests r
using ranked
where r.id = ranked.id and ranked.position > 2;
