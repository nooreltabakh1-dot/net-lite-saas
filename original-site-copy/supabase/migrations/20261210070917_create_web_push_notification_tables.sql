-- Restored source for the already-applied Web Push notification schema.
-- This file documents the schema currently present in the shared Supabase project.
-- Do not re-apply it to a database where version 20261210070917 is already recorded.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid references public.tenants(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_secret text not null,
  expiration_time bigint,
  user_agent text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid references public.tenants(id) on delete cascade,
  category text not null check (category in (
    'invoice_created', 'subscription_status', 'subscription_reminder',
    'customer_activity', 'line_activity', 'whatsapp_status',
    'merchant_application', 'subscription_request', 'capacity_request',
    'problem_report', 'payment_proof'
  )),
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid references public.tenants(id) on delete cascade,
  audience text not null check (audience in ('merchant', 'owner')),
  category text not null check (category in (
    'invoice_created', 'subscription_status', 'subscription_reminder',
    'customer_activity', 'line_activity', 'whatsapp_status',
    'merchant_application', 'subscription_request', 'capacity_request',
    'problem_report', 'payment_proof'
  )),
  title text not null,
  body text not null,
  payload jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  constraint user_notifications_audience_scope_check check (
    (audience = 'owner' and tenant_id is null)
    or (audience = 'merchant' and tenant_id is not null)
  )
);

create unique index if not exists notification_preferences_scope_category_uidx
  on public.notification_preferences (
    user_id,
    coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    category
  );
create index if not exists push_subscriptions_user_scope_idx
  on public.push_subscriptions (user_id, tenant_id, enabled);
create index if not exists user_notifications_recipient_created_idx
  on public.user_notifications (recipient_user_id, created_at desc);
create index if not exists user_notifications_tenant_created_idx
  on public.user_notifications (tenant_id, created_at desc);

alter table public.push_subscriptions enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.user_notifications enable row level security;

drop policy if exists push_subscriptions_select_own on public.push_subscriptions;
create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated
  using (
    user_id = auth.uid()
    and ((tenant_id is null and public.is_owner())
      or tenant_id = public.current_tenant_id())
  );
drop policy if exists push_subscriptions_insert_own on public.push_subscriptions;
create policy push_subscriptions_insert_own on public.push_subscriptions
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and ((tenant_id is null and public.is_owner())
      or tenant_id = public.current_tenant_id())
  );
drop policy if exists push_subscriptions_update_own on public.push_subscriptions;
create policy push_subscriptions_update_own on public.push_subscriptions
  for update to authenticated
  using (
    user_id = auth.uid()
    and ((tenant_id is null and public.is_owner())
      or tenant_id = public.current_tenant_id())
  )
  with check (
    user_id = auth.uid()
    and ((tenant_id is null and public.is_owner())
      or tenant_id = public.current_tenant_id())
  );
drop policy if exists push_subscriptions_delete_own on public.push_subscriptions;
create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete to authenticated
  using (
    user_id = auth.uid()
    and ((tenant_id is null and public.is_owner())
      or tenant_id = public.current_tenant_id())
  );

drop policy if exists notification_preferences_select_own on public.notification_preferences;
create policy notification_preferences_select_own on public.notification_preferences
  for select to authenticated
  using (
    user_id = auth.uid()
    and ((tenant_id is null and public.is_owner())
      or tenant_id = public.current_tenant_id())
  );
drop policy if exists notification_preferences_insert_own on public.notification_preferences;
create policy notification_preferences_insert_own on public.notification_preferences
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and ((tenant_id is null and public.is_owner())
      or tenant_id = public.current_tenant_id())
  );
drop policy if exists notification_preferences_update_own on public.notification_preferences;
create policy notification_preferences_update_own on public.notification_preferences
  for update to authenticated
  using (
    user_id = auth.uid()
    and ((tenant_id is null and public.is_owner())
      or tenant_id = public.current_tenant_id())
  )
  with check (
    user_id = auth.uid()
    and ((tenant_id is null and public.is_owner())
      or tenant_id = public.current_tenant_id())
  );
drop policy if exists notification_preferences_delete_own on public.notification_preferences;
create policy notification_preferences_delete_own on public.notification_preferences
  for delete to authenticated
  using (
    user_id = auth.uid()
    and ((tenant_id is null and public.is_owner())
      or tenant_id = public.current_tenant_id())
  );

drop policy if exists user_notifications_select_own on public.user_notifications;
create policy user_notifications_select_own on public.user_notifications
  for select to authenticated
  using (
    recipient_user_id = auth.uid()
    and (
      (audience = 'owner' and tenant_id is null and public.is_owner())
      or (audience = 'merchant' and tenant_id = public.current_tenant_id())
    )
  );
drop policy if exists user_notifications_update_own on public.user_notifications;
create policy user_notifications_update_own on public.user_notifications
  for update to authenticated
  using (
    recipient_user_id = auth.uid()
    and (
      (audience = 'owner' and tenant_id is null and public.is_owner())
      or (audience = 'merchant' and tenant_id = public.current_tenant_id())
    )
  )
  with check (
    recipient_user_id = auth.uid()
    and (
      (audience = 'owner' and tenant_id is null and public.is_owner())
      or (audience = 'merchant' and tenant_id = public.current_tenant_id())
    )
  );

revoke all on public.push_subscriptions, public.notification_preferences, public.user_notifications from anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.notification_preferences to authenticated;
grant select, update on public.user_notifications to authenticated;
grant all on public.push_subscriptions, public.notification_preferences, public.user_notifications to service_role;
