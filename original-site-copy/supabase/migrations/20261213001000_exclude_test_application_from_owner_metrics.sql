-- Link the dedicated test tenant's original join application to the
-- owner-only release settings so platform metrics can exclude it reliably.
alter table public.platform_release_settings
  add column if not exists test_application_id uuid
  references public.tenant_applications(id) on delete set null;

do $$
declare
  v_test_tenant uuid;
  v_application_count integer;
  v_application_id uuid;
begin
  select test_tenant_id into v_test_tenant
  from public.platform_release_settings
  where id = true;

  if v_test_tenant is null then
    return;
  end if;

  select count(*), (array_agg(ta.id order by ta.created_at desc))[1]
    into v_application_count, v_application_id
  from public.tenant_applications ta
  join auth.users u on lower(u.email) = lower(ta.email)
  join public.tenant_memberships tm
    on tm.user_id = u.id
   and tm.tenant_id = v_test_tenant
   and tm.role = 'owner'
   and tm.status = 'active';

  -- Only bind an unambiguous application. Never guess if duplicate requests
  -- exist for the same authenticated owner email.
  if v_application_count = 1 then
    update public.platform_release_settings
       set test_application_id = v_application_id,
           updated_at = now()
     where id = true;
  end if;
end;
$$;
