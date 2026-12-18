-- Update a family group's primary number atomically with all linked subscriptions.
-- The function runs as the caller so existing tenant RLS policies remain in force.
create or replace function public.update_family_group(
  p_group_id uuid,
  p_group_number text,
  p_name text,
  p_kind text,
  p_expiry_date date,
  p_my_etisalat_number text,
  p_notes text
)
returns integer
language plpgsql
security invoker
set search_path = public, auth
as $$
declare
  v_tenant_id uuid;
  v_old_number text;
  v_updated_lines integer := 0;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول لتعديل خط العائلة';
  end if;

  v_tenant_id := public.current_tenant_id();
  if v_tenant_id is null then
    raise exception 'تعذر تحديد نشاطك الحالي';
  end if;

  if nullif(btrim(coalesce(p_group_number, '')), '') is null then
    raise exception 'رقم خط العائلة مطلوب';
  end if;

  select fg.group_number
    into v_old_number
    from public.family_groups fg
   where fg.id = p_group_id
     and fg.tenant_id = v_tenant_id
   for update;

  if not found then
    raise exception 'خط العائلة غير موجود أو ليس تابعًا لنشاطك';
  end if;

  if exists (
    select 1
      from public.family_groups fg
     where fg.group_number = btrim(p_group_number)
       and fg.id <> p_group_id
  ) then
    raise exception 'رقم خط العائلة مستخدم بالفعل في مجموعة أخرى';
  end if;

  update public.family_groups
     set group_number = btrim(p_group_number),
         name = coalesce(p_name, ''),
         kind = coalesce(p_kind, 'family'),
         expiry_date = p_expiry_date,
         my_etisalat_number = nullif(btrim(coalesce(p_my_etisalat_number, '')), ''),
         notes = coalesce(p_notes, '')
   where id = p_group_id
     and tenant_id = v_tenant_id;

  update public.subscriptions
     set family_number = btrim(p_group_number)
   where tenant_id = v_tenant_id
     and family_number = v_old_number;

  get diagnostics v_updated_lines = row_count;
  return v_updated_lines;
end;
$$;

revoke all on function public.update_family_group(uuid, text, text, text, date, text, text) from public, anon;
grant execute on function public.update_family_group(uuid, text, text, text, date, text, text) to authenticated;
