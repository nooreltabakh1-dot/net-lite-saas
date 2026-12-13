-- Remove webhook diagnostics/events and the retired AI auto-reply setting.
-- Preserve historical inbound WhatsApp messages; dropping them would permanently erase
-- message history and is not required to disable webhook handling or AI auto-replies.
drop table if exists public.omdaa_webhook_diagnostics cascade;
drop table if exists public.omdaa_webhook_events_v2 cascade;
drop table if exists public.tenant_whatsapp_ai_settings cascade;
