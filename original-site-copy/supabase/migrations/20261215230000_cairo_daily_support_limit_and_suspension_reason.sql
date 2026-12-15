-- Enforce one merchant support report per Cairo calendar day and expose only the
-- current suspended merchant's own suspension reason.
create or replace function public.submit_merchant_issue_report(
  p_description text,
  p_location text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_user_id uuid := auth.uid();
  v_tenant_id uuid;
  v_description text := btrim(coalesce(p_description, ''));
  v_location text := btrim(coalesce(p_location, ''));
  v_report_id uuid;
begin
  if v_user_id is null or public.is_owner() then
    raise exception 'يجب تسجيل الدخول بحساب تاجر لإرسال البلاغ.';
  end if;
  if char_length(v_description) < 5 or char_length(v_description) > 5000 then
    raise exception 'اكتب وصفًا من 5 إلى 5000 حرف.';
  end if;
  if char_length(v_location) < 2 or char_length(v_location) > 500 then
    raise exception 'حدد مكان المشكلة بشكل صحيح.';
  end if;

  select tm.tenant_id into v_tenant_id
  from public.tenant_memberships tm
  join public.tenants t on t.id = tm.tenant_id
  where tm.user_id = v_user_id
    and tm.status = 'active'
    and tm.role in ('owner', 'admin')
    and (
      (t.status = 'active' and t.id = public.current_tenant_id())
      or t.status = 'suspended'
    )
    and not exists (
      select 1 from public.tenant_account_deletion_jobs j
      where j.user_id = v_user_id and j.status <> 'completed'
    )
  order by case when t.status = 'suspended' then 0 else 1 end
  limit 1;

  if v_tenant_id is null then
    raise exception 'لا يمكن إرسال بلاغ من هذا الحساب.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_tenant_id::text, 0));

  if exists (
    select 1
    from public.merchant_issue_reports r
    where r.tenant_id = v_tenant_id
      and (r.created_at at time zone 'Africa/Cairo')::date =
          (now() at time zone 'Africa/Cairo')::date
  ) then
    raise exception 'تم إرسال بلاغ اليوم بالفعل. يمكنك إرسال بلاغ جديد بعد الساعة 12:00 صباحًا.';
  end if;

  insert into public.merchant_issue_reports (
    tenant_id, submitted_by, issue_description, issue_location
  ) values (
    v_tenant_id, v_user_id, v_description, v_location
  )
  returning id into v_report_id;

  return v_report_id;
end;
$function$;

revoke all on function public.submit_merchant_issue_report(text, text) from public, anon;
grant execute on function public.submit_merchant_issue_report(text, text) to authenticated;

-- The table trigger also enforces the limit for inserts made outside this RPC.
-- Keep it aligned with the Cairo calendar-day rule so it cannot reintroduce
-- the old rolling 24-hour restriction.
create or replace function public.enforce_merchant_issue_report_daily_limit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.tenant_id::text, 0));

  if exists (
    select 1
    from public.merchant_issue_reports r
    where r.tenant_id = new.tenant_id
      and (r.created_at at time zone 'Africa/Cairo')::date =
          (now() at time zone 'Africa/Cairo')::date
  ) then
    raise exception 'تم إرسال بلاغ اليوم بالفعل. يمكنك إرسال بلاغ جديد بعد الساعة 12:00 صباحًا.';
  end if;

  return new;
end;
$function$;


create or replace function public.current_user_tenant_suspension_reason()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $function$
  select t.suspension_reason
  from public.tenant_memberships tm
  join public.tenants t on t.id = tm.tenant_id
  where tm.user_id = auth.uid()
    and tm.status = 'active'
    and t.status = 'suspended'
    and not public.is_owner()
  limit 1;
$function$;

revoke all on function public.current_user_tenant_suspension_reason() from public, anon;
grant execute on function public.current_user_tenant_suspension_reason() to authenticated;
