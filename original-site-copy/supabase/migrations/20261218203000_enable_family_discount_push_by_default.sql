-- Enable family discount expiry reminders by default for all merchant tenants.
-- Merchants can still turn the reminder off from Settings > Mobile notifications.

alter table public.tenant_settings
  alter column family_discount_push_enabled set default true;

update public.tenant_settings
set family_discount_push_enabled = true
where family_discount_push_enabled is distinct from true;
