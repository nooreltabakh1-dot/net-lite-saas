-- Handover state and the statuses the bot needs to record honestly.
-- One row per (merchant, customer): while paused_until is in the future the
-- merchant is handling that customer, and the bot stays out of the way. The
-- row expires by itself, so the bot returns after 30 minutes of silence.
CREATE TABLE IF NOT EXISTS public.whatsapp_ai_handovers (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_number text NOT NULL,
  paused_until timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, customer_number)
);

ALTER TABLE public.whatsapp_ai_handovers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.whatsapp_ai_handovers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.whatsapp_ai_handovers TO service_role;

-- The inbound table's status check must allow the two outcomes the bot can
-- now record: paused (merchant is handling the customer) and skipped (daily cap).
ALTER TABLE public.whatsapp_incoming_messages
  DROP CONSTRAINT IF EXISTS whatsapp_incoming_messages_status_check;
ALTER TABLE public.whatsapp_incoming_messages
  ADD CONSTRAINT whatsapp_incoming_messages_status_check
  CHECK (status IN ('received','processing','replied','failed','paused','skipped'));
