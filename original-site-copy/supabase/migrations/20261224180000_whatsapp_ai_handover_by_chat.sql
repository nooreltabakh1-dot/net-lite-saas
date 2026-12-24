-- A pause belongs to the conversation, not to a person.
--
-- The pause was filed under the sender's number, and for a message the merchant
-- sends that number is the merchant's own, so the customer's next message never
-- found it. Omdaa carries the same chat id on both directions of one
-- conversation, so that is the key a pause can be found by.
ALTER TABLE public.whatsapp_ai_handovers
  ADD COLUMN IF NOT EXISTS chat_id text;

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_ai_handovers_tenant_chat_key
  ON public.whatsapp_ai_handovers (tenant_id, chat_id)
  WHERE chat_id IS NOT NULL;
