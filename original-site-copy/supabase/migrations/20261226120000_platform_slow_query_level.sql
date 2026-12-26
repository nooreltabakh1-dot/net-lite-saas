-- Whether any of the app's own queries has become slow, in one word, so
-- something outside the database can warn the owner before merchants feel it.
--
-- The dashboard statistics scan every customer and invoice, and at today's 124
-- customers that is nothing. At 50,000 it is the first thing to fall over, and
-- the only way to know was to open the Supabase dashboard and read the
-- statement statistics by hand.
--
-- This answers a coarse question and nothing more: 'slow' when a statement
-- against one of the app's own tables averages 500 ms or more over at least
-- five calls, 'ok' otherwise. The call count keeps a one-off admin query from
-- firing it, and the schema filter keeps the dashboard's own catalog
-- introspection - which is genuinely slow and never touches a merchant - from
-- firing it either. No query text, no timings and no table names leave the
-- database; the uptime worker turns the word into one Telegram message.
--
-- Depends on the pg_stat_statements extension, which this project already has
-- in the extensions schema.

create or replace function public.platform_slow_query_level()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case when exists (
    select 1
      from extensions.pg_stat_statements
     where calls >= 5
       and mean_exec_time >= 500
       and query ilike '%public.%'
       and query not ilike '%pg_stat_statements%'
  ) then 'slow' else 'ok' end;
$$;

comment on function public.platform_slow_query_level() is
  'Coarse slow-query level for the uptime worker: slow when an app query averages 500 ms or more over at least five calls, ok otherwise. Returns no query text, timings or table names.';

revoke all on function public.platform_slow_query_level() from public;
grant execute on function public.platform_slow_query_level() to anon, authenticated;
