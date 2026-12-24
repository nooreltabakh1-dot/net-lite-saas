-- The merchant's single control for the WhatsApp AI auto-reply: one on/off
-- switch per section. Everything else about the bot is fixed behaviour, so no
-- other column or table is exposed to the merchant.
-- Default off: a section that never touches the switch never gets a bot.
CREATE TABLE IF NOT EXISTS public.tenant_whatsapp_ai_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tenant_whatsapp_ai_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tenant_whatsapp_ai_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_whatsapp_ai_settings TO service_role;

-- The inbound table already has the per-merchant dedupe key on
-- (tenant_id, provider_message_id). Counting one merchant's replies for the
-- daily cap must not scan the whole table, hence the time-ordered index.
CREATE INDEX IF NOT EXISTS whatsapp_incoming_messages_tenant_created_idx
  ON public.whatsapp_incoming_messages (tenant_id, created_at DESC);
