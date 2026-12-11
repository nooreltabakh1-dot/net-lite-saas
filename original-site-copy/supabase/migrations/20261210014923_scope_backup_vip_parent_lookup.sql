-- Keep VIP parent matching within the active tenant.
DO $migration$
DECLARE
  v text := pg_get_functiondef('public.import_backup_internal(jsonb)'::regprocedure);
  old text := $old$(select id::text from public.customers where id::text = r->>'vip_parent_id' or legacy_id = r->>'vip_parent_id' limit 1)$old$;
BEGIN
  IF position(old in v)=0 THEN RAISE EXCEPTION 'VIP parent lookup not found'; END IF;
  v := replace(v,old,$new$(select id::text from public.customers where tenant_id = tenant AND (id::text = r->>'vip_parent_id' or legacy_id = r->>'vip_parent_id') limit 1)$new$);
  EXECUTE v;
END
$migration$;