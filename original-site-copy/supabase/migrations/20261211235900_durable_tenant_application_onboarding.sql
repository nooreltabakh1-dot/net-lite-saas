-- Durable server-only checkpoints for merchant onboarding.
-- This ledger is intentionally inaccessible to browser roles; only trusted
-- Edge Functions using the service role may read or mutate recovery metadata.
CREATE TABLE public.tenant_application_onboarding (
  application_id uuid PRIMARY KEY
    REFERENCES public.tenant_applications(id) ON DELETE CASCADE,
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE SET NULL,
  invited_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  membership_id uuid,
  step text NOT NULL DEFAULT 'claimed'
    CHECK (step IN ('claimed', 'tenant_created', 'settings_created', 'user_invited', 'membership_created', 'completed')),
  state text NOT NULL DEFAULT 'processing'
    CHECK (state IN ('processing', 'recovery_required', 'completed', 'rolled_back')),
  last_error text,
  started_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX tenant_application_onboarding_state_updated_idx
  ON public.tenant_application_onboarding(state, updated_at DESC);

ALTER TABLE public.tenant_application_onboarding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tenant_application_onboarding FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_application_onboarding TO service_role;
