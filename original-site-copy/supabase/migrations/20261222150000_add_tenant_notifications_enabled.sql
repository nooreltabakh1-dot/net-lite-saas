-- Master on/off for app notifications, per merchant (tenant).
-- One column, default on: no new table, no history.
alter table public.tenants
  add column if not exists notifications_enabled boolean not null default true;
