-- Remove outbound WhatsApp message history completely.
-- Preserve only a SHA-256 fingerprint used to prevent duplicate booking sends.
CREATE TABLE public.whatsapp_booking_send_claims (
  tenant_id uuid NOT NULL DEFAULT public.current_tenant_id(),
  customer_id uuid NOT NULL,
  body_hash text NOT NULL CHECK (length(body_hash) = 64),
  state text NOT NULL DEFAULT 'sending' CHECK (state IN ('sending', 'sent', 'uncertain')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_booking_send_claims_pkey PRIMARY KEY (tenant_id, customer_id, body_hash),
  CONSTRAINT whatsapp_booking_send_claims_tenant_customer_fkey
    FOREIGN KEY (tenant_id, customer_id)
    REFERENCES public.customers (tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE public.whatsapp_booking_send_claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant members manage whatsapp booking send claims"
  ON public.whatsapp_booking_send_claims
  FOR ALL TO authenticated
  USING (tenant_id = public.current_tenant_id())
  WITH CHECK (tenant_id = public.current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_booking_send_claims TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.claim_whatsapp_booking_send(p_customer_id uuid, p_body_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_claim public.whatsapp_booking_send_claims%ROWTYPE;
BEGIN
  INSERT INTO public.whatsapp_booking_send_claims (customer_id, body_hash, state)
  VALUES (p_customer_id, p_body_hash, 'sending')
  ON CONFLICT (tenant_id, customer_id, body_hash) DO NOTHING;

  IF FOUND THEN
    RETURN true;
  END IF;

  SELECT * INTO v_claim
  FROM public.whatsapp_booking_send_claims
  WHERE tenant_id = public.current_tenant_id()
    AND customer_id = p_customer_id
    AND body_hash = p_body_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_claim.state IN ('sent', 'uncertain')
    OR (v_claim.state = 'sending' AND v_claim.created_at > now() - interval '2 minutes') THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_booking_send_claims
  SET state = 'sending', created_at = now()
  WHERE tenant_id = v_claim.tenant_id
    AND customer_id = p_customer_id
    AND body_hash = p_body_hash;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_whatsapp_booking_send(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_booking_send(uuid, text) TO authenticated;

-- Keep merchant account deletion working after the history table is removed.
CREATE OR REPLACE FUNCTION public.delete_tenant_account_data(p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_tenant_id uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'owner') THEN
    RAISE EXCEPTION 'Platform owner accounts cannot be deleted from merchant settings';
  END IF;

  SELECT tenant_id INTO v_tenant_id
  FROM public.tenant_memberships
  WHERE user_id = p_user_id AND role = 'owner' AND status = 'active';

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Only an active tenant owner can delete this account';
  END IF;

  DELETE FROM public.invoice_image_cleanup_queue WHERE tenant_id = v_tenant_id;
  DELETE FROM public.assistant_recipients WHERE tenant_id = v_tenant_id;
  DELETE FROM public.invoice_skips WHERE tenant_id = v_tenant_id;
  DELETE FROM public.package_history WHERE tenant_id = v_tenant_id;
  DELETE FROM public.invoices WHERE tenant_id = v_tenant_id;
  DELETE FROM public.whatsapp_booking_send_claims WHERE tenant_id = v_tenant_id;
  DELETE FROM public.assistant_actions WHERE tenant_id = v_tenant_id;
  DELETE FROM public.assistant_settings WHERE tenant_id = v_tenant_id;
  DELETE FROM public.subscriptions WHERE tenant_id = v_tenant_id;
  DELETE FROM public.customers WHERE tenant_id = v_tenant_id;
  DELETE FROM public.packages WHERE tenant_id = v_tenant_id;
  DELETE FROM public.family_groups WHERE tenant_id = v_tenant_id;
  DELETE FROM public.tenants WHERE id = v_tenant_id;
  RETURN v_tenant_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_tenant_account_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_tenant_account_data(uuid) TO service_role;

ALTER TABLE public.tenant_settings
  DROP COLUMN IF EXISTS whatsapp_last_attempt_at,
  DROP COLUMN IF EXISTS whatsapp_last_success_at;

ALTER TABLE public.customers
  DROP CONSTRAINT IF EXISTS whatsapp_messages_customer_id_fkey,
  DROP CONSTRAINT IF EXISTS whatsapp_messages_tenant_customer_fkey;

DROP TABLE IF EXISTS public.whatsapp_messages CASCADE;
