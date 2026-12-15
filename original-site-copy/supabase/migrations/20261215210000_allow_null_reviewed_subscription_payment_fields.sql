-- Reviewed subscription requests must be able to release their payment evidence.
-- The owner-only trigger guard still controls when these fields may be cleared.
ALTER TABLE public.platform_subscription_requests
  ALTER COLUMN payment_method_id DROP NOT NULL,
  ALTER COLUMN proof_path DROP NOT NULL;

COMMENT ON COLUMN public.platform_subscription_requests.payment_method_id IS
  'Nullable after approval/rejection so the platform owner can remove reviewed payment details.';

COMMENT ON COLUMN public.platform_subscription_requests.proof_path IS
  'Nullable after approval/rejection so the platform owner can remove the uploaded payment proof.';
