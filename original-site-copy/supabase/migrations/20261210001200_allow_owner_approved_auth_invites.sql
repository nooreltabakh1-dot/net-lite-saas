-- Allow only owner-approved tenant invitations to create Auth users.
-- Public signup remains closed, and invited merchants are NOT platform owners.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if not exists (
    select 1
    from public.tenant_applications
    where lower(trim(email)) = lower(trim(new.email))
      and status = 'inviting'
  ) then
    raise exception 'التسجيل مغلق: لا يمكن إنشاء حساب إلا بدعوة معتمدة من مالك المنصة';
  end if;

  -- Tenant membership and role are assigned by the owner-only
  -- approve-tenant-application Edge Function after the invite succeeds.
  -- Never grant the platform-level owner role from this Auth trigger.
  return new;
end;
$function$;
