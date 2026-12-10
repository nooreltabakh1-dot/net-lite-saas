-- Merchant platform subscriptions: one monthly subscription per tenant, prorated capacity upgrades.
create table if not exists public.platform_payment_methods (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  method_type text not null check (method_type in ('instapay','wallet','bank')),
  account_number text not null default '',
  instructions text not null default '',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.platform_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references public.tenants(id) on delete cascade,
  customer_limit integer not null default 10 check (customer_limit >= 10),
  starts_at timestamptz,
  ends_at timestamptz,
  status text not null default 'free' check (status in ('free','active','expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'free' and starts_at is null and ends_at is null) or (status <> 'free' and starts_at is not null and ends_at is not null))
);

create table if not exists public.platform_subscription_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  requested_by uuid not null references auth.users(id),
  request_type text not null check (request_type in ('subscribe','renew','upgrade')),
  requested_customer_limit integer not null check (requested_customer_limit >= 10),
  amount numeric(12,2) not null default 0 check (amount >= 0),
  payment_method_id uuid references public.platform_payment_methods(id) on delete set null,
  transfer_from text not null default '',
  is_bank_transfer boolean not null default false,
  proof_path text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  admin_note text not null default '',
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists platform_subscription_requests_tenant_created_idx
  on public.platform_subscription_requests(tenant_id, created_at desc);
create index if not exists platform_subscription_requests_status_created_idx
  on public.platform_subscription_requests(status, created_at desc);

alter table public.platform_payment_methods enable row level security;
alter table public.platform_subscriptions enable row level security;
alter table public.platform_subscription_requests enable row level security;

drop policy if exists "active payment methods readable" on public.platform_payment_methods;
create policy "active payment methods readable" on public.platform_payment_methods
for select to authenticated using (is_active or public.is_owner());
drop policy if exists "platform owner manages payment methods" on public.platform_payment_methods;
create policy "platform owner manages payment methods" on public.platform_payment_methods
for all to authenticated using (public.is_owner()) with check (public.is_owner());

drop policy if exists "tenant admins read own platform subscription" on public.platform_subscriptions;
create policy "tenant admins read own platform subscription" on public.platform_subscriptions
for select to authenticated using (tenant_id = public.current_tenant_id() and public.is_tenant_admin());
drop policy if exists "platform owner reads all platform subscriptions" on public.platform_subscriptions;
create policy "platform owner reads all platform subscriptions" on public.platform_subscriptions
for select to authenticated using (public.is_owner());
drop policy if exists "platform owner manages platform subscriptions" on public.platform_subscriptions;
create policy "platform owner manages platform subscriptions" on public.platform_subscriptions
for all to authenticated using (public.is_owner()) with check (public.is_owner());

drop policy if exists "tenant admins read own subscription requests" on public.platform_subscription_requests;
create policy "tenant admins read own subscription requests" on public.platform_subscription_requests
for select to authenticated using (tenant_id = public.current_tenant_id() and public.is_tenant_admin());
drop policy if exists "tenant admins create own subscription requests" on public.platform_subscription_requests;
create policy "tenant admins create own subscription requests" on public.platform_subscription_requests
for insert to authenticated with check (
  tenant_id = public.current_tenant_id()
  and requested_by = auth.uid()
  and public.is_tenant_admin()
  and status = 'pending'
);
drop policy if exists "platform owner reads all subscription requests" on public.platform_subscription_requests;
create policy "platform owner reads all subscription requests" on public.platform_subscription_requests
for select to authenticated using (public.is_owner());
drop policy if exists "platform owner reviews subscription requests" on public.platform_subscription_requests;
create policy "platform owner reviews subscription requests" on public.platform_subscription_requests
for update to authenticated using (public.is_owner()) with check (public.is_owner());

create or replace function public.prepare_platform_subscription_request()
returns trigger language plpgsql security definer set search_path = public, auth as $$
declare
  v_sub public.platform_subscriptions%rowtype;
  v_days numeric;
  v_total_days numeric;
begin
  if new.tenant_id <> public.current_tenant_id() or new.requested_by <> auth.uid() then
    raise exception 'غير مسموح بإنشاء طلب اشتراك لهذا النشاط';
  end if;
  if new.status <> 'pending' then raise exception 'حالة الطلب الأولية يجب أن تكون قيد المراجعة'; end if;
  if new.payment_method_id is not null and not exists (
    select 1 from public.platform_payment_methods m where m.id = new.payment_method_id and m.is_active
  ) then raise exception 'طريقة الدفع غير متاحة'; end if;

  select * into v_sub from public.platform_subscriptions where tenant_id = new.tenant_id;
  if new.request_type = 'subscribe' then
    if found and v_sub.status = 'active' and v_sub.ends_at > now() then
      raise exception 'لديك اشتراك نشط؛ استخدم طلب زيادة السعة أو التجديد';
    end if;
    new.amount := new.requested_customer_limit;
  elsif new.request_type = 'renew' then
    if not found then raise exception 'لا يوجد اشتراك سابق لتجديده'; end if;
    new.amount := new.requested_customer_limit;
  elsif new.request_type = 'upgrade' then
    if not found or v_sub.status <> 'active' or v_sub.ends_at <= now() then
      raise exception 'لا يمكن زيادة السعة بعد انتهاء الاشتراك؛ قدم طلب تجديد';
    end if;
    if new.requested_customer_limit <= v_sub.customer_limit then
      raise exception 'عدد العملاء الجديد يجب أن يكون أكبر من الحد الحالي';
    end if;
    v_days := greatest(0, extract(epoch from (v_sub.ends_at - now())) / 86400.0);
    v_total_days := greatest(1, extract(epoch from (v_sub.ends_at - v_sub.starts_at)) / 86400.0);
    new.amount := round(((new.requested_customer_limit - v_sub.customer_limit) * v_days / v_total_days)::numeric, 2);
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_prepare_platform_subscription_request on public.platform_subscription_requests;
create trigger trg_prepare_platform_subscription_request
before insert on public.platform_subscription_requests
for each row execute function public.prepare_platform_subscription_request();

create or replace function public.apply_platform_subscription_request()
returns trigger language plpgsql security definer set search_path = public, auth as $$
declare
  v_sub public.platform_subscriptions%rowtype;
  v_start timestamptz;
begin
  if old.status <> 'approved' and new.status = 'approved' then
    select * into v_sub from public.platform_subscriptions where tenant_id = new.tenant_id for update;
    if new.request_type = 'upgrade' then
      if not found or v_sub.ends_at <= now() then raise exception 'انتهى الاشتراك قبل اعتماد الزيادة'; end if;
      update public.platform_subscriptions
      set customer_limit = new.requested_customer_limit, updated_at = now()
      where tenant_id = new.tenant_id;
    else
      v_start := case when new.request_type = 'renew' and found and v_sub.ends_at > now() then v_sub.ends_at else now() end;
      insert into public.platform_subscriptions(tenant_id, customer_limit, starts_at, ends_at, status, updated_at)
      values (new.tenant_id, new.requested_customer_limit, v_start, v_start + interval '1 month', 'active', now())
      on conflict (tenant_id) do update set
        customer_limit = excluded.customer_limit,
        starts_at = excluded.starts_at,
        ends_at = excluded.ends_at,
        status = 'active',
        updated_at = now();
    end if;
    new.reviewed_at := now();
  elsif old.status <> 'rejected' and new.status = 'rejected' then
    new.reviewed_at := now();
  end if;
  return new;
end $$;

drop trigger if exists trg_apply_platform_subscription_request on public.platform_subscription_requests;
create trigger trg_apply_platform_subscription_request
before update of status on public.platform_subscription_requests
for each row execute function public.apply_platform_subscription_request();

create or replace function public.guard_tenant_writes_for_platform_subscription()
returns trigger language plpgsql security definer set search_path = public, auth as $$
declare
  v_tenant uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_count bigint;
begin
  if public.is_owner() then return coalesce(new, old); end if;
  v_tenant := case when tg_op = 'DELETE' then old.tenant_id else new.tenant_id end;
  if v_tenant is null then return coalesce(new, old); end if;
  select * into v_sub from public.platform_subscriptions where tenant_id = v_tenant;
  if found and v_sub.status = 'active' and v_sub.ends_at <= now() then
    update public.platform_subscriptions set status = 'expired', updated_at = now() where tenant_id = v_tenant;
    raise exception 'انتهى اشتراك المنصة. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  end if;
  if found and v_sub.status = 'expired' then
    raise exception 'اشتراك المنصة منتهي. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  end if;
  if tg_table_name = 'customers' and tg_op = 'INSERT' then
    select count(*) into v_count from public.customers where tenant_id = v_tenant and status <> 'archived';
    if v_count >= coalesce(v_sub.customer_limit, 10) then
      raise exception 'وصلت للحد الأقصى للعملاء في خطتك. اختر اشتراكًا أكبر لإضافة عملاء جدد.';
    end if;
  end if;
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['customers','subscriptions','invoices','invoice_skips','packages','family_groups','package_history','tenant_settings','whatsapp_messages'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists trg_platform_subscription_write_guard on public.%I', t);
      execute format('create trigger trg_platform_subscription_write_guard before insert or update or delete on public.%I for each row execute function public.guard_tenant_writes_for_platform_subscription()', t);
    end if;
  end loop;
end $$;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('platform-subscription-proofs','platform-subscription-proofs',false,5242880,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;

drop policy if exists "tenant admins upload own subscription proofs" on storage.objects;
create policy "tenant admins upload own subscription proofs" on storage.objects
for insert to authenticated with check (
  bucket_id = 'platform-subscription-proofs'
  and (storage.foldername(name))[1] = public.current_tenant_id()::text
  and public.is_tenant_admin()
);
drop policy if exists "tenant admins read own subscription proofs" on storage.objects;
create policy "tenant admins read own subscription proofs" on storage.objects
for select to authenticated using (
  bucket_id = 'platform-subscription-proofs'
  and (storage.foldername(name))[1] = public.current_tenant_id()::text
  and public.is_tenant_admin()
);
drop policy if exists "platform owner reads subscription proofs" on storage.objects;
create policy "platform owner reads subscription proofs" on storage.objects
for select to authenticated using (bucket_id = 'platform-subscription-proofs' and public.is_owner());

grant select, insert, update on public.platform_payment_methods to authenticated;
grant select, insert, update on public.platform_subscriptions to authenticated;
grant select, insert, update on public.platform_subscription_requests to authenticated;
