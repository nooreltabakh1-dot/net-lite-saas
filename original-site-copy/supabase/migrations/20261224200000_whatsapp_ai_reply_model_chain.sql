-- The reply tries a chain of models in order, one attempt each, inside the
-- budget the worker allows. The order lives here so a model that Google retires
-- is a data change, not a deploy.
--
-- Starting order, lightest first. The audit agent is testing which names this
-- key can actually reach; whichever answer it gives replaces this list.
ALTER TABLE public.whatsapp_ai_limits
  ADD COLUMN IF NOT EXISTS reply_models text[] NOT NULL
  DEFAULT ARRAY['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.5-flash'];
