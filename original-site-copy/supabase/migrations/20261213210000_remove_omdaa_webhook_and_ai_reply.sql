-- Remove the retired Omdaa inbound webhook and AI auto-reply data.
-- Outbound WhatsApp session management and message sending are kept intact.
drop table if exists public.omdaa_webhook_diagnostics cascade;
drop table if exists public.omdaa_webhook_events_v2 cascade;
drop table if exists public.whatsapp_incoming_messages cascade;
drop table if exists public.tenant_whatsapp_ai_settings cascade;
