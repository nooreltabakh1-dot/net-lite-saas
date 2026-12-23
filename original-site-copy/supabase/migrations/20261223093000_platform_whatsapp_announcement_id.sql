-- Per-campaign WhatsApp progress for platform announcements: every send row
-- records which announcement it belongs to, so the owner screen can show how
-- many went out, how many failed and how many are still waiting.
ALTER TABLE public.platform_whatsapp_sends
  ADD COLUMN IF NOT EXISTS announcement_id uuid;

CREATE INDEX IF NOT EXISTS platform_whatsapp_sends_announcement_idx
  ON public.platform_whatsapp_sends (announcement_id, created_at DESC);
