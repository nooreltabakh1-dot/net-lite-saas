-- The merchant does not want WhatsApp message history to pile up. A day is
-- enough for the settings card and for blocking a provider retry, and the
-- window lives here so it can be raised without a deploy.
ALTER TABLE public.whatsapp_ai_limits
  ADD COLUMN IF NOT EXISTS message_retention_hours integer NOT NULL DEFAULT 24
  CHECK (message_retention_hours BETWEEN 1 AND 8760);
