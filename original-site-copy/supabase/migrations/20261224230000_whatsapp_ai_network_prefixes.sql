-- Which prefix belongs to which network, so the bot can tell a customer that a
-- number is not on the section's network instead of taking a booking it cannot
-- fulfil. The map lives in the settings row, so a wrong prefix is one edit away
-- and needs no deploy. The defaults are the ones the merchant confirmed:
-- Etisalat numbers start 011, WE numbers start 015.
ALTER TABLE public.whatsapp_ai_limits
  ADD COLUMN IF NOT EXISTS network_prefixes jsonb NOT NULL
  DEFAULT '{"etisalat": ["011"], "we": ["015"]}'::jsonb;
