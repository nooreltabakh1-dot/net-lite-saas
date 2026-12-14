create table if not exists private.tenant_application_rate_limits (
  ip_fingerprint text primary key
    check (ip_fingerprint ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  attempts integer not null check (attempts >= 1),
  updated_at timestamptz not null default pg_catalog.now()
);

create index if not exists tenant_application_rate_limits_window_idx
  on private.tenant_application_rate_limits (window_started_at);

revoke all on table private.tenant_application_rate_limits
  from public, anon, authenticated, service_role;

create or replace function public.consume_tenant_application_rate_limit(
  p_ip_fingerprint text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_now timestamptz := pg_catalog.now();
  v_attempts integer;
begin
  if p_ip_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid rate limit fingerprint' using errcode = '22023';
  end if;

  delete from private.tenant_application_rate_limits
  where window_started_at < v_now - interval '24 hours';

  insert into private.tenant_application_rate_limits as current_limit (
    ip_fingerprint,
    window_started_at,
    attempts,
    updated_at
  ) values (
    p_ip_fingerprint,
    v_now,
    1,
    v_now
  )
  on conflict (ip_fingerprint) do update
  set
    window_started_at = case
      when current_limit.window_started_at <= v_now - interval '15 minutes'
        then v_now
      else current_limit.window_started_at
    end,
    attempts = case
      when current_limit.window_started_at <= v_now - interval '15 minutes'
        then 1
      else current_limit.attempts + 1
    end,
    updated_at = v_now
  returning attempts into v_attempts;

  return v_attempts <= 5;
end;
$function$;

revoke all on function public.consume_tenant_application_rate_limit(text)
  from public, anon, authenticated;
grant execute on function public.consume_tenant_application_rate_limit(text)
  to service_role;
