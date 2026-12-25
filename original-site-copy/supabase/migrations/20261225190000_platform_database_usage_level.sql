-- How full the database is, in three words, so something outside the database
-- can warn the owner before the free plan's 500 MB limit stops writes.
--
-- The limit is not a slowdown: past the database quota on the free plan the
-- project refuses writes, so invoices and customers stop saving while the site
-- still looks fine. Nothing on the platform could see the number, so the only
-- way to learn it was to open the Supabase dashboard.
--
-- This returns a level, never a byte count: 'ok' below half, 'half' from
-- 250 MB, 'near' from 350 MB (70% of 500 MB). The uptime worker reads it with
-- the public key and messages the owner on Telegram. A coarse answer keeps the
-- platform's own size out of public view while still giving the alert what it
-- needs.

create or replace function public.platform_database_usage_level()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when pg_database_size(current_database()) >= 350::bigint * 1024 * 1024 then 'near'
    when pg_database_size(current_database()) >= 250::bigint * 1024 * 1024 then 'half'
    else 'ok'
  end;
$$;

comment on function public.platform_database_usage_level() is
  'Coarse database-usage level for the free-plan 500 MB limit: ok, half (250 MB) or near (350 MB). Read by the uptime worker to alert the owner before writes stop.';

revoke all on function public.platform_database_usage_level() from public;
grant execute on function public.platform_database_usage_level() to anon, authenticated;
