-- Pin SECURITY DEFINER function search paths to trusted schemas.
-- Public objects remain schema-qualified in these function bodies.
ALTER FUNCTION public.assistant_execute_action(uuid, boolean)
  SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.current_tenant_id()
  SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.current_user_tenant_status()
  SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.generate_due_invoices()
  SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.generate_invoices(date)
  SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.import_backup(jsonb)
  SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.is_owner()
  SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.platform_owner_tenant_id()
  SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.record_tenant_presence()
  SET search_path = pg_catalog, public, auth;
ALTER FUNCTION public.send_platform_announcement(text, text)
  SET search_path = pg_catalog, public, auth;
