-- Owner-only, column-scoped read access to WhatsApp connection status.
-- Session identifiers and provider error payloads are intentionally not selectable.
-- Do not revoke table privileges: this migration must not alter existing tenant/service access.
GRANT SELECT (
  tenant_id,
  connection_status,
  connected_phone,
  connected_name,
  last_connected_at,
  updated_at
) ON TABLE public.tenant_whatsapp_sessions TO authenticated;

DROP POLICY IF EXISTS "platform owner reads whatsapp connection status" ON public.tenant_whatsapp_sessions;
CREATE POLICY "platform owner reads whatsapp connection status"
  ON public.tenant_whatsapp_sessions
  FOR SELECT
  TO authenticated
  USING (public.is_owner());
