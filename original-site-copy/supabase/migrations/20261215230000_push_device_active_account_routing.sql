-- Track when a browser endpoint was most recently linked to its active login.
-- The endpoint itself remains unique: one physical browser subscription belongs
-- to only the account that was last opened on that browser.
alter table public.push_subscriptions
  add column if not exists account_linked_at timestamptz not null default now();

create index if not exists push_subscriptions_account_scope_linked_idx
  on public.push_subscriptions (user_id, tenant_id, enabled, account_linked_at);
