-- Append-only audit trail for platform-owner changes.
-- Stores identifiers and status transitions only; never copies tenant/customer payloads.
CREATE TABLE public.platform_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid,
  action text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  entity_table text NOT NULL,
  entity_id text,
  old_status text,
  new_status text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX platform_audit_log_created_idx
  ON public.platform_audit_log (created_at DESC, id DESC);
CREATE INDEX platform_audit_log_entity_idx
  ON public.platform_audit_log (entity_table, entity_id, created_at DESC);

ALTER TABLE public.platform_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.platform_audit_log TO authenticated;

CREATE POLICY "platform owner reads audit log"
  ON public.platform_audit_log
  FOR SELECT
  TO authenticated
  USING (public.is_owner());

CREATE OR REPLACE FUNCTION public.prevent_platform_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Platform audit log is append-only';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_platform_audit_log_mutation() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER platform_audit_log_immutable
  BEFORE UPDATE OR DELETE ON public.platform_audit_log
  FOR EACH ROW EXECUTE FUNCTION public.prevent_platform_audit_log_mutation();

CREATE OR REPLACE FUNCTION public.record_platform_audit_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_actor uuid;
  v_entity_id text;
  v_old_status text;
  v_new_status text;
BEGIN
  v_actor := auth.uid();

  -- This first iteration records authenticated platform-owner actions only.
  -- Merchant activity and service-role jobs are intentionally excluded.
  IF v_actor IS NULL OR NOT public.is_owner() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_entity_id := to_jsonb(OLD)->>'id';
    v_old_status := to_jsonb(OLD)->>'status';
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_entity_id := coalesce(to_jsonb(NEW)->>'id', v_entity_id);
    v_new_status := to_jsonb(NEW)->>'status';
  END IF;

  INSERT INTO public.platform_audit_log (
    actor_user_id, action, entity_table, entity_id, old_status, new_status
  ) VALUES (
    v_actor, TG_OP, TG_TABLE_NAME, v_entity_id, v_old_status, v_new_status
  );

  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.record_platform_audit_event() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER tenants_platform_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.record_platform_audit_event();
CREATE TRIGGER tenant_memberships_platform_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.tenant_memberships
  FOR EACH ROW EXECUTE FUNCTION public.record_platform_audit_event();
CREATE TRIGGER tenant_applications_platform_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.tenant_applications
  FOR EACH ROW EXECUTE FUNCTION public.record_platform_audit_event();
CREATE TRIGGER platform_subscriptions_platform_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.record_platform_audit_event();
CREATE TRIGGER platform_subscription_requests_platform_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_subscription_requests
  FOR EACH ROW EXECUTE FUNCTION public.record_platform_audit_event();
CREATE TRIGGER platform_payment_methods_platform_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_payment_methods
  FOR EACH ROW EXECUTE FUNCTION public.record_platform_audit_event();
CREATE TRIGGER merchant_issue_reports_platform_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.merchant_issue_reports
  FOR EACH ROW EXECUTE FUNCTION public.record_platform_audit_event();
