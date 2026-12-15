-- Optional reason when a platform owner rejects a merchant application.
ALTER TABLE public.tenant_applications
  ADD COLUMN IF NOT EXISTS rejection_reason text
  CHECK (rejection_reason IS NULL OR char_length(trim(rejection_reason)) BETWEEN 1 AND 500);
