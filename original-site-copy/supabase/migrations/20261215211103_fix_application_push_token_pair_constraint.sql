ALTER TABLE public.tenant_applications
  DROP CONSTRAINT IF EXISTS tenant_applications_push_registration_token_pair_check;

ALTER TABLE public.tenant_applications
  ADD CONSTRAINT tenant_applications_push_registration_token_pair_check
  CHECK (
    (push_registration_token_hash IS NULL AND push_registration_token_expires_at IS NULL)
    OR
    (
      push_registration_token_hash IS NOT NULL
      AND push_registration_token_hash ~ '^[0-9a-f]{64}$'
      AND push_registration_token_expires_at IS NOT NULL
    )
  );
