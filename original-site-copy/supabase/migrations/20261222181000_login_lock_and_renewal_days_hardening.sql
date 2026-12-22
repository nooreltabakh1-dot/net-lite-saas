-- Two hardening fixes from the security audit.
--
-- 1. clear_login_failures(p_email) was executable by anon and authenticated, and
--    it deleted the caller's own lock row. A guesser could call it after every
--    four wrong passwords, so the five-failure lock never fired. It is now a
--    service-role-only function, called by the server after a successful sign-in.
--    It also clears every lock row for the email now, because the failed attempts
--    may have arrived from more than one address and a server-side call cannot see
--    the browser's IP.
--
-- 2. nl_tenant_renewal_days(p_tenant_id) is SECURITY DEFINER and was granted to
--    authenticated without checking ownership, so any signed-in merchant could
--    read another tenant's brand (WE vs Etisalat) by passing its id. It now
--    refuses a tenant other than the caller's own. Platform owners keep access,
--    they work across tenants by design, and service-role/trigger callers are
--    unaffected because they have no auth.uid().

create or replace function public.clear_login_failures(p_email text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
begin
  if pg_catalog.char_length(v_email) < 3 then
    return;
  end if;
  delete from private.login_attempt_locks where email = v_email;
end;
$function$;

revoke all on function public.clear_login_failures(text) from public, anon, authenticated;
grant execute on function public.clear_login_failures(text) to service_role;

create or replace function public.nl_tenant_renewal_days(p_tenant_id uuid)
returns integer[]
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and p_tenant_id is distinct from public.current_tenant_id()
     and not public.is_owner() then
    raise exception 'غير مصرح بالوصول إلى بيانات نشاط آخر' using errcode = '42501';
  end if;

  return case
    when exists (
      select 1
      from public.tenants t
      where t.id = p_tenant_id
        and left(coalesce(t.slug, ''), 3) = 'we-'
    ) then array[1, 16]
    else array[1, 15]
  end;
end;
$$;

revoke all on function public.nl_tenant_renewal_days(uuid) from public, anon;
grant execute on function public.nl_tenant_renewal_days(uuid) to authenticated, service_role;

comment on function public.nl_tenant_renewal_days(uuid) is
  'Renewal days of the tenant''s brand: [1,16] for a WE tenant (slug "we-..."), [1,15] for Etisalat. Refuses a tenant other than the caller''s own unless the caller is a platform owner.';
