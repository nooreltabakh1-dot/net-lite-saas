-- Store the optional My Etisalat number associated with each family group.
-- Keep it as text so leading zeroes are preserved; existing groups remain valid.
ALTER TABLE public.family_groups
  ADD COLUMN IF NOT EXISTS my_etisalat_number text;
