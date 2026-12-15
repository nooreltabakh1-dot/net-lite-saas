-- Independent support intake for deleted accounts. Suspended merchants use the existing
-- merchant_issue_reports workflow so their messages appear in the owner's existing support inbox.

create table if not exists public.account_access_support_messages (
  id uuid primary key default gen_random_uuid(),
  contact_name text not null,
  contact_email text not null,
  account_status text not null check (account_status in ('deleted')),
  message text not null,
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint account_access_support_name_length check (char_length(btrim(contact_name)) between 2 and 100),
  constraint account_access_support_email_length check (char_length(btrim(contact_email)) between 5 and 254),
  constraint account_access_support_message_length check (char_length(btrim(message)) between 5 and 3000)
);

create index if not exists account_access_support_messages_created_at_idx
  on public.account_access_support_messages (created_at desc);
create index if not exists account_access_support_messages_email_created_at_idx
  on public.account_access_support_messages (lower(contact_email), created_at desc);

alter table public.account_access_support_messages enable row level security;

revoke all on table public.account_access_support_messages from public, anon, authenticated;
grant select on table public.account_access_support_messages to authenticated;
grant update (status, updated_at) on table public.account_access_support_messages to authenticated;

drop policy if exists "Platform owner reads account access support messages" on public.account_access_support_messages;
create policy "Platform owner reads account access support messages"
  on public.account_access_support_messages
  for select to authenticated
  using ((select public.is_owner()));

drop policy if exists "Platform owner updates account access support messages" on public.account_access_support_messages;
create policy "Platform owner updates account access support messages"
  on public.account_access_support_messages
  for update to authenticated
  using ((select public.is_owner()))
  with check ((select public.is_owner()));

create or replace function public.submit_account_access_support(
  p_name text,
  p_email text,
  p_message text,
  p_account_status text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_message text := btrim(coalesce(p_message, ''));
  v_id uuid;
begin
  if char_length(v_name) < 2 or char_length(v_name) > 100 then
    raise exception 'اكتب اسمًا صحيحًا من حرفين إلى 100 حرف.';
  end if;
  if char_length(v_email) < 5 or char_length(v_email) > 254
     or v_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' then
    raise exception 'اكتب بريدًا إلكترونيًا صحيحًا.';
  end if;
  if char_length(v_message) < 5 or char_length(v_message) > 3000 then
    raise exception 'اكتب رسالة من 5 إلى 3000 حرف.';
  end if;
  if p_account_status is null or p_account_status <> 'deleted' then
    raise exception 'حالة الحساب غير صحيحة.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_email, 0));

  if (
    select count(*)
    from public.account_access_support_messages m
    where lower(m.contact_email) = v_email
      and m.created_at > now() - interval '1 hour'
  ) >= 3 then
    raise exception 'تم إرسال عدة رسائل من هذا البريد مؤخرًا. حاول مرة أخرى بعد قليل.';
  end if;

  insert into public.account_access_support_messages (
    contact_name, contact_email, account_status, message
  ) values (
    v_name, v_email, p_account_status, v_message
  )
  returning id into v_id;

  return v_id;
end;
$function$;

revoke all on function public.submit_account_access_support(text, text, text, text) from public;
grant execute on function public.submit_account_access_support(text, text, text, text) to anon, authenticated;

-- Suspended merchants submit into the existing merchant_issue_reports inbox.
-- This narrow RPC bypasses the normal active-tenant lookup only after verifying
-- the caller is an active tenant owner/admin whose tenant is currently suspended.
create or replace function public.submit_suspended_merchant_issue_report(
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
  if v_user_id is null then
    raise exception 'يجب تسجيل الدخول لإرسال البلاغ.';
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
    and t.status = 'suspended'
    and not public.is_owner()
    and not exists (
      select 1 from public.tenant_account_deletion_jobs j
      where j.user_id = v_user_id and j.status <> 'completed'
    )
  limit 1;

  if v_tenant_id is null then
    raise exception 'لا يمكن إرسال بلاغ من هذا الحساب.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));

  if (
    select count(*)
    from public.merchant_issue_reports r
    where r.submitted_by = v_user_id
      and r.created_at > now() - interval '1 hour'
  ) >= 3 then
    raise exception 'تم إرسال عدة بلاغات مؤخرًا. حاول مرة أخرى بعد قليل.';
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

revoke all on function public.submit_suspended_merchant_issue_report(text, text) from public, anon;
grant execute on function public.submit_suspended_merchant_issue_report(text, text) to authenticated;

-- Keep the completed deletion job visible to its original signed-in JWT so
-- the app can show the deleted-account screen after relational/Auth cleanup.
create or replace function public.current_user_tenant_deletion_status()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $function$
  select case
    when j.status = 'auth_pending'
      and not exists (select 1 from auth.users u where u.id = j.user_id)
      then 'completed'
    else j.status
  end
  from public.tenant_account_deletion_jobs j
  where j.user_id = auth.uid()
  order by j.created_at desc
  limit 1
$function$;

revoke all on function public.current_user_tenant_deletion_status() from public, anon;
grant execute on function public.current_user_tenant_deletion_status() to authenticated;
