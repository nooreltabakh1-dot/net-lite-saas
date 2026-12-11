-- Recreate the tenant-scoped WhatsApp session table for clean installations.
-- The live database contains this table, but its original creation migration is
-- missing from the copied repository's migration history. Keep provider/session
-- identifiers inaccessible to browser roles; server code uses service_role.
CREATE TABLE IF NOT EXISTS public.tenant_whatsapp_sessions (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  omdaa_session_id text NOT NULL UNIQUE,
  connection_status text NOT NULL DEFAULT 'created'
    CHECK (connection_status = ANY (ARRAY[
      'created',
      'qr_pending',
      'connected',
      'disconnected',
      'failed'
    ]::text[])),
  connected_phone text,
  connected_name text,
  last_connected_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tenant_whatsapp_sessions_status_idx
  ON public.tenant_whatsapp_sessions (connection_status);

ALTER TABLE public.tenant_whatsapp_sessions ENABLE ROW LEVEL SECURITY;

-- Session identifiers and provider errors are server-only.
REVOKE ALL ON TABLE public.tenant_whatsapp_sessions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.tenant_whatsapp_sessions TO service_role;
