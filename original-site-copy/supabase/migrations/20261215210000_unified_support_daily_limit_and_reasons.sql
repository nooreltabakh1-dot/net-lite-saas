-- Unify merchant support intake and enforce one report per tenant per rolling 24 hours.
alter table public.tenants
  add column if not exists suspension_reason text;
alter table public.tenant_account_deletion_jobs
  add column if not exists deletion_reason text;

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
      and r.created_at > now() - interval '24 hours'
  ) then
    raise exception 'يمكنك إرسال بلاغ واحد فقط خلال 24 ساعة. حاول مرة أخرى لاحقًا.';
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

create or replace function public.set_platform_issue_report_status(
  p_report_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_report public.merchant_issue_reports%rowtype;
  v_reactivated boolean := false;
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'هذا الإجراء متاح لمالك المنصة فقط.';
  end if;
  if p_status not in ('open', 'in_progress', 'resolved') then
    raise exception 'حالة البلاغ غير صحيحة.';
  end if;

  select * into v_report
  from public.merchant_issue_reports
  where id = p_report_id
  for update;
  if not found then
    raise exception 'البلاغ غير موجود.';
  end if;

  if p_status = 'resolved' and v_report.issue_location = 'طلب دعم بسبب إيقاف الحساب' then
    if exists (
      select 1 from public.tenant_account_deletion_jobs j
      where j.tenant_id = v_report.tenant_id and j.status <> 'completed'
    ) then
      raise exception 'يوجد إجراء حذف نهائي قيد التنفيذ لهذا الحساب؛ لم يتم تغيير حالة الإيقاف.';
    end if;
    update public.tenants
    set status = 'active', suspension_reason = null, updated_at = now()
    where id = v_report.tenant_id and status = 'suspended';
    v_reactivated := found;
  end if;

  update public.merchant_issue_reports
  set status = p_status
  where id = p_report_id and status = v_report.status;
  if not found then
    raise exception 'تم تحديث البلاغ بالفعل. حدّث القائمة وحاول مرة أخرى.';
  end if;

  return jsonb_build_object(
    'id', p_report_id,
    'status', p_status,
    'tenant_reactivated', v_reactivated
  );
end;
$function$;

revoke all on function public.set_platform_issue_report_status(uuid, text) from public, anon;
grant execute on function public.set_platform_issue_report_status(uuid, text) to authenticated;
