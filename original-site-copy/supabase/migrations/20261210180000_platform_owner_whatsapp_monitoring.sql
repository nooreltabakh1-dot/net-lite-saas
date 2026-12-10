-- Owner-only read access to WhatsApp connection status.
-- Session identifiers, provider credentials, message contents and error payloads remain inaccessible.
GRANT SELECT ON TABLE public.tenant_whatsapp_sessions TO authenticated;
DROP POLICY IF EXISTS "platform owner reads whatsapp connection status" ON public.tenant_whatsapp_sessions;
CREATE POLICY "platform owner reads whatsapp connection status"
  ON public.tenant_whatsapp_sessions FOR SELECT TO authenticated
  USING (public.is_owner());
