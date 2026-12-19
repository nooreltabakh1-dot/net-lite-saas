-- Suspended merchants keep read access, but must not be able to mutate
-- tenant-owned business data through direct REST/RPC writes. Subscription
-- renewal requests are intentionally excluded so suspended merchants can renew.
CREATE OR REPLACE FUNCTION public.prevent_suspended_tenant_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_tenant_id uuid;
  v_suspended boolean := false;
BEGIN
  IF public.is_owner() OR coalesce(auth.role(), '') = 'service_role' THEN
    RETURN coalesce(NEW, OLD);
  END IF;

  IF TG_OP = 'DELETE' THEN
    v_tenant_id := OLD.tenant_id;
  ELSE
    v_tenant_id := NEW.tenant_id;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.tenant_id IS DISTINCT FROM NEW.tenant_id THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.tenants t
      WHERE t.id IN (OLD.tenant_id, NEW.tenant_id)
        AND t.status = 'suspended'
    ) INTO v_suspended;
  ELSE
    SELECT EXISTS (
      SELECT 1
      FROM public.tenants t
      WHERE t.id = v_tenant_id
        AND t.status = 'suspended'
    ) INTO v_suspended;
  END IF;

  IF v_suspended THEN
    RAISE EXCEPTION 'هذا النشاط موقوف؛ البيانات متاحة للعرض فقط ولا يمكن تعديلها.';
  END IF;

  RETURN coalesce(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.prevent_suspended_tenant_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_suspended_tenant_writes() TO service_role;

DO $migration$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'assistant_actions',
    'assistant_recipients',
    'assistant_settings',
    'customers',
    'family_groups',
    'invoice_skips',
    'invoices',
    'package_history',
    'packages',
    'platform_subscriptions',
    'subscriptions',
    'tenant_assistant_threads',
    'tenant_memberships',
    'tenant_settings',
    'tenant_whatsapp_connection_assignments',
    'whatsapp_messages'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = v_table
        AND c.column_name = 'tenant_id'
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_prevent_suspended_tenant_writes ON public.%I', v_table);
      EXECUTE format(
        'CREATE TRIGGER trg_prevent_suspended_tenant_writes BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_suspended_tenant_writes()',
        v_table
      );
    END IF;
  END LOOP;
END;
$migration$;
