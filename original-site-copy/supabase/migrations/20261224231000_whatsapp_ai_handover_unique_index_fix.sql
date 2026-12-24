-- The pause that was never written.
--
-- The handover row is written with an upsert on (tenant_id, chat_id), but the
-- unique index behind that column pair was created as a partial index
-- (`WHERE chat_id IS NOT NULL`). Postgres will not use a partial index for an
-- ON CONFLICT target unless the statement repeats the predicate, so every
-- handover write failed with "no unique or exclusion constraint matching the
-- ON CONFLICT specification", and the log filled with "handover record failed"
-- while the bot kept answering conversations the merchant had taken over.
--
-- The replacement is a plain unique index, which ON CONFLICT (tenant_id,
-- chat_id) matches. NULL chat ids stay distinct, as they are in any unique
-- index, so rows written before chat_id existed cannot collide.

DROP INDEX IF EXISTS public.whatsapp_ai_handovers_tenant_chat_key;

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_ai_handovers_tenant_chat_key
  ON public.whatsapp_ai_handovers (tenant_id, chat_id);

-- The pause belongs to the conversation, so the lookup is by chat id. Keep an
-- index for the cleanup that drops expired pauses.
CREATE INDEX IF NOT EXISTS whatsapp_ai_handovers_paused_until_idx
  ON public.whatsapp_ai_handovers (paused_until);
