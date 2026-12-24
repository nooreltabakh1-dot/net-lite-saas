-- A model the reply falls back to when the merchant's own model answers 503 or
-- times out. A setting rather than a constant, so it can change without a
-- deploy. The merchant's model choice stays the primary and is never replaced.
ALTER TABLE public.whatsapp_ai_limits
  ADD COLUMN IF NOT EXISTS fallback_model text NOT NULL DEFAULT 'gemini-2.5-flash';
