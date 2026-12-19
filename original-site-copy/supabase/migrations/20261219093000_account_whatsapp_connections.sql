-- Account-owned WhatsApp connections with per-section assignments.
-- Existing tenant sessions are copied without changing or deleting their provider IDs.
CREATE TABLE IF NOT EXISTS public.account_whatsapp_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  omdaa_session_id text NOT NULL UNIQUE,
  connection_status text NOT NULL DEFAULT 'created'
    CHECK (connection_status IN ('created','qr_pending','connected','disconnected','failed')),
  connected_phone text,
  connected_name text,
  last_connected_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_whatsapp_connections_owner_idx
  ON public.account_whatsapp_connections(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.tenant_whatsapp_connection_assignments (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  account_owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  connection_id uuid NOT NULL REFERENCES public.account_whatsapp_connections(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_whatsapp_connection_assignments_connection_idx
  ON public.tenant_whatsapp_connection_assignments(connection_id);

ALTER TABLE public.account_whatsapp_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_whatsapp_connection_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_whatsapp_connections FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.tenant_whatsapp_connection_assignments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.account_whatsapp_connections TO service_role;
GRANT ALL ON TABLE public.tenant_whatsapp_connection_assignments TO service_role;

-- Preserve existing connections and map each current section to its existing session.
INSERT INTO public.account_whatsapp_connections(
  owner_id, omdaa_session_id, connection_status, connected_phone,
  connected_name, last_connected_at, last_error, created_at, updated_at
)
SELECT m.user_id, s.omdaa_session_id, s.connection_status, s.connected_phone,
       s.connected_name, s.last_connected_at, s.last_error, s.created_at, s.updated_at
  FROM public.tenant_whatsapp_sessions s
  JOIN public.tenant_memberships m
    ON m.tenant_id = s.tenant_id
   AND m.role = 'owner'
   AND m.status = 'active'
ON CONFLICT (omdaa_session_id) DO NOTHING;

INSERT INTO public.tenant_whatsapp_connection_assignments(
  tenant_id, account_owner_id, connection_id
)
SELECT s.tenant_id, m.user_id, c.id
  FROM public.tenant_whatsapp_sessions s
  JOIN public.tenant_memberships m
    ON m.tenant_id = s.tenant_id
   AND m.role = 'owner'
   AND m.status = 'active'
  JOIN public.account_whatsapp_connections c
    ON c.omdaa_session_id = s.omdaa_session_id
ON CONFLICT (tenant_id) DO NOTHING;
