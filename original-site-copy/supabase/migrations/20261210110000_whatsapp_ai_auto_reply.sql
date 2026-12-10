-- Tenant-scoped WhatsApp AI auto-reply settings and inbound idempotency log.
create table if not exists public.tenant_whatsapp_ai_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  enabled boolean not null default false,
  paused_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.tenant_whatsapp_ai_settings enable row level security;
revoke all on table public.tenant_whatsapp_ai_settings from public, anon, authenticated;
grant select, insert, update, delete on table public.tenant_whatsapp_ai_settings to service_role;

create table if not exists public.whatsapp_incoming_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  provider_message_id text not null,
  from_number text not null,
  body text not null,
  status text not null default 'received' check (status in ('received','processing','replied','failed')),
  reply_body text,
  error text,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (tenant_id, provider_message_id)
);
create index if not exists whatsapp_incoming_messages_conversation_idx
  on public.whatsapp_incoming_messages (tenant_id, from_number, created_at desc);
alter table public.whatsapp_incoming_messages enable row level security;
revoke all on table public.whatsapp_incoming_messages from public, anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_incoming_messages to service_role;
