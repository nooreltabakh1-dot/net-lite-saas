-- The typing indicator, so a customer sees the bot working instead of a silent
-- pause. It is best effort and switched here, so the merchant can turn it off
-- without a deploy. Read receipts are not offered: the documentation lists
-- /messages/read, but the live API answers 404 for it.
ALTER TABLE public.whatsapp_ai_limits
  ADD COLUMN IF NOT EXISTS send_typing boolean NOT NULL DEFAULT true;
