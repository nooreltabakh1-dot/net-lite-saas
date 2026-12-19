-- Keep the Gemini API key account-wide, but keep model choice scoped to each activity.
-- The ciphertext remains in account_assistant_settings; no key is decrypted or rewritten.
CREATE TABLE IF NOT EXISTS public.tenant_assistant_preferences (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  model text NOT NULL DEFAULT 'gemini-3.1-flash-lite',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, owner_id)
);

ALTER TABLE public.tenant_assistant_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tenant_assistant_preferences FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.tenant_assistant_preferences TO service_role;

-- Preserve the current activity's selected model before moving model preference
-- reads/writes away from the account-level credential record.
INSERT INTO public.tenant_assistant_preferences(tenant_id, owner_id, model, updated_at)
SELECT tenant_id, owner_id, model, updated_at
FROM public.assistant_settings
WHERE tenant_id IS NOT NULL
ON CONFLICT (tenant_id, owner_id) DO NOTHING;
