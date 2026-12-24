-- Runaway-loop breakers for the WhatsApp bot, not a usage quota.
-- One platform row, so the owner can raise the numbers from the database
-- without a deploy. Merchants never see these and cannot change them.
CREATE TABLE IF NOT EXISTS public.whatsapp_ai_limits (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  daily_reply_limit integer NOT NULL DEFAULT 2000 CHECK (daily_reply_limit > 0),
  customer_burst_limit integer NOT NULL DEFAULT 12 CHECK (customer_burst_limit > 0),
  customer_burst_window_minutes integer NOT NULL DEFAULT 10 CHECK (customer_burst_window_minutes > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.whatsapp_ai_limits (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.whatsapp_ai_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.whatsapp_ai_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.whatsapp_ai_limits TO service_role;
